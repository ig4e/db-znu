import fs from "node:fs";
import path from "node:path";
import type {
  ColumnDef,
  CreateTableStmt,
  DeleteStmt,
  Expr,
  InsertStmt,
  Statement,
  UpdateStmt,
  Value,
} from "./ast.ts";
import { SqlError } from "./errors.ts";
import {
  evaluate,
  qualify,
  runSelect,
  type Trace,
  type Catalog,
  type Context,
  type Row,
  type Table,
} from "./executor.ts";
import { parseExpression, parseScript } from "./parser.ts";
import { convertForColumn, truth } from "./values.ts";

interface Result {
  sql: string;
  columns: string[];
  rows: Value[][];
  message: string;
  error?: string;
  timeMs: number;
  trace?: Trace;
}

type Output = { message: string; columns?: string[]; rows?: Value[][] };

import {
  describeSchema,
  systemView,
  createEmptyTable,
  describeTable,
  type Sequence,
} from "./schema.ts";
import {
  checkKeys,
  isKey,
  orphanTest,
  primaryKey,
  referencing,
} from "./constraints.ts";
import { lowercase } from "./utils.ts";

const DDL = new Set([
  "createTable",
  "createSequence",
  "dropTable",
  "dropSequence",
  "truncate",
]);
const DML = new Set(["insert", "update", "delete"]);

export class Database implements Catalog {
  private tables = new Map<string, Table>(); // key: lower-case table name
  private sequences = new Map<string, Sequence>();
  private committed: string;
  private savepoints = new Map<string, string>();
  private nextConstraintId = 1; // unnamed constraints are called SYS_C000001, SYS_C000002, ... like Oracle does
  private parsedChecks = new Map<string, Expr>();
  private file: string | undefined;
  pending = false;

  constructor(file?: string) {
    this.file = file;
    if (file && fs.existsSync(file)) {
      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      for (const table of saved.tables as Table[])
        this.tables.set(lowercase(table.schema.name), table);
      for (const sequence of saved.sequences as Sequence[])
        this.sequences.set(lowercase(sequence.name), {
          ...sequence,
          current: null,
        });
      this.nextConstraintId = saved.nextConstraintId;
    }
    this.committed = this.snapshot();
  }

  execute(sql: string, trace = false): Result[] {
    sql = sql.replace(/\r\n?/g, "\n");
    let statements: { stmt: Statement; text: string }[];
    try {
      statements = parseScript(sql);
    } catch (error) {
      return [
        {
          sql,
          columns: [],
          rows: [],
          message: "",
          error: errorText(error),
          timeMs: 0,
        },
      ];
    }
    const results: Result[] = [];
    for (const { stmt, text } of statements) {
      let stages: Trace | undefined;
      if (trace) stages = [];
      results.push(this.executeOne(stmt, text, stages));
    }
    return results;
  }

  private executeOne(stmt: Statement, sql: string, trace?: Trace): Result {
    const started = performance.now();
    const result: Result = {
      sql,
      columns: [],
      rows: [],
      message: "",
      timeMs: 0,
    };
    if (trace) result.trace = trace;
    const isDDL = DDL.has(stmt.kind);
    const isDML = DML.has(stmt.kind);

    if (isDDL) this.commit(); // Oracle commits pending work before any DDL ...
    let before: string | null = null;
    if (isDDL || isDML) before = this.snapshot();
    try {
      const out = this.run(stmt, trace);
      result.message = out.message;
      if (out.columns) result.columns = out.columns;
      if (out.rows) result.rows = out.rows;
      if (isDDL) this.commit(); // ... and commits again after it
      if (isDML) this.pending = true;
      if (trace && stmt.kind !== "select") {
        const stage = stmt.kind.replace(/[A-Z]/g, " $&").toUpperCase();
        trace.push({ stage, detail: out.message });
        if (isDML)
          trace.push({
            stage: "PENDING",
            detail: "Waiting for COMMIT or ROLLBACK",
          });
        if (isDDL)
          trace.push({
            stage: "COMMIT",
            detail: "Schema changes saved automatically",
          });
      }
    } catch (error) {
      if (before) this.restore(before);
      result.error = errorText(error);
      if (trace && before)
        trace.push({ stage: "ROLLBACK", detail: "Undid this statement" });
    }
    result.timeMs = performance.now() - started;
    return result;
  }

  schema() {
    return describeSchema(this.tables.values());
  }

  private systemView(name: string) {
    return systemView(name, this.tables.values(), this.sequences.values());
  }
  private snapshot(): string {
    return JSON.stringify([...this.tables.values()]);
  }
  private restore(snapshot: string): void {
    const tables = JSON.parse(snapshot) as Table[];
    this.tables = new Map(
      tables.map((table) => [lowercase(table.schema.name), table]),
    );
  }
  private commit(): void {
    this.committed = this.snapshot();
    this.savepoints.clear();
    this.pending = false;
    this.save();
  }
  private rollback(savepoint: string | null): void {
    if (savepoint === null) {
      this.restore(this.committed);
      this.savepoints.clear();
      this.pending = false;
      return;
    }
    const snapshot = this.savepoints.get(lowercase(savepoint));
    if (!snapshot)
      throw new SqlError(
        `ORA-01086: savepoint '${savepoint.toUpperCase()}' never established`,
      );
    this.restore(snapshot);
  }
  private save(): void {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const data = {
      tables: JSON.parse(this.committed),
      sequences: [...this.sequences.values()],
      nextConstraintId: this.nextConstraintId,
    };
    const tmp = this.file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
    fs.renameSync(tmp, this.file);
  }

  private run(stmt: Statement, trace?: Trace): Output {
    switch (stmt.kind) {
      case "select": {
        const { columns, rows } = runSelect(stmt, this, null, trace);
        return {
          columns,
          rows,
          message: `${plural(rows.length, "row")} selected.`,
        };
      }
      case "createTable":
        return this.createTable(stmt);
      case "dropTable":
        return this.dropTable(stmt.name, stmt.ifExists, stmt.cascade);
      case "truncate":
        return this.truncate(stmt.table);
      case "createSequence":
        if (this.sequences.has(lowercase(stmt.name)))
          throw new SqlError(
            "ORA-00955: name is already used by an existing object",
          );
        this.sequences.set(lowercase(stmt.name), {
          name: stmt.name,
          step: stmt.step,
          next: stmt.start,
          current: null,
        });
        return { message: "Sequence created." };
      case "dropSequence":
        if (!this.sequences.delete(lowercase(stmt.name)) && !stmt.ifExists)
          throw new SqlError("ORA-02289: sequence does not exist");
        return { message: "Sequence dropped." };
      case "insert":
        return this.insert(stmt);
      case "update":
        return this.update(stmt);
      case "delete":
        return this.delete(stmt);
      case "commit":
        this.commit();
        return { message: "Commit complete." };
      case "rollback":
        this.rollback(stmt.savepoint);
        return { message: "Rollback complete." };
      case "savepoint":
        this.savepoints.set(lowercase(stmt.name), this.snapshot());
        return { message: "Savepoint created." };
      case "describe":
        return describeTable(this.table(stmt.table), stmt.table);
    }
  }

  table(name: string): Table {
    const key = lowercase(name);
    const stored = this.tables.get(key);
    if (stored) return stored;
    const table = this.systemView(key);
    if (!table)
      throw new SqlError(
        `ORA-00942: table or view does not exist: ${name.toUpperCase()}`,
      );
    return table;
  }

  private userTable(name: string): Table {
    const table = this.tables.get(lowercase(name));
    if (table) return table;
    this.table(name);
    throw new SqlError(
      `ORA-01031: insufficient privileges — ${name.toUpperCase()} is read-only`,
    );
  }

  private column(table: Table, name: string): ColumnDef {
    const column = table.schema.columns.find(
      (column) => lowercase(column.name) === lowercase(name),
    );
    if (!column)
      throw new SqlError(
        `ORA-00904: "${name.toUpperCase()}": invalid identifier`,
      );
    return column;
  }

  sequence(name: string, op: "NEXTVAL" | "CURRVAL"): number {
    const seq = this.sequences.get(lowercase(name));
    if (!seq)
      throw new SqlError(
        `ORA-02289: sequence does not exist: ${name.toUpperCase()}`,
      );
    if (op === "NEXTVAL") {
      seq.current = seq.next;
      seq.next += seq.step;
    }
    if (seq.current === null)
      throw new SqlError(
        `ORA-08002: sequence ${name.toUpperCase()}.CURRVAL is not yet defined in this session`,
      );
    return seq.current;
  }

  private parsed(sql: string): Expr {
    let expression = this.parsedChecks.get(sql);
    if (!expression) {
      expression = parseExpression(sql);
      this.parsedChecks.set(sql, expression);
    }
    return expression;
  }

  private emptyContext(): Context {
    return { db: this, sources: [], row: {}, group: null, outer: null };
  }

  private rowContext(table: Table, row: Row): Context {
    const alias = lowercase(table.schema.name);
    return {
      db: this,
      sources: [{ alias, table }],
      row: qualify(alias, row),
      group: null,
      outer: null,
    };
  }

  private createTable(definition: CreateTableStmt): Output {
    if (
      this.tables.has(lowercase(definition.name)) ||
      this.systemView(lowercase(definition.name))
    )
      throw new SqlError(
        "ORA-00955: name is already used by an existing object",
      );
    const table = createEmptyTable(definition);
    for (const constraint of definition.constraints) {
      if (!constraint.name)
        constraint.name = `SYS_C${String(this.nextConstraintId++).padStart(6, "0")}`;
      switch (constraint.kind) {
        case "primaryKey":
          for (const column of constraint.columns)
            this.column(table, column).notNull = true; // a primary key is never NULL
          break;
        case "unique":
          for (const column of constraint.columns) this.column(table, column);
          break;
        case "check":
          evaluate(this.parsed(constraint.check), this.rowContext(table, {}));
          break;
        case "foreignKey": {
          for (const column of constraint.columns) this.column(table, column);
          let parent = table;
          if (lowercase(constraint.table) !== lowercase(definition.name))
            parent = this.userTable(constraint.table);
          if (constraint.refColumns.length === 0)
            constraint.refColumns = primaryKey(parent); // REFERENCES t  means  t's primary key
          for (const column of constraint.refColumns)
            this.column(parent, column);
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
    this.tables.set(lowercase(definition.name), table);
    return { message: "Table created." };
  }

  private dropTable(name: string, ifExists: boolean, cascade: boolean): Output {
    const table = this.tables.get(lowercase(name));
    if (!table) {
      if (ifExists) return { message: "Table dropped." };
      this.userTable(name);
    }
    for (const { child, fk } of referencing(table!, this.tables.values())) {
      if (child === table) continue;
      if (!cascade)
        throw new SqlError(
          `ORA-02449: unique/primary keys in table referenced by foreign keys (${fk.name} on ${child.schema.name.toUpperCase()})`,
        );
      child.schema.constraints = child.schema.constraints.filter(
        (constraint) => constraint !== fk,
      );
    }
    this.tables.delete(lowercase(name));
    return { message: "Table dropped." };
  }

  private truncate(name: string): Output {
    const table = this.userTable(name);
    const child = referencing(table, this.tables.values()).find(
      (reference) => reference.child !== table,
    );
    if (child)
      throw new SqlError(
        `ORA-02266: unique/primary keys in table referenced by enabled foreign keys (${child.fk.name})`,
      );
    table.rows = [];
    return { message: "Table truncated." };
  }

  private insert(statement: InsertStmt): Output {
    const table = this.userTable(statement.table);
    let targetColumns = table.schema.columns;
    if (statement.columns)
      targetColumns = statement.columns.map((name) => this.column(table, name));

    const valueRows: Value[][] = [];
    if (statement.query) {
      const result = runSelect(statement.query, this);
      for (const row of result.rows) valueRows.push(row);
    } else {
      for (const expressions of statement.rows!) {
        const values: Value[] = [];
        for (const expression of expressions) {
          values.push(evaluate(expression, this.emptyContext()));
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
          value = evaluate(this.parsed(column.default), this.emptyContext());
        } else {
          value = null;
        }
        if (column.identity && value === null) {
          value = table.nextId;
          table.nextId! += column.identity.step;
        }
        row[lowercase(column.name)] = value;
      }
      table.rows.push(this.checkRow(table, row));
    }
    checkKeys(table, this, this.tables.values());
    return { message: `${plural(valueRows.length, "row")} created.` };
  }

  private update(statement: UpdateStmt): Output {
    const table = this.userTable(statement.table);
    const changes = statement.set.map((assignment) => ({
      column: this.column(table, assignment.column),
      value: assignment.value,
    }));
    let count = 0;
    table.rows = table.rows.map((row) => {
      const context = this.rowContext(table, row);
      if (statement.where && truth(evaluate(statement.where, context)) !== true)
        return row;
      count++;
      const updated = { ...row };
      for (const { column, value } of changes) {
        if (column.identity && column.identity.always)
          throw new SqlError(
            `ORA-32796: cannot update a generated always identity column (${column.name.toUpperCase()})`,
          );
        updated[lowercase(column.name)] = evaluate(value, context); // every SET sees the *old* values of the row
      }
      return this.checkRow(table, updated);
    });
    checkKeys(table, this, this.tables.values());
    return { message: `${plural(count, "row")} updated.` };
  }

  private delete(statement: DeleteStmt): Output {
    const table = this.userTable(statement.table);
    const before = table.rows.length;
    const where = statement.where;
    const remaining: Row[] = [];
    if (where) {
      for (const row of table.rows) {
        const matches = truth(evaluate(where, this.rowContext(table, row)));
        if (matches !== true) remaining.push(row);
      }
    }
    table.rows = remaining;
    this.applyDeleteRules(table);
    checkKeys(table, this, this.tables.values());
    return { message: `${plural(before - table.rows.length, "row")} deleted.` };
  }

  private applyDeleteRules(parent: Table): void {
    for (const { child, fk } of referencing(parent, this.tables.values())) {
      if (fk.onDelete === "NO ACTION") continue;
      const isOrphan = orphanTest(fk, parent);
      if (fk.onDelete === "CASCADE") {
        const before = child.rows.length;
        child.rows = child.rows.filter((row) => !isOrphan(row));
        if (child.rows.length !== before) this.applyDeleteRules(child);
      } else {
        const cleared = Object.fromEntries(
          fk.columns.map((column) => [lowercase(column), null]),
        );
        child.rows = child.rows.map((row) => {
          if (!isOrphan(row)) return row;
          return this.checkRow(child, { ...row, ...cleared });
        });
      }
    }
  }

  private checkRow(table: Table, row: Row): Row {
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
      // A CHECK fails only when it is definitely FALSE. NULL (unknown) passes, as in Oracle.
      if (
        constraint.kind === "check" &&
        truth(
          evaluate(this.parsed(constraint.check), this.rowContext(table, row)),
        ) === false
      )
        throw new SqlError(
          `ORA-02290: check constraint (${constraint.name}) violated — ${constraint.check}`,
        );
    }
    return row;
  }
}
function errorText(error: unknown): string {
  if (error instanceof SqlError) return error.message;
  if (error instanceof Error) return `Internal error: ${error.message}`;
  return String(error);
}

function plural(count: number, word: string): string {
  if (count === 1) return `1 ${word}`;
  return `${count} ${word}s`;
}
