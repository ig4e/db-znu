import type {
  ColumnDef,
  Constraint,
  CreateTableStmt,
  Expr,
  ForeignKey,
  JoinClause,
  SelectCore,
  SelectItem,
  SelectStmt,
  SetOperator,
  Statement,
} from "./ast.ts";

import type { Token } from "./lexer.ts";
import { ExpressionParser } from "./expression-parser.ts";
export { sqlName } from "./expression-parser.ts";
import { lowercase } from "./utils.ts";

export function parseScript(
  sql: string,
  tokens?: Token[],
): { stmt: Statement; text: string }[] {
  const parser = new Parser(sql, tokens);
  const statements = [];
  while (!parser.atEnd()) {
    if (parser.acceptSymbol(";", "/")) continue;
    const start = parser.peek().start;
    const stmt = parser.statement();
    const text = sql.slice(start, parser.previousEnd()).trim();
    statements.push({ stmt, text });
    if (parser.atEnd()) break;
    if (!parser.acceptSymbol(";", "/"))
      parser.fail("ORA-00933: SQL command not properly ended");
  }
  return statements;
}

export function parseExpression(sql: string): Expr {
  const parser = new Parser(sql);
  const expression = parser.expr();
  if (!parser.atEnd()) parser.fail("Unexpected text after expression");
  return expression;
}

class Parser extends ExpressionParser {
  private nameList(): string[] {
    this.expect("(");
    const names = [this.ident("a column name")];
    while (this.acceptSymbol(",")) names.push(this.ident("a column name"));
    this.expect(")");
    return names;
  }
  private expressionText(parse: () => Expr): string {
    const start = this.peek().start;
    parse();
    return this.sql.slice(start, this.previousEnd());
  }

  statement(): Statement {
    if (this.isWord("SELECT") || this.isSymbol("(")) return this.select();
    if (this.acceptWord("INSERT")) return this.insert();
    if (this.acceptWord("UPDATE")) return this.update();
    if (this.acceptWord("DELETE")) return this.delete();
    if (this.acceptWord("CREATE", "TABLE")) return this.createTable();
    if (this.acceptWord("CREATE", "SEQUENCE")) return this.createSequence();
    if (this.acceptWord("DROP", "TABLE")) {
      const ifExists = this.acceptWord("IF", "EXISTS");
      const name = this.ident("a table name");
      const cascade = this.acceptWord("CASCADE", "CONSTRAINTS");
      return { kind: "dropTable", name, ifExists, cascade };
    }
    if (this.acceptWord("DROP", "SEQUENCE")) {
      const ifExists = this.acceptWord("IF", "EXISTS");
      return {
        kind: "dropSequence",
        name: this.ident("a sequence name"),
        ifExists,
      };
    }
    if (this.acceptWord("TRUNCATE", "TABLE"))
      return { kind: "truncate", table: this.ident("a table name") };
    if (this.acceptWord("COMMIT")) {
      return { kind: "commit" };
    }
    if (this.acceptWord("ROLLBACK")) {
      if (!this.acceptWord("TO")) return { kind: "rollback", savepoint: null };
      this.acceptWord("SAVEPOINT");
      return { kind: "rollback", savepoint: this.ident("a savepoint name") };
    }
    if (this.acceptWord("SAVEPOINT"))
      return { kind: "savepoint", name: this.ident("a savepoint name") };
    if (this.acceptWord("DESCRIBE") || this.acceptWord("DESC"))
      return { kind: "describe", table: this.ident("a table name") };
    this.fail("ORA-00900: invalid SQL statement");
  }

  private createTable(): CreateTableStmt {
    const stmt: CreateTableStmt = {
      kind: "createTable",
      name: this.ident("a table name"),
      columns: [],
      constraints: [],
    };
    this.expect("(");
    do {
      const name = this.readConstraintName();
      const constraint = this.tableConstraint(name);
      if (constraint) stmt.constraints.push(constraint);
      else if (name)
        this.fail("Expected PRIMARY KEY, UNIQUE, CHECK or FOREIGN KEY");
      else stmt.columns.push(this.columnDef(stmt));
    } while (this.acceptSymbol(","));
    this.expect(")");
    return stmt;
  }

  private tableConstraint(name: string): Constraint | null {
    if (this.acceptWord("PRIMARY", "KEY"))
      return { kind: "primaryKey", name, columns: this.nameList() };
    if (this.acceptWord("UNIQUE"))
      return { kind: "unique", name, columns: this.nameList() };
    if (this.acceptWord("CHECK"))
      return { kind: "check", name, check: this.checkCondition() };
    if (this.acceptWord("FOREIGN", "KEY")) {
      const columns = this.nameList();
      this.expectWord("REFERENCES");
      return this.references(name, columns);
    }
    return null;
  }

  private checkCondition(): string {
    this.expect("(");
    const text = this.expressionText(() => this.expr());
    this.expect(")");
    return text;
  }

  private references(name: string, columns: string[]): ForeignKey {
    const table = this.ident("a table name");
    let refColumns: string[] = [];
    if (this.isSymbol("(")) refColumns = this.nameList();
    let onDelete: ForeignKey["onDelete"] = "NO ACTION";
    if (this.acceptWord("ON", "DELETE", "CASCADE")) onDelete = "CASCADE";
    else if (this.acceptWord("ON", "DELETE", "SET", "NULL"))
      onDelete = "SET NULL";
    return { kind: "foreignKey", name, columns, table, refColumns, onDelete };
  }

  private columnDef(table: CreateTableStmt): ColumnDef {
    const col: ColumnDef = {
      name: this.ident("a column name"),
      type: "",
      size: null,
      scale: null,
      notNull: false,
      identity: null,
      default: null,
    };
    col.type = this.ident("a data type").toUpperCase();
    if (this.acceptSymbol("(")) {
      col.size = this.number();
      if (!this.acceptWord("BYTE")) this.acceptWord("CHAR");
      if (this.acceptSymbol(",")) col.scale = this.number();
      this.expect(")");
    }
    while (true) {
      const name = this.readConstraintName();
      if (this.acceptWord("PRIMARY", "KEY"))
        table.constraints.push({
          kind: "primaryKey",
          name,
          columns: [col.name],
        });
      else if (this.acceptWord("UNIQUE"))
        table.constraints.push({ kind: "unique", name, columns: [col.name] });
      else if (this.acceptWord("CHECK"))
        table.constraints.push({
          kind: "check",
          name,
          check: this.checkCondition(),
        });
      else if (this.acceptWord("REFERENCES"))
        table.constraints.push(this.references(name, [col.name]));
      else if (this.acceptWord("NOT", "NULL")) {
        col.notNull = true;
        if (name) col.notNullName = name;
      } else if (this.acceptWord("NULL")) col.notNull = false;
      else if (this.acceptWord("DEFAULT"))
        col.default = this.expressionText(() => this.additive());
      else if (this.acceptWord("GENERATED")) col.identity = this.identity();
      else if (name) this.fail("Expected a constraint after CONSTRAINT name");
      else return col;
    }
  }

  private readSequenceOptions() {
    let start = 1;
    let step = 1;
    while (true) {
      if (this.acceptWord("START", "WITH")) start = this.number();
      else if (this.acceptWord("INCREMENT", "BY")) step = this.number();
      else return { start, step };
    }
  }

  private identity(): NonNullable<ColumnDef["identity"]> {
    const byDefault = this.acceptWord("BY", "DEFAULT");
    if (!byDefault) this.acceptWord("ALWAYS");
    this.expectWord("AS", "IDENTITY");
    if (!this.acceptSymbol("("))
      return { start: 1, step: 1, always: !byDefault };
    const options = this.readSequenceOptions();
    this.expect(")");
    return { ...options, always: !byDefault };
  }

  private createSequence(): Statement {
    const name = this.ident("a sequence name");
    return { kind: "createSequence", name, ...this.readSequenceOptions() };
  }

  private insert(): Statement {
    this.expectWord("INTO");
    const table = this.ident("a table name");
    let columns: string[] | null = null;
    if (this.isSymbol("(")) columns = this.nameList();
    if (this.isWord("SELECT"))
      return {
        kind: "insert",
        table,
        columns,
        rows: null,
        query: this.select(),
      };
    this.expectWord("VALUES");
    const rows: Expr[][] = [];
    do rows.push(this.exprList());
    while (this.acceptSymbol(",")); // several rows at once (allowed since Oracle 23ai)
    return { kind: "insert", table, columns, rows, query: null };
  }

  private update(): Statement {
    const table = this.ident("a table name");
    this.expectWord("SET");
    const set: { column: string; value: Expr }[] = [];
    do {
      const column = this.ident("a column name");
      this.expect("=");
      set.push({ column, value: this.expr() });
    } while (this.acceptSymbol(","));
    const where = this.readWhere();
    return { kind: "update", table, set, where };
  }

  private delete(): Statement {
    this.acceptWord("FROM");
    const table = this.ident("a table name");
    const where = this.readWhere();
    return { kind: "delete", table, where };
  }

  select(): SelectStmt {
    const core = this.selectCore();
    const compounds: SelectStmt["compounds"] = [];
    while (true) {
      const op = this.readSetOperator();
      if (!op) break;
      compounds.push({ op, core: this.selectCore() });
    }
    const orderBy = this.readOrdering();
    const fetchFirst = this.readLimit();
    return { kind: "select", ...core, compounds, orderBy, fetchFirst };
  }

  private readSetOperator(): SetOperator | null {
    if (this.acceptWord("UNION", "ALL")) return "UNION ALL";
    if (this.acceptWord("UNION")) return "UNION";
    if (this.acceptWord("INTERSECT")) return "INTERSECT";
    if (this.acceptWord("MINUS")) return "MINUS";
    return null;
  }

  private readOrdering(): SelectStmt["orderBy"] {
    const ordering: SelectStmt["orderBy"] = [];
    if (!this.acceptWord("ORDER", "BY")) return ordering;
    do {
      const expr = this.expr();
      const desc = this.acceptWord("DESC");
      if (!desc) this.acceptWord("ASC");
      let nullsFirst = desc;
      if (this.acceptWord("NULLS", "FIRST")) nullsFirst = true;
      else if (this.acceptWord("NULLS", "LAST")) nullsFirst = false;
      ordering.push({ expr, desc, nullsFirst });
    } while (this.acceptSymbol(","));
    return ordering;
  }

  private readLimit(): number | null {
    if (!this.acceptWord("FETCH")) return null;
    if (!this.acceptWord("FIRST")) this.expectWord("NEXT");
    const limit = this.number();
    if (!this.acceptWord("ROWS")) this.expectWord("ROW");
    this.expectWord("ONLY");
    return limit;
  }

  private readConstraintName(): string {
    if (!this.acceptWord("CONSTRAINT")) return "";
    return this.ident("a constraint name");
  }

  private readWhere(): Expr | null {
    if (!this.acceptWord("WHERE")) return null;
    return this.expr();
  }

  private selectCore(): SelectCore {
    if (this.acceptSymbol("(")) {
      const inner = this.selectCore();
      this.expect(")");
      return inner;
    }
    this.expectWord("SELECT");
    const core: SelectCore = {
      distinct: false,
      columns: [],
      from: [],
      where: null,
      groupBy: [],
      having: null,
    };
    core.distinct = this.acceptWord("DISTINCT");
    if (!core.distinct) this.acceptWord("ALL");
    do core.columns.push(this.selectItem());
    while (this.acceptSymbol(","));

    this.expectWord("FROM"); // Oracle always needs FROM; use the DUAL table for SELECT 1+1 FROM DUAL
    core.from = this.readSources();

    core.where = this.readWhere();
    if (this.acceptWord("GROUP", "BY")) {
      do core.groupBy.push(this.expr());
      while (this.acceptSymbol(","));
    }
    if (this.acceptWord("HAVING")) core.having = this.expr();
    return core;
  }

  private readSources(): JoinClause[] {
    const first = this.tableRef();
    const sources: JoinClause[] = [{ kind: "from", ...first, on: null }];

    while (true) {
      const kind = this.joinKind();
      if (!kind) return sources;

      const table = this.tableRef();
      let on: Expr | null = null;
      if (kind !== "cross") {
        this.expectWord("ON");
        on = this.expr();
      }
      sources.push({ kind, ...table, on });
    }
  }

  private joinKind(): JoinClause["kind"] | null {
    if (this.acceptSymbol(",")) return "cross";
    if (this.acceptWord("JOIN") || this.acceptWord("INNER", "JOIN"))
      return "inner";
    if (
      this.acceptWord("LEFT", "JOIN") ||
      this.acceptWord("LEFT", "OUTER", "JOIN")
    )
      return "left";
    if (
      this.acceptWord("RIGHT", "JOIN") ||
      this.acceptWord("RIGHT", "OUTER", "JOIN")
    )
      return "right";
    if (
      this.acceptWord("FULL", "JOIN") ||
      this.acceptWord("FULL", "OUTER", "JOIN")
    )
      return "full";
    if (this.acceptWord("CROSS", "JOIN")) return "cross";
    return null;
  }

  private selectItem(): SelectItem {
    if (this.acceptSymbol("*")) return { kind: "star", table: null };
    if (
      this.peek().kind === "word" &&
      this.isSymbol(".", 1) &&
      this.isSymbol("*", 2)
    ) {
      const table = lowercase(this.ident());
      this.expect(".");
      this.expect("*");
      return { kind: "star", table };
    }
    const start = this.peek().start;
    const expr = this.expr();
    const text = this.sql.slice(start, this.previousEnd());
    let alias: string | null = null;
    if (this.acceptWord("AS") || this.isName()) alias = this.ident("an alias");
    let name = text;
    if (expr.type === "column")
      name = text.split(".").pop()!.replaceAll('"', "");
    if (alias) name = alias;
    return { kind: "expr", expr, name, alias };
  }

  private tableRef(): { table: string; alias: string } {
    const table = this.ident("a table name");
    this.acceptWord("AS"); // not valid in Oracle, but harmless to accept
    let alias = table;
    if (this.isName()) alias = this.ident();
    return { table, alias: lowercase(alias) };
  }
}
