import type { ColumnDef, CreateTableStmt, Value } from "../ast.ts";
import { sqlName } from "../parser/token-reader.ts";
import { hasName } from "../utils.ts";
import { foreignKeys } from "./constraints.ts";
import type { Table } from "./model.ts";

export function describeSchema(tables: Iterable<Table>) {
  const schema = [];
  for (const table of tables) {
    const columns = [];
    const keys = foreignKeys(table);
    const primary = table.schema.constraints.find(
      (key) => key.kind === "primaryKey",
    );
    for (const column of table.schema.columns) {
      const pk =
        primary !== undefined &&
        primary.kind === "primaryKey" &&
        hasName(primary.columns, column.name);
      const reference = keys.find((key) => hasName(key.columns, column.name));
      let fk: string | null = null;
      if (reference) fk = reference.table;
      columns.push({ name: column.name, type: typeText(column), pk, fk });
    }
    const name = table.schema.name;
    schema.push({
      name,
      sql: createTableSql(table.schema),
      selectSql: `SELECT * FROM ${sqlName(name)};`,
      rows: table.rows.length,
      columns,
    });
  }
  return schema;
}

function typeText(column: ColumnDef): string {
  if (column.size === null) return column.type;
  if (column.scale === null) return `${column.type}(${column.size})`;
  return `${column.type}(${column.size},${column.scale})`;
}

function createTableSql(table: CreateTableStmt): string {
  const definitions = table.columns.map((column) => {
    let sql = `${sqlName(column.name)} ${typeText(column)}`;
    if (column.identity) {
      const { always, start, step } = column.identity;
      let mode = "BY DEFAULT";
      if (always) mode = "ALWAYS";
      sql += ` GENERATED ${mode} AS IDENTITY (START WITH ${start} INCREMENT BY ${step})`;
    }
    if (column.default !== null) sql += ` DEFAULT ${column.default}`;
    if (column.notNullName) sql += ` CONSTRAINT ${sqlName(column.notNullName)}`;
    if (column.notNull && (!column.identity || column.notNullName))
      sql += " NOT NULL";
    return sql;
  });
  const names = (columns: string[]) =>
    "(" + columns.map(sqlName).join(", ") + ")";
  for (const key of table.constraints) {
    let sql = `CONSTRAINT ${sqlName(key.name)} `;
    switch (key.kind) {
      case "primaryKey":
        sql += "PRIMARY KEY " + names(key.columns);
        break;
      case "unique":
        sql += "UNIQUE " + names(key.columns);
        break;
      case "check":
        sql += `CHECK (${key.check})`;
        break;
      case "foreignKey":
        sql += `FOREIGN KEY ${names(key.columns)} REFERENCES ${sqlName(key.table)} ${names(key.refColumns)}`;
        if (key.onDelete !== "NO ACTION") sql += " ON DELETE " + key.onDelete;
        break;
    }
    definitions.push(sql);
  }
  return `CREATE TABLE ${sqlName(table.name)} (\n  ${definitions.join(",\n  ")}\n);`;
}

export function describeTable(table: Table, name: string) {
  const rows: Value[][] = table.schema.columns.map((column) => {
    const notes: string[] = [];
    for (const constraint of table.schema.constraints) {
      if (
        constraint.kind === "check" ||
        !hasName(constraint.columns, column.name)
      )
        continue;
      if (constraint.kind === "primaryKey") notes.push("PRIMARY KEY");
      if (constraint.kind === "unique") notes.push("UNIQUE");
      if (constraint.kind === "foreignKey")
        notes.push(`FK -> ${constraint.table.toUpperCase()}`);
    }
    if (column.identity)
      notes.push(
        `IDENTITY (START WITH ${column.identity.start} INCREMENT BY ${column.identity.step})`,
      );
    if (column.default) notes.push(`DEFAULT ${column.default}`);
    let required = "";
    if (column.notNull) required = "NOT NULL";
    return [
      column.name.toUpperCase(),
      required,
      typeText(column),
      notes.join(", "),
    ];
  });
  for (const constraint of table.schema.constraints)
    if (constraint.kind === "check")
      rows.push(["", "", "", `CHECK ${constraint.name}: ${constraint.check}`]);
  return {
    columns: ["Name", "Null?", "Type", "Constraints"],
    rows,
    message: `${table.rows.length} rows in ${name.toUpperCase()}.`,
  };
}
