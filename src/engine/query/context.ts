import { lowercase } from "../utils.ts";
import type { Value } from "../ast.ts";
import type { Catalog, Row, Table } from "../storage/model.ts";

export interface EvaluationContext {
  db: Catalog;
  sources: { alias: string; table: Table }[];
  row: Row;
  group: Row[] | null;
  outer: EvaluationContext | null;
}

export interface ProjectedRow {
  context: EvaluationContext;
  values: Value[];
}

export type ExecutionTrace = {
  stage: string;
  detail: string;
  count?: number;
}[];

export function qualifyRow(alias: string, row: Row): Row {
  const qualified: Row = {};
  for (const column in row) qualified[`${alias}.${column}`] = row[column];
  return qualified;
}

export function emptyContext(db: Catalog): EvaluationContext {
  return { db, sources: [], row: {}, group: null, outer: null };
}

export function rowContext(
  db: Catalog,
  table: Table,
  row: Row,
): EvaluationContext {
  const alias = lowercase(table.schema.name);
  return {
    db,
    sources: [{ alias, table }],
    row: qualifyRow(alias, row),
    group: null,
    outer: null,
  };
}
