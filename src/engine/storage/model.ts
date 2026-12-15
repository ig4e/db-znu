import type { CreateTableStmt, Value } from "../ast.ts";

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

export interface Sequence {
  name: string;
  step: number;
  next: number;
  current: number | null;
}
