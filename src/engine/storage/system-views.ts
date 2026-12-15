import type { Value } from "../ast.ts";
import { lowercase } from "../utils.ts";
import type { Sequence, Table } from "./model.ts";

export function systemView(
  name: string,
  tables: Iterable<Table>,
  sequences: Iterable<Sequence>,
): Table | null {
  const userTables = [...tables];
  const uppercase = (name: string) => name.toUpperCase();
  switch (name) {
    case "dual":
      return buildView(name, ["DUMMY"], [["X"]]);
    case "user_tables":
      return buildView(
        name,
        ["TABLE_NAME", "NUM_ROWS"],
        userTables.map((table) => [
          uppercase(table.schema.name),
          table.rows.length,
        ]),
      );
    case "user_tab_columns": {
      const rows: Value[][] = [];
      for (const table of userTables) {
        for (const [index, column] of table.schema.columns.entries()) {
          let nullable = "Y";
          if (column.notNull) nullable = "N";
          rows.push([
            uppercase(table.schema.name),
            index + 1,
            uppercase(column.name),
            column.type,
            column.size,
            nullable,
          ]);
        }
      }
      return buildView(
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
      for (const table of userTables) {
        for (const constraint of table.schema.constraints) {
          let condition = null;
          let parent = null;
          let deleteRule = null;
          if (constraint.kind === "check") condition = constraint.check;
          if (constraint.kind === "foreignKey") {
            parent = uppercase(constraint.table);
            deleteRule = constraint.onDelete;
          }
          rows.push([
            uppercase(constraint.name),
            ORACLE_CONSTRAINT_TYPE[constraint.kind],
            uppercase(table.schema.name),
            condition,
            parent,
            deleteRule,
          ]);
        }
      }
      return buildView(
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
      for (const table of userTables) {
        for (const constraint of table.schema.constraints) {
          if (constraint.kind === "check") continue;
          for (const [index, column] of constraint.columns.entries()) {
            rows.push([
              uppercase(constraint.name),
              uppercase(table.schema.name),
              uppercase(column),
              index + 1,
            ]);
          }
        }
      }
      return buildView(
        name,
        ["CONSTRAINT_NAME", "TABLE_NAME", "COLUMN_NAME", "POSITION"],
        rows,
      );
    }

    case "user_sequences":
      return buildView(
        name,
        ["SEQUENCE_NAME", "INCREMENT_BY", "LAST_NUMBER"],
        [...sequences].map((sequence) => [
          uppercase(sequence.name),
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

function buildView(name: string, columns: string[], rows: Value[][]): Table {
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
