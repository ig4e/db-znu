import type { ColumnDef, Expr } from "../ast.ts";
import { SqlError } from "../errors.ts";
import { parseExpression } from "../parser/statements.ts";
import { lowercase } from "../utils.ts";
import type { Catalog, Sequence, Table } from "./model.ts";
import { systemView } from "./system-views.ts";

export class DatabaseCatalog implements Catalog {
  tables = new Map<string, Table>();
  readonly sequences = new Map<string, Sequence>();
  nextConstraintId = 1;
  private readonly storedExpressions = new Map<string, Expr>();

  systemView(name: string) {
    return systemView(name, this.tables.values(), this.sequences.values());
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

  writableTable(name: string): Table {
    const table = this.tables.get(lowercase(name));
    if (table) return table;
    this.table(name);
    throw new SqlError(
      `ORA-01031: insufficient privileges — ${name.toUpperCase()} is read-only`,
    );
  }

  requireColumn(table: Table, name: string): ColumnDef {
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
    const sequence = this.sequences.get(lowercase(name));
    if (!sequence)
      throw new SqlError(
        `ORA-02289: sequence does not exist: ${name.toUpperCase()}`,
      );
    if (op === "NEXTVAL") {
      sequence.current = sequence.next;
      sequence.next += sequence.step;
    }
    if (sequence.current === null)
      throw new SqlError(
        `ORA-08002: sequence ${name.toUpperCase()}.CURRVAL is not yet defined in this session`,
      );
    return sequence.current;
  }

  storedExpression(sql: string): Expr {
    let expression = this.storedExpressions.get(sql);
    if (!expression) {
      expression = parseExpression(sql);
      this.storedExpressions.set(sql, expression);
    }
    return expression;
  }
}
