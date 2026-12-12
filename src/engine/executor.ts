/**
 * STEP 3a — QUERY EXECUTOR
 * Runs a SELECT tree and evaluates expressions. A SELECT is processed in the textbook order:
 *
 *   FROM/JOIN -> WHERE -> GROUP BY -> HAVING -> SELECT list -> DISTINCT
 *   -> UNION/INTERSECT/MINUS -> ORDER BY -> FETCH FIRST
 */
import type { CreateTableStmt, Expr, SelectCore, SelectItem, SelectStmt, SetOperator, Value } from './ast.ts';
import { SqlError } from './errors.ts';
import { callFunction } from './functions.ts';
import { compare, mustNumber, toText, truth } from './values.ts';

/** A stored row: column name (lower-case) -> value. Example: { bookid: 1, title: 'Dune', price: 120 } */
export type Row = Record<string, Value>;

export interface Table {
  schema: CreateTableStmt; // the CREATE TABLE statement: columns and constraints
  rows: Row[];
  nextId: number | null; // the next value of the IDENTITY column, if the table has one
}

/** What the executor needs from the database: a way to find tables and sequences. */
export interface Catalog {
  table(name: string): Table;
  sequence(name: string, op: 'NEXTVAL' | 'CURRVAL'): number;
}

/**
 * Everything an expression can "see" while it is evaluated.
 * Inside a query, row keys are "alias.column", e.g. { 'b.title': 'Dune', 'c.catname': 'Novel' }.
 */
export interface Context {
  db: Catalog;
  sources: { alias: string; table: Table }[]; // the tables in FROM / JOIN
  row: Row; // the current (joined) row
  group: Row[] | null; // all rows of the current group; only set in GROUP BY / aggregate queries
  outer: Context | null; // the enclosing query, so a subquery can use its columns (correlated subquery)
}

/** One output row, plus the context it came from (ORDER BY may need columns that are not selected). */
interface ResultRow {
  context: Context;
  values: Value[];
}

/**
 * WHERE stores each row's ROWNUM under this hidden key.
 * It cannot clash with a real column: names never start with '#'.
 */
const ROWNUM_KEY = '#rownum';

const lc = (s: string) => s.toLowerCase();

// ═════════════════════════ SELECT ═════════════════════════

/** Completed stages of the outer query. Counts come from the actual intermediate arrays. */
export type Trace = { stage: string; detail: string; count?: number }[];

/** Run a full SELECT statement and return its column headers and rows. */
export function runSelect(s: SelectStmt, db: Catalog, outer: Context | null = null, trace?: Trace): { columns: string[]; rows: Value[][] } {
  const first = runCore(s, db, outer, trace);
  let rows = first.rows;

  for (const { op, core } of s.compounds) {
    const other = runCore(core, db, outer, trace);
    if (other.columns.length !== first.columns.length) throw new SqlError('ORA-01789: query block has incorrect number of result columns');
    rows = combine(op, rows, other.rows);
    trace?.push({ stage: op, detail: 'Combine both results', count: rows.length });
  }
  if (s.orderBy.length > 0) {
    rows = sortRows(rows, s, first.columns);
    trace?.push({ stage: 'ORDER BY', detail: 'Sort the result', count: rows.length });
  }
  if (s.fetchFirst !== null) {
    rows = rows.slice(0, s.fetchFirst);
    trace?.push({ stage: 'FETCH FIRST', detail: `Limit to ${s.fetchFirst}`, count: rows.length });
  }

  return { columns: first.columns, rows: rows.map((r) => r.values) };
}

/** One SELECT block. Each numbered step below is one clause of the query. */
function runCore(s: SelectCore, db: Catalog, outer: Context | null, trace?: Trace): { columns: string[]; rows: ResultRow[] } {
  const sources = s.from.map((j) => ({ alias: j.alias, table: db.table(j.table) }));
  const aliases = sources.map((src) => src.alias);
  const repeated = aliases.find((a, i) => aliases.indexOf(a) !== i);
  if (repeated) throw new SqlError(`ORA-00918: table '${repeated}' appears twice — give one of them an alias`);
  const contextFor = (row: Row, group: Row[] | null = null): Context => ({ db, sources, row, group, outer });

  let rows = joinTables(s, sources, contextFor, trace); // 1. FROM + JOIN
  rows = filterWhere(rows, s.where, contextFor); // 2. WHERE
  if (s.where) trace?.push({ stage: 'WHERE', detail: 'Keep matching rows', count: rows.length });

  let contexts: Context[]; // one per output row
  if (isGrouped(s)) contexts = groupRows(rows, s, contextFor, trace); // 3. GROUP BY + 4. HAVING: one context per group
  else contexts = rows.map((row) => contextFor(row)); //           otherwise one context per row

  const { columns, getters } = selectList(s.columns, sources); // 5. SELECT list
  let output = contexts.map((context) => ({ context, values: getters.map((get) => get(context)) }));

  trace?.push({ stage: 'SELECT', detail: columns.join(', '), count: output.length });
  if (s.distinct) {
    output = removeDuplicates(output);
    trace?.push({ stage: 'DISTINCT', detail: 'Remove duplicates', count: output.length });
  }
  return { columns, rows: output };
}

/**
 * FROM + JOIN with "nested loops": start with one empty row, then for each table
 * combine every row we have so far with every row of that table, keeping the pairs where ON is true.
 */
function joinTables(s: SelectCore, sources: Context['sources'], contextFor: (row: Row) => Context, trace?: Trace): Row[] {
  let rows: Row[] = [{}];
  s.from.forEach((join, i) => {
    const { alias, table } = sources[i];
    const result: Row[] = [];
    const matchedRight = new Set<Row>(); // right-side rows that found a partner

    for (const left of rows) {
      let matched = false;
      for (const right of table.rows) {
        const combined = { ...left, ...qualify(alias, right) };
        if (join.on && truth(evaluate(join.on, contextFor(combined))) !== true) continue;
        result.push(combined);
        matched = true;
        matchedRight.add(right);
      }
      // LEFT / FULL: keep a left row that matched nothing; its right-side columns read as NULL
      if (!matched && (join.kind === 'left' || join.kind === 'full')) result.push(left);
    }
    // RIGHT / FULL: keep right rows that matched nothing; their left-side columns read as NULL
    if (join.kind === 'right' || join.kind === 'full') {
      for (const right of table.rows) if (!matchedRight.has(right)) result.push(qualify(alias, right));
    }
    rows = result;
    const stage = i === 0 ? 'FROM' : join.kind.toUpperCase() + ' JOIN';
    trace?.push({ stage, detail: table.schema.name, count: rows.length });
  });
  return rows;
}

/** WHERE: keep the rows where the condition is TRUE (not FALSE, not NULL). Also numbers them for ROWNUM. */
function filterWhere(rows: Row[], where: Expr | null, contextFor: (row: Row) => Context): Row[] {
  const kept: Row[] = [];
  for (const row of rows) {
    row[ROWNUM_KEY] = kept.length + 1; // the number this row gets if it passes, so "WHERE ROWNUM <= 3" works like Oracle
    if (!where || truth(evaluate(where, contextFor(row))) === true) kept.push(row);
  }
  return kept;
}

/** A query is grouped if it has GROUP BY or HAVING, or selects an aggregate like COUNT(*). */
function isGrouped(s: SelectCore): boolean {
  return s.groupBy.length > 0 || s.having !== null || s.columns.some((c) => c.kind === 'expr' && hasAggregate(c.expr));
}

/** GROUP BY: put rows with the same GROUP BY values in the same bucket. HAVING then drops whole buckets. */
function groupRows(rows: Row[], s: SelectCore, contextFor: (row: Row, group: Row[] | null) => Context, trace?: Trace): Context[] {
  for (const item of s.columns) {
    if (item.kind === 'star') throw new SqlError('ORA-00979: not a GROUP BY expression (SELECT * cannot be grouped)');
    checkGrouped(item.expr, s.groupBy);
  }

  // The bucket's key is its GROUP BY values written as text: [210] -> "[210]"
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = JSON.stringify(s.groupBy.map((g) => evaluate(g, contextFor(row, null))));
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  // Without GROUP BY the whole table is one group, even when it is empty (SELECT COUNT(*) gives 0, not nothing)
  if (s.groupBy.length === 0 && groups.size === 0) groups.set('', []);

  const contexts = [...groups.values()].map((group) => contextFor(group[0] ?? {}, group));
  trace?.push({ stage: s.groupBy.length ? 'GROUP BY' : 'AGGREGATE', detail: 'Form groups', count: groups.size });
  const having = s.having;
  if (!having) return contexts;
  const kept = contexts.filter((c) => truth(evaluate(having, c)) === true);
  trace?.push({ stage: 'HAVING', detail: 'Keep matching groups', count: kept.length });
  return kept;
}

/** SELECT list: the column headers, and for each column a function that computes its value. */
function selectList(items: SelectItem[], sources: Context['sources']) {
  const columns: string[] = [];
  const getters: ((c: Context) => Value)[] = [];
  for (const item of items) {
    if (item.kind === 'expr') {
      const declared = item.expr.type === 'column' && !item.alias ? declaredName(item.expr.name, sources) : undefined;
      columns.push(declared ?? item.name);
      getters.push((c) => evaluate(item.expr, c));
      continue;
    }
    // * or b.* : one output column per column of the table(s)
    const tables = sources.filter((src) => item.table === null || src.alias === item.table);
    if (tables.length === 0) throw new SqlError(`ORA-00904: "${item.table}": invalid identifier`);
    for (const src of tables) {
      for (const col of src.table.schema.columns) {
        const key = `${src.alias}.${lc(col.name)}`;
        columns.push(col.name);
        getters.push((c) => c.row[key] ?? null);
      }
    }
  }
  return { columns, getters };
}

/** UNION ALL / UNION / INTERSECT / MINUS. Rows count as equal when all their values are equal. */
function combine(op: SetOperator, a: ResultRow[], b: ResultRow[]): ResultRow[] {
  const inB = new Set(b.map(rowKey));
  switch (op) {
    case 'UNION ALL': return [...a, ...b];
    case 'UNION': return removeDuplicates([...a, ...b]);
    case 'INTERSECT': return removeDuplicates(a.filter((r) => inB.has(rowKey(r))));
    case 'MINUS': return removeDuplicates(a.filter((r) => !inB.has(rowKey(r))));
  }
}

/** ORDER BY: sort by each ORDER BY item in turn; the next item only breaks ties. */
function sortRows(rows: ResultRow[], s: SelectStmt, columns: string[]): ResultRow[] {
  const getters = s.orderBy.map((item) => orderByValue(item.expr, s, columns));
  const keyed = rows.map((row) => ({ row, keys: getters.map((get) => get(row)) })); // compute each sort value once
  keyed.sort((a, b) => {
    for (let i = 0; i < getters.length; i++) {
      const result = compareForSort(a.keys[i], b.keys[i], s.orderBy[i]);
      if (result !== 0) return result;
    }
    return 0;
  });
  return keyed.map((k) => k.row);
}

/** How to get the value to sort by:  ORDER BY 2  |  ORDER BY an alias  |  ORDER BY any expression. */
function orderByValue(expr: Expr, s: SelectStmt, columns: string[]): (r: ResultRow) => Value {
  // ORDER BY 2 -> the 2nd selected column
  if (expr.type === 'literal' && typeof expr.value === 'number') {
    const index = expr.value - 1;
    if (index < 0 || index >= columns.length) throw new SqlError('ORA-01785: ORDER BY item must be the number of a SELECT-list expression');
    return (r) => r.values[index];
  }
  // ORDER BY Total, where Total is an alias in the SELECT list (after UNION: any output column name)
  if (expr.type === 'column' && !expr.name.includes('.')) {
    const aliased = s.columns.find((c) => c.kind === 'expr' && c.alias !== null && lc(c.alias) === expr.name);
    let index = aliased?.kind === 'expr' ? columns.indexOf(aliased.name) : -1;
    if (index < 0 && s.compounds.length > 0) index = columns.findIndex((c) => lc(c) === expr.name);
    if (index >= 0) return (r) => r.values[index];
  }
  if (s.compounds.length > 0) throw new SqlError('ORA-01785: ORDER BY of a UNION/MINUS must use a column name or position');
  // Anything else is evaluated against the row's original context
  return (r) => evaluate(expr, r.context);
}

/** Oracle's sort rules: NULLs go last when ascending and first when descending, unless NULLS FIRST/LAST says otherwise. */
function compareForSort(x: Value, y: Value, order: { desc: boolean; nullsFirst: boolean }): number {
  if (x === null && y === null) return 0;
  if (x === null) return order.nullsFirst ? -1 : 1;
  if (y === null) return order.nullsFirst ? 1 : -1;
  const result = compare(x, y);
  return order.desc ? -result : result;
}

const rowKey = (r: ResultRow) => JSON.stringify(r.values);
const removeDuplicates = (rows: ResultRow[]) => uniqueBy(rows, rowKey);

// ═════════════════════════ expressions ═════════════════════════

/** Compute the value of an expression for the current row. Called recursively on the tree. */
export function evaluate(e: Expr, ctx: Context): Value {
  switch (e.type) {
    case 'literal': return e.value;
    case 'column': return lookup(e.name, ctx);
    case 'unary': {
      const v = evaluate(e.operand, ctx);
      if (v === null) return null;
      return e.op === '-' ? -mustNumber(v) : !truth(v);
    }
    case 'binary':
      if (e.op === 'AND' || e.op === 'OR') return andOr(e.op, e.left, e.right, ctx);
      return binary(e.op, evaluate(e.left, ctx), evaluate(e.right, ctx));
    case 'between': {
      const v = evaluate(e.operand, ctx), low = evaluate(e.low, ctx), high = evaluate(e.high, ctx);
      if (v === null || low === null || high === null) return null;
      const inside = compare(v, low) >= 0 && compare(v, high) <= 0;
      return e.negated ? !inside : inside;
    }
    case 'in': {
      const v = evaluate(e.operand, ctx);
      if (v === null) return null;
      const list = e.query ? runSelect(e.query, ctx.db, ctx).rows.map((r) => r[0]) : e.list!.map((x) => evaluate(x, ctx));
      if (list.some((x) => x !== null && compare(v, x) === 0)) return !e.negated;
      if (list.includes(null)) return null; // x NOT IN (1, NULL) is unknown, never true
      return e.negated;
    }
    case 'like': {
      const v = evaluate(e.operand, ctx), pattern = evaluate(e.pattern, ctx);
      if (v === null || pattern === null) return null;
      const matches = likeToRegex(toText(pattern)).test(toText(v));
      return e.negated ? !matches : matches;
    }
    case 'isNull': {
      const isNull = evaluate(e.operand, ctx) === null;
      return e.negated ? !isNull : isNull;
    }
    case 'exists': return runSelect(e.query, ctx.db, ctx).rows.length > 0;
    case 'subquery': {
      const { rows } = runSelect(e.query, ctx.db, ctx);
      if (rows.length > 1) throw new SqlError('ORA-01427: single-row subquery returns more than one row');
      return rows[0]?.[0] ?? null;
    }
    case 'case': {
      for (const w of e.whens) if (truth(evaluate(w.when, ctx)) === true) return evaluate(w.then, ctx);
      return e.otherwise ? evaluate(e.otherwise, ctx) : null;
    }
    case 'call': return callFunction(e.name, e.args.map((a) => evaluate(a, ctx)));
    case 'aggregate': return aggregate(e, ctx);
    case 'sequence': return ctx.db.sequence(e.sequence, e.op);
  }
}

/**
 * Find a column's value. A plain name (price) must belong to exactly one table in FROM;
 * a qualified name (b.price) names its table. If not found here, try the outer query (correlated subqueries).
 */
function lookup(name: string, ctx: Context): Value {
  if (name === 'rownum') return ctx.row[ROWNUM_KEY] ?? null;
  const [alias, column] = name.includes('.') ? name.split('.') : [null, name];
  for (let c: Context | null = ctx; c !== null; c = c.outer) {
    const owners = c.sources.filter((s) => (alias === null || s.alias === alias) && s.table.schema.columns.some((col) => lc(col.name) === column));
    if (owners.length > 1)
      throw new SqlError(`ORA-00918: column ambiguously defined: ${name.toUpperCase()} (write ${owners.map((o) => `${o.alias}.${name}`).join(' or ')})`);
    if (owners.length === 1) return c.row[`${owners[0].alias}.${column}`] ?? null;
  }
  throw new SqlError(`ORA-00904: "${name.toUpperCase()}": invalid identifier`);
}

/**
 * AND / OR with SQL's three-valued logic (TRUE, FALSE, unknown = NULL):
 *   FALSE AND anything = FALSE,   TRUE OR anything = TRUE,   otherwise NULL wins over TRUE/FALSE.
 */
function andOr(op: 'AND' | 'OR', left: Expr, right: Expr, ctx: Context): Value {
  const decisive = op === 'OR'; // the value that settles the answer on its own: TRUE for OR, FALSE for AND
  const a = truth(evaluate(left, ctx));
  if (a === decisive) return decisive; // short-circuit: no need to look at the right side
  const b = truth(evaluate(right, ctx));
  if (b === decisive) return decisive;
  if (a === null || b === null) return null;
  return !decisive;
}

/** Comparisons, arithmetic and || on two already-computed values. */
function binary(op: string, a: Value, b: Value): Value {
  if (op === '||') return toText(a) + toText(b) || null; // Oracle: NULL counts as '' here, and '' is NULL
  if (a === null || b === null) return null; // anything else with a NULL gives NULL
  switch (op) {
    case '=': return compare(a, b) === 0;
    case '<>': return compare(a, b) !== 0;
    case '<': return compare(a, b) < 0;
    case '>': return compare(a, b) > 0;
    case '<=': return compare(a, b) <= 0;
    case '>=': return compare(a, b) >= 0;
  }
  const x = mustNumber(a), y = mustNumber(b);
  switch (op) {
    case '+': return x + y;
    case '-': return x - y;
    case '*': return x * y;
    case '/':
      if (y === 0) throw new SqlError('ORA-01476: divisor is equal to zero');
      return x / y;
  }
  throw new SqlError(`Unknown operator ${op}`);
}

/** COUNT / SUM / AVG / MIN / MAX over the rows of the current group. NULLs are skipped (except by COUNT(*)). */
function aggregate(e: Extract<Expr, { type: 'aggregate' }>, ctx: Context): Value {
  if (!ctx.group) throw new SqlError('ORA-00934: group function is not allowed here');
  const arg = e.arg;
  if (arg === null) return ctx.group.length; // COUNT(*) counts every row

  let values = ctx.group.map((row) => evaluate(arg, { ...ctx, row, group: null })).filter((v) => v !== null);
  if (e.distinct) values = uniqueBy(values, (v) => JSON.stringify(v));

  if (e.name === 'COUNT') return values.length;
  if (values.length === 0) return null; // SUM/AVG/MIN/MAX of nothing is NULL
  if (e.name === 'MIN') return values.reduce((min, v) => (compare(v, min) < 0 ? v : min));
  if (e.name === 'MAX') return values.reduce((max, v) => (compare(v, max) > 0 ? v : max));
  const sum = values.reduce<number>((total, v) => total + mustNumber(v), 0);
  return e.name === 'SUM' ? sum : sum / values.length;
}

// ═════════════════════════ helpers ═════════════════════════

/** Prefix every column with its table alias: { price: 5 } -> { 'b.price': 5 } */
export function qualify(alias: string, row: Row): Row {
  const out: Row = {};
  for (const column in row) out[`${alias}.${column}`] = row[column];
  return out;
}

/** Keep the first item for each key, drop the rest. */
function uniqueBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const k = key(item);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  return out;
}

/** LIKE pattern -> regular expression: % = any text, _ = exactly one character. Case-sensitive, as in Oracle. */
function likeToRegex(pattern: string): RegExp {
  let re = '';
  for (const ch of pattern) {
    if (ch === '%') re += '.*';
    else if (ch === '_') re += '.';
    else re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); // any other character matches itself
  }
  return new RegExp(`^${re}$`, 's');
}

/** The column's name as written in CREATE TABLE, so the header says CatName even if the query says catname. */
function declaredName(name: string, sources: Context['sources']): string | undefined {
  const [alias, column] = name.includes('.') ? name.split('.') : [null, name];
  for (const s of sources) {
    if (alias !== null && s.alias !== alias) continue;
    const found = s.table.schema.columns.find((c) => lc(c.name) === column);
    if (found) return found.name;
  }
}

/** The direct sub-expressions of an expression (subqueries are not looked into). */
function children(e: Expr): Expr[] {
  switch (e.type) {
    case 'unary': return [e.operand];
    case 'binary': return [e.left, e.right];
    case 'between': return [e.operand, e.low, e.high];
    case 'in': return [e.operand, ...(e.list ?? [])];
    case 'like': return [e.operand, e.pattern];
    case 'isNull': return [e.operand];
    case 'case': return [...e.whens.flatMap((w) => [w.when, w.then]), ...(e.otherwise ? [e.otherwise] : [])];
    case 'call': return e.args;
    default: return [];
  }
}

function hasAggregate(e: Expr): boolean {
  return e.type === 'aggregate' || children(e).some(hasAggregate);
}

/** In a grouped query every selected column must be in GROUP BY or inside an aggregate (ORA-00979). */
function checkGrouped(e: Expr, groupBy: Expr[]): void {
  if (e.type === 'aggregate') return;
  const sameAs = (g: Expr) =>
    JSON.stringify(g) === JSON.stringify(e) || // the very same expression as in GROUP BY
    (g.type === 'column' && e.type === 'column' && g.name.split('.').pop() === e.name.split('.').pop()); // c.CatId vs CatId
  if (groupBy.some(sameAs)) return;
  if (e.type === 'column' && e.name !== 'rownum')
    throw new SqlError(`ORA-00979: not a GROUP BY expression: ${e.name.toUpperCase()} must be in GROUP BY or inside an aggregate`);
  children(e).forEach((child) => checkGrouped(child, groupBy));
}
