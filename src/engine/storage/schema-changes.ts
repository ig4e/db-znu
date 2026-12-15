import type { CreateTableStmt, Statement } from "../ast.ts";
import { SqlError } from "../errors.ts";
import { rowContext } from "../query/context.ts";
import { evaluate } from "../query/evaluator.ts";
import { lowercase } from "../utils.ts";
import { typeKind } from "../values.ts";
import type { DatabaseCatalog } from "./catalog.ts";
import { isKey, primaryKey, foreignKeysReferencing } from "./constraints.ts";
import type { Table } from "./model.ts";

function createEmptyTable(definition: CreateTableStmt): Table {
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

export function createTable(
  catalog: DatabaseCatalog,
  definition: CreateTableStmt,
) {
  if (
    catalog.tables.has(lowercase(definition.name)) ||
    catalog.systemView(lowercase(definition.name))
  )
    throw new SqlError("ORA-00955: name is already used by an existing object");
  const table = createEmptyTable(definition);
  for (const constraint of definition.constraints) {
    if (!constraint.name)
      constraint.name = `SYS_C${String(catalog.nextConstraintId++).padStart(6, "0")}`;
    switch (constraint.kind) {
      case "primaryKey":
        for (const column of constraint.columns)
          catalog.requireColumn(table, column).notNull = true;
        break;
      case "unique":
        for (const column of constraint.columns)
          catalog.requireColumn(table, column);
        break;
      case "check":
        evaluate(
          catalog.storedExpression(constraint.check),
          rowContext(catalog, table, {}),
        );
        break;
      case "foreignKey": {
        for (const column of constraint.columns)
          catalog.requireColumn(table, column);
        let parent = table;
        if (lowercase(constraint.table) !== lowercase(definition.name))
          parent = catalog.writableTable(constraint.table);
        if (constraint.refColumns.length === 0)
          constraint.refColumns = primaryKey(parent);
        for (const column of constraint.refColumns)
          catalog.requireColumn(parent, column);
        if (
          constraint.refColumns.length !== constraint.columns.length ||
          !isKey(parent, constraint.refColumns)
        )
          throw new SqlError(
            `ORA-02270: no matching unique or primary key for this column-list in ${constraint.table.toUpperCase()}`,
          );
        break;
      }
    }
  }
  catalog.tables.set(lowercase(definition.name), table);
  return { message: "Table created." };
}

export function dropTable(
  catalog: DatabaseCatalog,
  name: string,
  ifExists: boolean,
  cascade: boolean,
) {
  if (ifExists && !catalog.tables.has(lowercase(name)))
    return { message: "Table dropped." };
  const table = catalog.writableTable(name);
  for (const { child, foreignKey } of foreignKeysReferencing(
    table,
    catalog.tables.values(),
  )) {
    if (child === table) continue;
    if (!cascade)
      throw new SqlError(
        `ORA-02449: unique/primary keys in table referenced by foreign keys (${foreignKey.name} on ${child.schema.name.toUpperCase()})`,
      );
    child.schema.constraints = child.schema.constraints.filter(
      (constraint) => constraint !== foreignKey,
    );
  }
  catalog.tables.delete(lowercase(name));
  return { message: "Table dropped." };
}

export function truncate(catalog: DatabaseCatalog, name: string) {
  const table = catalog.writableTable(name);
  const child = foreignKeysReferencing(table, catalog.tables.values()).find(
    (reference) => reference.child !== table,
  );
  if (child)
    throw new SqlError(
      `ORA-02266: unique/primary keys in table referenced by enabled foreign keys (${child.foreignKey.name})`,
    );
  table.rows = [];
  return { message: "Table truncated." };
}

export function createSequence(
  catalog: DatabaseCatalog,
  statement: Extract<Statement, { kind: "createSequence" }>,
) {
  if (catalog.sequences.has(lowercase(statement.name)))
    throw new SqlError("ORA-00955: name is already used by an existing object");
  catalog.sequences.set(lowercase(statement.name), {
    name: statement.name,
    step: statement.step,
    next: statement.start,
    current: null,
  });
  return { message: "Sequence created." };
}

export function dropSequence(
  catalog: DatabaseCatalog,
  name: string,
  ifExists: boolean,
) {
  if (!catalog.sequences.delete(lowercase(name)) && !ifExists)
    throw new SqlError("ORA-02289: sequence does not exist");
  return { message: "Sequence dropped." };
}
