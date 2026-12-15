import type { DeleteStmt, InsertStmt, UpdateStmt, Value } from "../ast.ts";
import { SqlError } from "../errors.ts";
import { emptyContext, rowContext } from "../query/context.ts";
import { evaluate } from "../query/evaluator.ts";
import { runSelect } from "../query/select.ts";
import { lowercase, formatRowCount } from "../utils.ts";
import { convertForColumn, truth } from "../values.ts";
import type { DatabaseCatalog } from "./catalog.ts";
import {
  checkKeys,
  createOrphanTest,
  foreignKeysReferencing,
} from "./constraints.ts";
import type { Row, Table } from "./model.ts";

export function insertRows(catalog: DatabaseCatalog, statement: InsertStmt) {
  const table = catalog.writableTable(statement.table);
  let targetColumns = table.schema.columns;
  if (statement.columns)
    targetColumns = statement.columns.map((name) =>
      catalog.requireColumn(table, name),
    );

  const valueRows: Value[][] = [];
  if (statement.query) {
    const result = runSelect(statement.query, catalog);
    for (const row of result.rows) valueRows.push(row);
  } else {
    for (const expressions of statement.rows!) {
      const values: Value[] = [];
      for (const expression of expressions) {
        values.push(evaluate(expression, emptyContext(catalog)));
      }
      valueRows.push(values);
    }
  }

  for (const values of valueRows) {
    if (values.length < targetColumns.length)
      throw new SqlError("ORA-00947: not enough values");
    if (values.length > targetColumns.length)
      throw new SqlError("ORA-00913: too many values");
    const row: Row = {};
    for (const column of table.schema.columns) {
      const index = targetColumns.indexOf(column);
      let value: Value;
      if (index >= 0) {
        value = values[index];
        if (column.identity && column.identity.always && value !== null)
          throw new SqlError(
            `ORA-32795: cannot insert into a generated always identity column (${column.name.toUpperCase()})`,
          );
      } else if (column.default) {
        value = evaluate(
          catalog.storedExpression(column.default),
          emptyContext(catalog),
        );
      } else {
        value = null;
      }
      if (column.identity && value === null) {
        value = table.nextId;
        table.nextId! += column.identity.step;
      }
      row[lowercase(column.name)] = value;
    }
    table.rows.push(checkRow(catalog, table, row));
  }
  checkKeys(table, catalog);
  return { message: `${formatRowCount(valueRows.length)} created.` };
}

export function updateRows(catalog: DatabaseCatalog, statement: UpdateStmt) {
  const table = catalog.writableTable(statement.table);
  const changes = statement.set.map((assignment) => ({
    column: catalog.requireColumn(table, assignment.column),
    value: assignment.value,
  }));
  let count = 0;
  table.rows = table.rows.map((row) => {
    const context = rowContext(catalog, table, row);
    if (statement.where && truth(evaluate(statement.where, context)) !== true)
      return row;
    count++;
    const updated = { ...row };
    for (const { column, value } of changes) {
      if (column.identity && column.identity.always)
        throw new SqlError(
          `ORA-32796: cannot update a generated always identity column (${column.name.toUpperCase()})`,
        );
      updated[lowercase(column.name)] = evaluate(value, context); // All assignments read the original row.
    }
    return checkRow(catalog, table, updated);
  });
  checkKeys(table, catalog);
  return { message: `${formatRowCount(count)} updated.` };
}

export function deleteRows(catalog: DatabaseCatalog, statement: DeleteStmt) {
  const table = catalog.writableTable(statement.table);
  const before = table.rows.length;
  const where = statement.where;
  const remaining: Row[] = [];
  if (where) {
    for (const row of table.rows) {
      const matches = truth(evaluate(where, rowContext(catalog, table, row)));
      if (matches !== true) remaining.push(row);
    }
  }
  table.rows = remaining;
  applyDeleteRules(catalog, table);
  checkKeys(table, catalog);
  return { message: `${formatRowCount(before - table.rows.length)} deleted.` };
}

function applyDeleteRules(catalog: DatabaseCatalog, parent: Table): void {
  for (const { child, foreignKey } of foreignKeysReferencing(
    parent,
    catalog.tables.values(),
  )) {
    if (foreignKey.onDelete === "NO ACTION") continue;
    const isOrphan = createOrphanTest(foreignKey, parent);
    if (foreignKey.onDelete === "CASCADE") {
      const before = child.rows.length;
      child.rows = child.rows.filter((row) => !isOrphan(row));
      if (child.rows.length !== before) applyDeleteRules(catalog, child);
    } else {
      const cleared = Object.fromEntries(
        foreignKey.columns.map((column) => [lowercase(column), null]),
      );
      child.rows = child.rows.map((row) => {
        if (!isOrphan(row)) return row;
        return checkRow(catalog, child, { ...row, ...cleared });
      });
    }
  }
}

function checkRow(catalog: DatabaseCatalog, table: Table, row: Row): Row {
  const tableName = table.schema.name.toUpperCase();
  for (const column of table.schema.columns) {
    const key = lowercase(column.name);
    let value = row[key];
    if (value === undefined) value = null;
    row[key] = convertForColumn(value, column, tableName);
    if (row[key] === null && column.notNull)
      throw new SqlError(
        `ORA-01400: cannot insert NULL into (${tableName}.${column.name.toUpperCase()})`,
      );
  }
  for (const constraint of table.schema.constraints) {
    // Only FALSE violates a CHECK. NULL passes.
    if (
      constraint.kind === "check" &&
      truth(
        evaluate(
          catalog.storedExpression(constraint.check),
          rowContext(catalog, table, row),
        ),
      ) === false
    )
      throw new SqlError(
        `ORA-02290: check constraint (${constraint.name}) violated — ${constraint.check}`,
      );
  }
  return row;
}
