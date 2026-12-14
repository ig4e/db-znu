import type { AggregateName, Expr, SelectStmt } from "./ast.ts";
import { SqlError } from "./errors.ts";
import { tokenize, type Token } from "./lexer.ts";
import { lowercase } from "./utils.ts";

const RESERVED = new Set(
  (
    "SELECT FROM WHERE GROUP BY HAVING ORDER FETCH JOIN INNER LEFT RIGHT FULL OUTER CROSS ON AND OR NOT AS IN IS " +
    "NULL LIKE BETWEEN UNION INTERSECT MINUS ASC DESC NULLS CASE WHEN THEN ELSE END DISTINCT EXISTS VALUES SET INTO " +
    "INSERT UPDATE DELETE CREATE DROP TABLE PRIMARY FOREIGN KEY REFERENCES UNIQUE CHECK DEFAULT CONSTRAINT"
  ).split(" "),
);

export function sqlName(name: string): string {
  const simpleName = /^[A-Za-z_][A-Za-z0-9_$#]*$/.test(name);
  if (simpleName && !RESERVED.has(name.toUpperCase())) return name;
  return `"${name}"`;
}

const AGGREGATES = new Set(["COUNT", "SUM", "AVG", "MIN", "MAX"]);
const NO_PAREN_FUNCTIONS = new Set([
  "SYSDATE",
  "SYSTIMESTAMP",
  "CURRENT_DATE",
  "CURRENT_TIMESTAMP",
]);

export abstract class ExpressionParser {
  abstract select(): SelectStmt;
  protected sql: string;
  private tokens: Token[];
  private cursor = 0;

  constructor(sql: string, tokens = tokenize(sql)) {
    this.sql = sql;
    this.tokens = tokens;
  }

  peek(offset = 0): Token {
    return this.tokens[Math.min(this.cursor + offset, this.tokens.length - 1)];
  }
  atEnd(): boolean {
    return this.peek().kind === "eof";
  }
  previousEnd(): number {
    if (this.cursor === 0) return 0;
    return this.tokens[this.cursor - 1].end;
  }
  private next(): Token {
    const token = this.peek();
    this.cursor += 1;
    return token;
  }
  isSymbol(symbol: string, offset = 0): boolean {
    const token = this.peek(offset);
    return token.kind === "symbol" && token.value === symbol;
  }
  protected isWord(word: string, offset = 0): boolean {
    const token = this.peek(offset);
    return (
      token.kind === "word" &&
      !token.quoted &&
      String(token.value).toUpperCase() === word
    );
  }
  acceptSymbol(...symbols: string[]): string | null {
    const token = this.peek();
    if (token.kind !== "symbol") return null;
    const symbol = String(token.value);
    if (!symbols.includes(symbol)) return null;
    this.next();
    return symbol;
  }
  protected acceptWord(...words: string[]): boolean {
    for (const [offset, word] of words.entries()) {
      if (!this.isWord(word, offset)) return false;
    }
    this.cursor += words.length;
    return true;
  }
  protected expect(symbol: string): void {
    if (this.acceptSymbol(symbol)) return;
    if (symbol === ")") this.fail("ORA-00907: missing right parenthesis");
    this.fail(`Expected '${symbol}'`);
  }
  protected expectWord(...words: string[]): void {
    if (!this.acceptWord(...words)) this.fail(`Expected ${words.join(" ")}`);
  }
  fail(message: string): never {
    const token = this.peek();
    let near = "end of input";
    if (token.kind !== "eof")
      near = `'${this.sql.slice(token.start, token.end)}'`;
    throw new SqlError(`${message} near ${near}`);
  }
  protected isName(): boolean {
    const token = this.peek();
    return (
      token.kind === "word" &&
      (token.quoted || !RESERVED.has(String(token.value).toUpperCase()))
    );
  }
  protected ident(what = "a name"): string {
    if (!this.isName()) this.fail(`ORA-00904: expected ${what}`);
    return String(this.next().value);
  }
  protected number(): number {
    const negative = this.acceptSymbol("-") !== null;
    if (this.peek().kind !== "number") this.fail("Expected a number");
    const magnitude = this.next().value as number;
    if (negative) return -magnitude;
    return magnitude;
  }
  protected exprList(): Expr[] {
    this.expect("(");
    const list = [this.expr()];
    while (this.acceptSymbol(",")) list.push(this.expr());
    this.expect(")");
    return list;
  }

  expr(): Expr {
    return this.or();
  }

  private or(): Expr {
    let left = this.and();
    while (this.acceptWord("OR")) {
      const right = this.and();
      left = { type: "binary", op: "OR", left, right };
    }
    return left;
  }

  private and(): Expr {
    let left = this.not();
    while (this.acceptWord("AND")) {
      const right = this.not();
      left = { type: "binary", op: "AND", left, right };
    }
    return left;
  }

  private not(): Expr {
    if (this.acceptWord("NOT"))
      return { type: "unary", op: "NOT", operand: this.not() };
    return this.comparison();
  }

  private comparison(): Expr {
    const left = this.additive();

    const op = this.acceptSymbol("=", "<>", "!=", "<", ">", "<=", ">=");
    if (op) {
      const right = this.additive();
      let operator = op;
      if (op === "!=") operator = "<>";
      return { type: "binary", op: operator, left, right };
    }

    if (this.acceptWord("IS")) {
      const negated = this.acceptWord("NOT");
      this.expectWord("NULL");
      return { type: "isNull", operand: left, negated };
    }

    const negated = this.acceptWord("NOT");
    if (this.acceptWord("BETWEEN")) {
      const low = this.additive();
      this.expectWord("AND");
      return {
        type: "between",
        operand: left,
        low,
        high: this.additive(),
        negated,
      };
    }
    if (this.acceptWord("LIKE"))
      return { type: "like", operand: left, pattern: this.additive(), negated };
    if (this.acceptWord("IN")) {
      if (this.isSymbol("(") && this.isWord("SELECT", 1)) {
        this.expect("(");
        const query = this.select();
        this.expect(")");
        return { type: "in", operand: left, list: null, query, negated };
      }
      return {
        type: "in",
        operand: left,
        list: this.exprList(),
        query: null,
        negated,
      };
    }
    if (negated) this.fail("Expected BETWEEN, LIKE or IN after NOT");
    return left;
  }

  protected additive(): Expr {
    let left = this.multiplicative();
    while (true) {
      const op = this.acceptSymbol("+", "-", "||");
      if (!op) return left;
      left = { type: "binary", op, left, right: this.multiplicative() };
    }
  }

  private multiplicative(): Expr {
    let left = this.unary();
    while (true) {
      const op = this.acceptSymbol("*", "/");
      if (!op) return left;
      left = { type: "binary", op, left, right: this.unary() };
    }
  }

  private unary(): Expr {
    if (this.acceptSymbol("-"))
      return { type: "unary", op: "-", operand: this.unary() };
    if (this.acceptSymbol("+")) return this.unary();
    return this.primary();
  }

  private primary(): Expr {
    const token = this.peek();
    if (token.kind === "number" || token.kind === "string") {
      this.next();
      return { type: "literal", value: token.value };
    }
    if (this.acceptSymbol("(")) {
      if (this.isWord("SELECT")) {
        const query = this.select();
        this.expect(")");
        return { type: "subquery", query };
      }
      const inner = this.expr();
      this.expect(")");
      return inner;
    }
    if (token.kind !== "word") this.fail("ORA-00936: missing expression");
    if (token.quoted) return this.columnOrSequence();

    const word = String(token.value).toUpperCase();
    const callFollows = this.isSymbol("(", 1);
    if (word === "NULL") {
      this.next();
      return { type: "literal", value: null };
    }
    if (word === "TRUE") {
      this.next();
      return { type: "literal", value: true };
    }
    if (word === "FALSE") {
      this.next();
      return { type: "literal", value: false };
    }
    if (
      (word === "DATE" || word === "TIMESTAMP") &&
      this.peek(1).kind === "string"
    )
      return this.dateLiteral();
    if (NO_PAREN_FUNCTIONS.has(word) && !callFollows) {
      this.next();
      return { type: "call", name: word, args: [] };
    }
    if (word === "CASE") return this.caseExpr();
    if (word === "EXISTS") return this.exists();
    if (word === "CAST" && callFollows) return this.cast();
    if (word === "EXTRACT" && callFollows) return this.extract();
    if (AGGREGATES.has(word) && callFollows) return this.aggregate();
    if (callFollows) return this.functionCall();
    return this.columnOrSequence();
  }

  private dateLiteral(): Expr {
    this.next();
    return {
      type: "call",
      name: "TO_DATE",
      args: [{ type: "literal", value: this.next().value }],
    };
  }

  private exists(): Expr {
    this.next();
    this.expect("(");
    const query = this.select();
    this.expect(")");
    return { type: "exists", query };
  }

  private cast(): Expr {
    this.next();
    this.expect("(");
    const value = this.expr();
    this.expectWord("AS");
    const type = this.ident("a data type").toUpperCase();
    if (this.acceptSymbol("(")) {
      this.number();
      if (this.acceptSymbol(",")) this.number();
      this.expect(")");
    }
    this.expect(")");
    return {
      type: "call",
      name: "CAST",
      args: [value, { type: "literal", value: type }],
    };
  }

  private extract(): Expr {
    this.next();
    this.expect("(");
    const part = this.ident("YEAR, MONTH or DAY").toUpperCase();
    this.expectWord("FROM");
    const value = this.expr();
    this.expect(")");
    return {
      type: "call",
      name: "EXTRACT",
      args: [{ type: "literal", value: part }, value],
    };
  }

  private aggregate(): Expr {
    const name = String(this.next().value).toUpperCase() as AggregateName;
    this.expect("(");
    const distinct = this.acceptWord("DISTINCT");
    if (!distinct) this.acceptWord("ALL");
    let arg: Expr | null = null;
    const countAll = name === "COUNT" && this.acceptSymbol("*");
    if (!countAll) arg = this.expr();
    this.expect(")");
    return { type: "aggregate", name, arg, distinct };
  }

  private functionCall(): Expr {
    const name = String(this.next().value).toUpperCase();
    this.expect("(");
    const args: Expr[] = [];
    if (!this.isSymbol(")")) {
      do args.push(this.expr());
      while (this.acceptSymbol(","));
    }
    this.expect(")");
    return { type: "call", name, args };
  }

  private columnOrSequence(): Expr {
    let name = this.ident("a column name");
    if (this.acceptSymbol(".")) {
      if (this.acceptWord("NEXTVAL"))
        return { type: "sequence", sequence: name, op: "NEXTVAL" };
      if (this.acceptWord("CURRVAL"))
        return { type: "sequence", sequence: name, op: "CURRVAL" };
      name += "." + this.ident("a column name");
    }
    return { type: "column", name: lowercase(name) };
  }

  private caseExpr(): Expr {
    this.expectWord("CASE");
    let subject: Expr | null = null;
    if (!this.isWord("WHEN")) subject = this.expr();
    const whens: { when: Expr; then: Expr }[] = [];
    while (this.acceptWord("WHEN")) {
      let when = this.expr();
      if (subject)
        when = { type: "binary", op: "=", left: subject, right: when };
      this.expectWord("THEN");
      whens.push({ when, then: this.expr() });
    }
    if (whens.length === 0) this.fail("CASE needs at least one WHEN");
    let otherwise: Expr | null = null;
    if (this.acceptWord("ELSE")) otherwise = this.expr();
    this.expectWord("END");
    return { type: "case", whens, otherwise };
  }
}
