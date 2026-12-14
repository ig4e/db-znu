import type { ForeignKey } from "./ast.ts";
import type { Table, Row, Catalog } from "./executor.ts";
import { SqlError } from "./errors.ts";
import { lowercase, hasName } from "./utils.ts";

export function checkKeys(
  table: Table,
  db: Catalog,
  tables: Iterable<Table>,
): void {
  for (const constraint of table.schema.constraints) {
    if (constraint.kind !== "primaryKey" && constraint.kind !== "unique")
      continue;
    const seen = new Set<string>();
    for (const row of table.rows) {
      const key = keyOf(row, constraint.columns);
      if (key === null) continue;
      if (seen.has(key))
        throw new SqlError(
          `ORA-00001: unique constraint (${constraint.name}) violated — duplicate ${describeKey(row, constraint.columns)}`,
        );
      seen.add(key);
    }
  }
  for (const fk of foreignKeys(table)) {
    const bad = table.rows.find(orphanTest(fk, db.table(fk.table)));
    if (bad)
      throw new SqlError(
        `ORA-02291: integrity constraint (${fk.name}) violated - parent key not found: ${describeKey(bad, fk.columns)}`,
      );
  }
  for (const { child, fk } of referencing(table, tables)) {
    if (child === table) continue;
    if (child.rows.some(orphanTest(fk, table)))
      throw new SqlError(
        `ORA-02292: integrity constraint (${fk.name}) violated - child record found in ${child.schema.name.toUpperCase()}`,
      );
  }
}

export function referencing(parent: Table, tables: Iterable<Table>) {
  const result: { child: Table; fk: ForeignKey }[] = [];
  for (const child of tables)
    for (const fk of foreignKeys(child))
      if (lowercase(fk.table) === lowercase(parent.schema.name))
        result.push({ child, fk });
  return result;
}

export function foreignKeys(table: Table): ForeignKey[] {
  return table.schema.constraints.filter(
    (constraint) => constraint.kind === "foreignKey",
  );
}

export function primaryKey(table: Table): string[] {
  for (const constraint of table.schema.constraints)
    if (constraint.kind === "primaryKey") return constraint.columns;
  throw new SqlError(
    `ORA-02268: referenced table ${table.schema.name.toUpperCase()} does not have a primary key`,
  );
}

export function isKey(table: Table, columns: string[]): boolean {
  return table.schema.constraints.some(
    (constraint) =>
      (constraint.kind === "primaryKey" || constraint.kind === "unique") &&
      constraint.columns.length === columns.length &&
      constraint.columns.every((column) => hasName(columns, column)),
  );
}

function keyOf(row: Row, columns: string[]): string | null {
  const parts = [];
  for (const column of columns) {
    const value = row[lowercase(column)];
    if (value === null || value === undefined) return null;
    parts.push(value);
  }
  return JSON.stringify(parts);
}

export function orphanTest(
  fk: ForeignKey,
  parent: Table,
): (child: Row) => boolean {
  const parentKeys = new Set(
    parent.rows.map((row) => keyOf(row, fk.refColumns)),
  );
  return (child) => {
    const key = keyOf(child, fk.columns);
    return key !== null && !parentKeys.has(key);
  };
}

function describeKey(row: Row, columns: string[]): string {
  return columns
    .map(
      (column) =>
        `${column.toUpperCase()}=${JSON.stringify(row[lowercase(column)])}`,
    )
    .join(", ");
}
