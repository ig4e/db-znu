import type { Expr, SelectStmt, SetOperator, Value } from "../ast.ts";
import { SqlError } from "../errors.ts";
import { lowercase, uniqueBy } from "../utils.ts";
import { compare } from "../values.ts";
import type { ProjectedRow } from "./context.ts";
import { evaluate } from "./evaluator.ts";

const rowKey = (row: ProjectedRow) => JSON.stringify(row.values);
export const removeDuplicates = (rows: ProjectedRow[]) =>
  uniqueBy(rows, rowKey);

export function combineResults(
  op: SetOperator,
  left: ProjectedRow[],
  right: ProjectedRow[],
): ProjectedRow[] {
  if (op === "UNION ALL") return [...left, ...right];
  if (op === "UNION") return removeDuplicates([...left, ...right]);

  const rightKeys = new Set(right.map(rowKey));
  const keepMatches = op === "INTERSECT";
  return removeDuplicates(
    left.filter((row) => rightKeys.has(rowKey(row)) === keepMatches),
  );
}

export function sortRows(
  rows: ProjectedRow[],
  query: SelectStmt,
  columns: string[],
): ProjectedRow[] {
  const getters = query.orderBy.map((item) =>
    sortKeyFor(item.expr, query, columns),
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

function sortKeyFor(
  expr: Expr,
  query: SelectStmt,
  columns: string[],
): (row: ProjectedRow) => Value {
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
