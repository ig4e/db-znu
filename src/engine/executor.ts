import type {
  CreateTableStmt,
  Expr,
  SelectCore,
  SelectItem,
  SelectStmt,
  SetOperator,
  Value,
} from "./ast.ts";
import { SqlError } from "./errors.ts";
import { compare, truth } from "./values.ts";
import { evaluate, ROWNUM_KEY, readValue } from "./evaluator.ts";
export { evaluate } from "./evaluator.ts";
import { lowercase, splitColumnName, uniqueBy } from "./utils.ts";

export type Row = Record<string, Value>;

export interface Table {
  schema: CreateTableStmt;
  rows: Row[];
  nextId: number | null;
}

export interface Catalog {
  table(name: string): Table;
  sequence(name: string, op: "NEXTVAL" | "CURRVAL"): number;
}

export interface Context {
  db: Catalog;
  sources: { alias: string; table: Table }[];
  row: Row;
  group: Row[] | null;
  outer: Context | null;
}

interface ResultRow {
  context: Context;
  values: Value[];
}

export type Trace = { stage: string; detail: string; count?: number }[];

// Combine, sort and limit query blocks

export function runSelect(
  query: SelectStmt,
  db: Catalog,
  outer: Context | null = null,
  trace?: Trace,
): { columns: string[]; rows: Value[][] } {
  const first = runCore(query, db, outer, trace);
  let rows = first.rows;

  for (const { op, core } of query.compounds) {
    const other = runCore(core, db, outer, trace);
    if (other.columns.length !== first.columns.length)
      throw new SqlError(
        "ORA-01789: query block has incorrect number of result columns",
      );
    rows = combine(op, rows, other.rows);
    if (trace)
      trace.push({
        stage: op,
        detail: "Combine both results",
        count: rows.length,
      });
  }
  if (query.orderBy.length > 0) {
    rows = sortRows(rows, query, first.columns);
    if (trace)
      trace.push({
        stage: "ORDER BY",
        detail: "Sort the result",
        count: rows.length,
      });
  }
  if (query.fetchFirst !== null) {
    rows = rows.slice(0, query.fetchFirst);
    if (trace)
      trace.push({
        stage: "FETCH FIRST",
        detail: `Limit to ${query.fetchFirst}`,
        count: rows.length,
      });
  }

  return { columns: first.columns, rows: rows.map((row) => row.values) };
}

// Execute a single block

function resolveSources(query: SelectCore, db: Catalog) {
  const sources: Context["sources"] = [];
  for (const reference of query.from) {
    const table = db.table(reference.table);
    sources.push({ alias: reference.alias, table });
  }
  const aliases = sources.map((source) => source.alias);
  for (const [index, alias] of aliases.entries()) {
    if (aliases.indexOf(alias) !== index) {
      throw new SqlError(
        `ORA-00918: table '${alias}' appears twice — give one of them an alias`,
      );
    }
  }
  return sources;
}

function runCore(
  query: SelectCore,
  db: Catalog,
  outer: Context | null,
  trace?: Trace,
): { columns: string[]; rows: ResultRow[] } {
  const sources = resolveSources(query, db);
  function contextFor(row: Row, group: Row[] | null = null): Context {
    return { db, sources, row, group, outer };
  }

  const joined = joinTables(query, sources, contextFor, trace);
  const rows = filterWhere(joined, query.where, contextFor);
  if (query.where && trace)
    trace.push({
      stage: "WHERE",
      detail: "Keep matching rows",
      count: rows.length,
    });

  let contexts: Context[] = [];
  if (isGrouped(query)) {
    contexts = groupRows(rows, query, contextFor, trace);
  } else {
    for (const row of rows) contexts.push(contextFor(row));
  }

  const projection = selectList(query.columns, sources);
  const columns = projection.map((field) => field.heading);
  let output = projectRows(contexts, projection);

  if (trace)
    trace.push({
      stage: "SELECT",
      detail: columns.join(", "),
      count: output.length,
    });
  if (query.distinct) {
    output = removeDuplicates(output);
    if (trace)
      trace.push({
        stage: "DISTINCT",
        detail: "Remove duplicates",
        count: output.length,
      });
  }
  return { columns, rows: output };
}

// Join and filter rows

function joinTables(
  query: SelectCore,
  sources: Context["sources"],
  contextFor: (row: Row) => Context,
  trace?: Trace,
): Row[] {
  let rows: Row[] = [{}];
  for (const [index, join] of query.from.entries()) {
    const { alias, table } = sources[index];
    const result: Row[] = [];
    const matchedRight = new Set<Row>();

    for (const left of rows) {
      let matched = false;
      for (const right of table.rows) {
        const combined = { ...left, ...qualify(alias, right) };
        if (join.on && truth(evaluate(join.on, contextFor(combined))) !== true)
          continue;
        result.push(combined);
        matched = true;
        matchedRight.add(right);
      }
      if (!matched && (join.kind === "left" || join.kind === "full"))
        result.push(left);
    }
    if (join.kind === "right" || join.kind === "full") {
      for (const right of table.rows)
        if (!matchedRight.has(right)) result.push(qualify(alias, right));
    }
    rows = result;
    let stage = "FROM";
    if (index > 0) stage = join.kind.toUpperCase() + " JOIN";
    if (trace)
      trace.push({ stage, detail: table.schema.name, count: rows.length });
  }
  return rows;
}

function filterWhere(
  rows: Row[],
  where: Expr | null,
  contextFor: (row: Row) => Context,
): Row[] {
  const kept: Row[] = [];
  for (const row of rows) {
    row[ROWNUM_KEY] = kept.length + 1; // the number this row gets if it passes, so "WHERE ROWNUM <= 3" works like Oracle
    if (where) {
      const result = evaluate(where, contextFor(row));
      if (truth(result) !== true) continue;
    }
    kept.push(row);
  }
  return kept;
}

// Form and filter groups

function isGrouped(query: SelectCore): boolean {
  return (
    query.groupBy.length > 0 ||
    query.having !== null ||
    query.columns.some(
      (item) => item.kind === "expr" && hasAggregate(item.expr),
    )
  );
}

function groupRows(
  rows: Row[],
  query: SelectCore,
  contextFor: (row: Row, group: Row[] | null) => Context,
  trace?: Trace,
): Context[] {
  for (const item of query.columns) {
    if (item.kind === "star")
      throw new SqlError(
        "ORA-00979: not a GROUP BY expression (SELECT * cannot be grouped)",
      );
    checkGrouped(item.expr, query.groupBy);
  }

  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const context = contextFor(row, null);
    const keyValues: Value[] = [];
    for (const expression of query.groupBy) {
      keyValues.push(evaluate(expression, context));
    }
    const key = JSON.stringify(keyValues);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }

  if (query.groupBy.length === 0 && groups.size === 0) groups.set("", []);

  const contexts: Context[] = [];
  for (const group of groups.values()) {
    const [firstRow = {}] = group;
    contexts.push(contextFor(firstRow, group));
  }
  let stage = "AGGREGATE";
  if (query.groupBy.length > 0) stage = "GROUP BY";
  if (trace) trace.push({ stage, detail: "Form groups", count: groups.size });
  const having = query.having;
  if (!having) return contexts;
  const kept = contexts.filter(
    (context) => truth(evaluate(having, context)) === true,
  );
  if (trace)
    trace.push({
      stage: "HAVING",
      detail: "Keep matching groups",
      count: kept.length,
    });
  return kept;
}

// Compute output columns

type OutputField =
  { heading: string; expression: Expr } | { heading: string; key: string };

function selectList(
  items: SelectItem[],
  sources: Context["sources"],
): OutputField[] {
  const fields: OutputField[] = [];
  for (const item of items) {
    if (item.kind === "expr") {
      let heading = item.name;
      if (item.expr.type === "column" && !item.alias) {
        const declared = declaredName(item.expr.name, sources);
        if (declared !== undefined) heading = declared;
      }
      fields.push({ heading, expression: item.expr });
      continue;
    }
    const tables = sources.filter(
      (source) => item.table === null || source.alias === item.table,
    );
    if (tables.length === 0)
      throw new SqlError(`ORA-00904: "${item.table}": invalid identifier`);
    for (const source of tables) {
      for (const column of source.table.schema.columns) {
        const key = `${source.alias}.${lowercase(column.name)}`;
        fields.push({ heading: column.name, key });
      }
    }
  }
  return fields;
}

function projectRows(contexts: Context[], fields: OutputField[]): ResultRow[] {
  const output: ResultRow[] = [];
  for (const context of contexts) {
    const values: Value[] = [];
    for (const field of fields) {
      if ("key" in field) values.push(readValue(context.row, field.key));
      else values.push(evaluate(field.expression, context));
    }
    output.push({ context, values });
  }
  return output;
}

// Set operations and ordering

function combine(
  op: SetOperator,
  left: ResultRow[],
  right: ResultRow[],
): ResultRow[] {
  const inB = new Set(right.map(rowKey));
  switch (op) {
    case "UNION ALL":
      return [...left, ...right];
    case "UNION":
      return removeDuplicates([...left, ...right]);
    case "INTERSECT":
      return removeDuplicates(left.filter((row) => inB.has(rowKey(row))));
    case "MINUS":
      return removeDuplicates(left.filter((row) => !inB.has(rowKey(row))));
  }
}

function sortRows(
  rows: ResultRow[],
  query: SelectStmt,
  columns: string[],
): ResultRow[] {
  const getters = query.orderBy.map((item) =>
    orderByValue(item.expr, query, columns),
  );
  const keyed = rows.map((row) => ({
    row,
    keys: getters.map((get) => get(row)),
  }));
  keyed.sort((left, right) => {
    for (let index = 0; index < getters.length; index++) {
      const result = compareForSort(
        left.keys[index],
        right.keys[index],
        query.orderBy[index],
      );
      if (result !== 0) return result;
    }
    return 0;
  });
  return keyed.map((entry) => entry.row);
}

function orderByValue(
  expr: Expr,
  query: SelectStmt,
  columns: string[],
): (row: ResultRow) => Value {
  if (expr.type === "literal" && typeof expr.value === "number") {
    const index = expr.value - 1;
    if (index < 0 || index >= columns.length)
      throw new SqlError(
        "ORA-01785: ORDER BY item must be the number of a SELECT-list expression",
      );
    return (row) => row.values[index];
  }
  if (expr.type === "column" && !expr.name.includes(".")) {
    const aliased = query.columns.find(
      (item) =>
        item.kind === "expr" &&
        item.alias !== null &&
        lowercase(item.alias) === expr.name,
    );
    let index = -1;
    if (aliased && aliased.kind === "expr")
      index = columns.indexOf(aliased.name);
    if (index < 0 && query.compounds.length > 0)
      index = columns.findIndex((column) => lowercase(column) === expr.name);
    if (index >= 0) return (row) => row.values[index];
  }
  if (query.compounds.length > 0)
    throw new SqlError(
      "ORA-01785: ORDER BY of a UNION/MINUS must use a column name or position",
    );
  return (row) => evaluate(expr, row.context);
}

function compareForSort(
  first: Value,
  second: Value,
  order: { desc: boolean; nullsFirst: boolean },
): number {
  if (first === null && second === null) return 0;
  if (first === null) {
    if (order.nullsFirst) return -1;
    return 1;
  }
  if (second === null) {
    if (order.nullsFirst) return 1;
    return -1;
  }
  const comparison = compare(first, second);
  if (order.desc) return -comparison;
  return comparison;
}

const rowKey = (row: ResultRow) => JSON.stringify(row.values);
const removeDuplicates = (rows: ResultRow[]) => uniqueBy(rows, rowKey);

export function qualify(alias: string, row: Row): Row {
  const out: Row = {};
  for (const column in row) out[`${alias}.${column}`] = row[column];
  return out;
}

function declaredName(
  name: string,
  sources: Context["sources"],
): string | undefined {
  const [alias, column] = splitColumnName(name);
  for (const source of sources) {
    if (alias !== null && source.alias !== alias) continue;
    const found = source.table.schema.columns.find(
      (field) => lowercase(field.name) === column,
    );
    if (found) return found.name;
  }
}

function children(expression: Expr): Expr[] {
  switch (expression.type) {
    case "unary":
      return [expression.operand];
    case "binary":
      return [expression.left, expression.right];
    case "between":
      return [expression.operand, expression.low, expression.high];
    case "in":
      if (expression.list) return [expression.operand, ...expression.list];
      return [expression.operand];
    case "like":
      return [expression.operand, expression.pattern];
    case "isNull":
      return [expression.operand];
    case "case":
      const branches: Expr[] = [];
      for (const branch of expression.whens)
        branches.push(branch.when, branch.then);
      if (expression.otherwise) branches.push(expression.otherwise);
      return branches;
    case "call":
      return expression.args;
    default:
      return [];
  }
}

function hasAggregate(expression: Expr): boolean {
  return (
    expression.type === "aggregate" || children(expression).some(hasAggregate)
  );
}

function checkGrouped(expression: Expr, groupBy: Expr[]): void {
  if (expression.type === "aggregate") return;
  const sameAs = (groupExpression: Expr) =>
    JSON.stringify(groupExpression) === JSON.stringify(expression) ||
    (groupExpression.type === "column" &&
      expression.type === "column" &&
      groupExpression.name.split(".").pop() ===
        expression.name.split(".").pop());
  if (groupBy.some(sameAs)) return;
  if (expression.type === "column" && expression.name !== "rownum")
    throw new SqlError(
      `ORA-00979: not a GROUP BY expression: ${expression.name.toUpperCase()} must be in GROUP BY or inside an aggregate`,
    );
  children(expression).forEach((child) => checkGrouped(child, groupBy));
}
