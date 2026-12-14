import { SqlError } from "./errors.ts";
import { typeKind } from "./values.ts";
import type { ColumnDef, CreateTableStmt, Value } from "./ast.ts";
import type { Table } from "./executor.ts";
import { sqlName } from "./parser.ts";
import { foreignKeys } from "./constraints.ts";
import { lowercase, hasName } from "./utils.ts";

export interface Sequence {
  name: string;
  step: number;
  next: number;
  current: number | null; // CURRVAL: only defined after the first NEXTVAL
}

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

export function systemView(
  name: string,
  tables: Iterable<Table>,
  sequences: Iterable<Sequence>,
): Table | null {
  const user = [...tables];
  const up = (name: string) => name.toUpperCase();
  switch (name) {
    case "dual":
      return view(name, ["DUMMY"], [["X"]]);
    case "user_tables":
      return view(
        name,
        ["TABLE_NAME", "NUM_ROWS"],
        user.map((table) => [up(table.schema.name), table.rows.length]),
      );
    case "user_tab_columns": {
      const rows: Value[][] = [];
      for (const table of user) {
        for (const [index, column] of table.schema.columns.entries()) {
          let nullable = "Y";
          if (column.notNull) nullable = "N";
          rows.push([
            up(table.schema.name),
            index + 1,
            up(column.name),
            column.type,
            column.size,
            nullable,
          ]);
        }
      }
      return view(
        name,
        [
          "TABLE_NAME",
          "COLUMN_ID",
          "COLUMN_NAME",
          "DATA_TYPE",
          "DATA_LENGTH",
          "NULLABLE",
        ],
        rows,
      );
    }
    case "user_constraints": {
      const rows: Value[][] = [];
      for (const table of user) {
        for (const constraint of table.schema.constraints) {
          let condition = null;
          let parent = null;
          let deleteRule = null;
          if (constraint.kind === "check") condition = constraint.check;
          if (constraint.kind === "foreignKey") {
            parent = up(constraint.table);
            deleteRule = constraint.onDelete;
          }
          rows.push([
            up(constraint.name),
            ORACLE_CONSTRAINT_TYPE[constraint.kind],
            up(table.schema.name),
            condition,
            parent,
            deleteRule,
          ]);
        }
      }
      return view(
        name,
        [
          "CONSTRAINT_NAME",
          "CONSTRAINT_TYPE",
          "TABLE_NAME",
          "SEARCH_CONDITION",
          "R_TABLE_NAME",
          "DELETE_RULE",
        ],
        rows,
      );
    }
    case "user_cons_columns": {
      const rows: Value[][] = [];
      for (const table of user) {
        for (const constraint of table.schema.constraints) {
          if (constraint.kind === "check") continue;
          for (const [index, column] of constraint.columns.entries()) {
            rows.push([
              up(constraint.name),
              up(table.schema.name),
              up(column),
              index + 1,
            ]);
          }
        }
      }
      return view(
        name,
        ["CONSTRAINT_NAME", "TABLE_NAME", "COLUMN_NAME", "POSITION"],
        rows,
      );
    }

    case "user_sequences":
      return view(
        name,
        ["SEQUENCE_NAME", "INCREMENT_BY", "LAST_NUMBER"],
        [...sequences].map((sequence) => [
          up(sequence.name),
          sequence.step,
          sequence.next,
        ]),
      );
    default:
      return null;
  }
}
const ORACLE_CONSTRAINT_TYPE = {
  primaryKey: "P",
  unique: "U",
  check: "C",
  foreignKey: "R",
} as const;

function view(name: string, columns: string[], rows: Value[][]): Table {
  return {
    schema: {
      kind: "createTable",
      name,
      constraints: [],
      columns: columns.map((column) => ({
        name: column,
        type: "VARCHAR2",
        size: null,
        scale: null,
        notNull: false,
        identity: null,
        default: null,
      })),
    },
    rows: rows.map((values) =>
      Object.fromEntries(
        columns.map((column, index) => [lowercase(column), values[index]]),
      ),
    ),
    nextId: null,
  };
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

export function createEmptyTable(definition: CreateTableStmt): Table {
  const table: Table = { schema: definition, rows: [], nextId: null };

  const seen = new Set<string>();
  for (const column of definition.columns) {
    if (seen.has(lowercase(column.name)))
      throw new SqlError("ORA-00957: duplicate column name");
    seen.add(lowercase(column.name));
    if (typeKind(column.type) === "text" && column.size === null) {
      if (column.type === "CHAR" || column.type === "NCHAR") column.size = 1;
      else if (column.type !== "CLOB")
        throw new SqlError(
          `ORA-00906: missing left parenthesis (${column.type} needs a size)`,
        );
    }
    if (column.identity) {
      if (typeKind(column.type) !== "number")
        throw new SqlError("ORA-30675: identity column must be a numeric type");
      if (table.nextId !== null)
        throw new SqlError(
          "ORA-30669: table can have only one identity column",
        );
      table.nextId = column.identity.start;
      column.notNull = true;
    }
  }

  if (
    definition.constraints.filter(
      (constraint) => constraint.kind === "primaryKey",
    ).length > 1
  )
    throw new SqlError("ORA-02260: table can have only one primary key");
  return table;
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
