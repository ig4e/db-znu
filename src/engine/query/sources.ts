import type { Expr, SelectCore } from "../ast.ts";
import { SqlError } from "../errors.ts";
import type { Catalog, Row } from "../storage/model.ts";
import { truth } from "../values.ts";
import {
  qualifyRow,
  type EvaluationContext,
  type ExecutionTrace,
} from "./context.ts";
import { evaluate, ROWNUM_KEY } from "./evaluator.ts";

export function resolveSources(query: SelectCore, db: Catalog) {
  const sources: EvaluationContext["sources"] = [];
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

export function joinTables(
  query: SelectCore,
  sources: EvaluationContext["sources"],
  contextFor: (row: Row) => EvaluationContext,
  trace?: ExecutionTrace,
): Row[] {
  let rows: Row[] = [{}];
  for (const [index, join] of query.from.entries()) {
    const { alias, table } = sources[index];
    const result: Row[] = [];
    const matchedRight = new Set<Row>();

    for (const left of rows) {
      let matched = false;
      for (const right of table.rows) {
        const combined = { ...left, ...qualifyRow(alias, right) };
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
        if (!matchedRight.has(right)) result.push(qualifyRow(alias, right));
    }
    rows = result;
    let stage = "FROM";
    if (index > 0) stage = join.kind.toUpperCase() + " JOIN";
    if (trace)
      trace.push({ stage, detail: table.schema.name, count: rows.length });
  }
  return rows;
}

export function filterWhere(
  rows: Row[],
  where: Expr | null,
  contextFor: (row: Row) => EvaluationContext,
): Row[] {
  const kept: Row[] = [];
  for (const row of rows) {
    row[ROWNUM_KEY] = kept.length + 1; // Rejected rows do not advance ROWNUM.
    if (where) {
      const result = evaluate(where, contextFor(row));
      if (truth(result) !== true) continue;
    }
    kept.push(row);
  }
  return kept;
}
