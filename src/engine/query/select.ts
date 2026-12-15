import type { SelectCore, SelectStmt, Value } from "../ast.ts";
import { SqlError } from "../errors.ts";
import type { Catalog, Row } from "../storage/model.ts";
import type {
  EvaluationContext,
  ExecutionTrace,
  ProjectedRow,
} from "./context.ts";
import { resolveSources, joinTables, filterWhere } from "./sources.ts";
import { isGrouped, groupRows } from "./grouping.ts";
import { resolveProjection, projectRows } from "./projection.ts";
import { combineResults, removeDuplicates, sortRows } from "./result-rows.ts";

export function runSelect(
  query: SelectStmt,
  db: Catalog,
  outer: EvaluationContext | null = null,
  trace?: ExecutionTrace,
): { columns: string[]; rows: Value[][] } {
  const first = runQueryBlock(query, db, outer, trace);
  let rows = first.rows;

  for (const { op, core } of query.compounds) {
    const other = runQueryBlock(core, db, outer, trace);
    if (other.columns.length !== first.columns.length)
      throw new SqlError(
        "ORA-01789: query block has incorrect number of result columns",
      );
    rows = combineResults(op, rows, other.rows);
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

function runQueryBlock(
  query: SelectCore,
  db: Catalog,
  outer: EvaluationContext | null,
  trace?: ExecutionTrace,
): { columns: string[]; rows: ProjectedRow[] } {
  const sources = resolveSources(query, db);
  function contextFor(row: Row, group: Row[] | null = null): EvaluationContext {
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

  let contexts: EvaluationContext[] = [];
  if (isGrouped(query)) {
    contexts = groupRows(rows, query, contextFor, trace);
  } else {
    for (const row of rows) contexts.push(contextFor(row));
  }

  const projection = resolveProjection(query.columns, sources);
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
