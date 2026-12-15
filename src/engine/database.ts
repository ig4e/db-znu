import type { Statement, Value } from "./ast.ts";
import { SqlError } from "./errors.ts";
import { parseScript } from "./parser/statements.ts";
import type { ExecutionTrace } from "./query/context.ts";
import { runSelect } from "./query/select.ts";
import { DatabaseCatalog } from "./storage/catalog.ts";
import { describeSchema, describeTable } from "./storage/describe.ts";
import type { Catalog, Table } from "./storage/model.ts";
import { deleteRows, insertRows, updateRows } from "./storage/row-changes.ts";
import {
  createSequence,
  createTable,
  dropSequence,
  dropTable,
  truncate,
} from "./storage/schema-changes.ts";
import { Transactions } from "./storage/transactions.ts";
import { formatRowCount } from "./utils.ts";

interface StatementResult {
  sql: string;
  columns: string[];
  rows: Value[][];
  message: string;
  error?: string;
  timeMs: number;
  trace?: ExecutionTrace;
}

type StatementOutput = {
  message: string;
  columns?: string[];
  rows?: Value[][];
};

const SCHEMA_CHANGES = new Set([
  "createTable",
  "createSequence",
  "dropTable",
  "dropSequence",
  "truncate",
]);
const ROW_CHANGES = new Set(["insert", "update", "delete"]);

export class Database implements Catalog {
  private readonly catalog = new DatabaseCatalog();
  private readonly transactions: Transactions;

  constructor(file?: string) {
    this.transactions = new Transactions(this.catalog, file);
  }

  get pending(): boolean {
    return this.transactions.pending;
  }

  set pending(value: boolean) {
    this.transactions.pending = value;
  }

  schema() {
    return describeSchema(this.catalog.tables.values());
  }

  table(name: string): Table {
    return this.catalog.table(name);
  }

  sequence(name: string, operation: "NEXTVAL" | "CURRVAL"): number {
    return this.catalog.sequence(name, operation);
  }

  execute(sql: string, trace = false): StatementResult[] {
    sql = sql.replace(/\r\n?/g, "\n");
    let statements: ReturnType<typeof parseScript>;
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
    const results: StatementResult[] = [];
    for (const { stmt, text } of statements) {
      let stages: ExecutionTrace | undefined;
      if (trace) stages = [];
      results.push(this.executeOne(stmt, text, stages));
    }
    return results;
  }

  private executeOne(
    stmt: Statement,
    sql: string,
    trace?: ExecutionTrace,
  ): StatementResult {
    const started = performance.now();
    const result: StatementResult = {
      sql,
      columns: [],
      rows: [],
      message: "",
      timeMs: 0,
    };
    if (trace) result.trace = trace;
    const changesSchema = SCHEMA_CHANGES.has(stmt.kind);
    const changesRows = ROW_CHANGES.has(stmt.kind);

    if (changesSchema) this.transactions.commit(); // Commit before DDL, even if the statement fails.
    let snapshotBeforeWrite: string | null = null;
    if (changesSchema || changesRows)
      snapshotBeforeWrite = this.transactions.snapshot();
    try {
      const output = this.runStatement(stmt, trace);
      result.message = output.message;
      if (output.columns) result.columns = output.columns;
      if (output.rows) result.rows = output.rows;
      if (changesSchema) this.transactions.commit();
      if (changesRows) this.pending = true;
      if (trace && stmt.kind !== "select") {
        const stage = stmt.kind.replace(/[A-Z]/g, " $&").toUpperCase();
        trace.push({ stage, detail: output.message });
        if (changesRows)
          trace.push({
            stage: "PENDING",
            detail: "Waiting for COMMIT or ROLLBACK",
          });
        if (changesSchema)
          trace.push({
            stage: "COMMIT",
            detail: "Schema changes saved automatically",
          });
      }
    } catch (error) {
      if (snapshotBeforeWrite) this.transactions.restore(snapshotBeforeWrite);
      result.error = errorText(error);
      if (trace && snapshotBeforeWrite)
        trace.push({ stage: "ROLLBACK", detail: "Undid this statement" });
    }
    result.timeMs = performance.now() - started;
    return result;
  }

  private runStatement(
    stmt: Statement,
    trace?: ExecutionTrace,
  ): StatementOutput {
    const { catalog, transactions } = this;
    switch (stmt.kind) {
      case "select": {
        const { columns, rows } = runSelect(stmt, this, null, trace);
        return {
          columns,
          rows,
          message: `${formatRowCount(rows.length)} selected.`,
        };
      }
      case "createTable":
        return createTable(catalog, stmt);
      case "dropTable":
        return dropTable(catalog, stmt.name, stmt.ifExists, stmt.cascade);
      case "truncate":
        return truncate(catalog, stmt.table);
      case "createSequence":
        return createSequence(catalog, stmt);
      case "dropSequence":
        return dropSequence(catalog, stmt.name, stmt.ifExists);
      case "insert":
        return insertRows(catalog, stmt);
      case "update":
        return updateRows(catalog, stmt);
      case "delete":
        return deleteRows(catalog, stmt);
      case "commit":
        transactions.commit();
        return { message: "Commit complete." };
      case "rollback":
        transactions.rollback(stmt.savepoint);
        return { message: "Rollback complete." };
      case "savepoint":
        transactions.savepoint(stmt.name);
        return { message: "Savepoint created." };
      case "describe":
        return describeTable(this.table(stmt.table), stmt.table);
    }
  }
}

function errorText(error: unknown): string {
  if (error instanceof SqlError) return error.message;
  if (error instanceof Error) return `Internal error: ${error.message}`;
  return String(error);
}
