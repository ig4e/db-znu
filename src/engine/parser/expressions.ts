import type { AggregateName, Expr } from "../ast.ts";
import { lowercase } from "../utils.ts";
import { parseSelect } from "./select.ts";
import { TokenReader } from "./token-reader.ts";

const AGGREGATES = new Set(["COUNT", "SUM", "AVG", "MIN", "MAX"]);
const NO_PAREN_FUNCTIONS = new Set([
  "SYSDATE",
  "SYSTIMESTAMP",
  "CURRENT_DATE",
  "CURRENT_TIMESTAMP",
]);

export class ExpressionParser extends TokenReader {
  readWhere(): Expr | null {
    if (!this.acceptWord("WHERE")) return null;
    return this.readExpression();
  }

  readExpressionList(): Expr[] {
    this.expect("(");
    const list = [this.readExpression()];
    while (this.acceptSymbol(",")) list.push(this.readExpression());
    this.expect(")");
    return list;
  }

  readExpression(): Expr {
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
        const query = parseSelect(this);
        this.expect(")");
        return { type: "in", operand: left, list: null, query, negated };
      }
      return {
        type: "in",
        operand: left,
        list: this.readExpressionList(),
        query: null,
        negated,
      };
    }
    if (negated) this.fail("Expected BETWEEN, LIKE or IN after NOT");
    return left;
  }

  additive(): Expr {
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
        const query = parseSelect(this);
        this.expect(")");
        return { type: "subquery", query };
      }
      const inner = this.readExpression();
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
    const query = parseSelect(this);
    this.expect(")");
    return { type: "exists", query };
  }

  private cast(): Expr {
    this.next();
    this.expect("(");
    const value = this.readExpression();
    this.expectWord("AS");
    const type = this.identifier("a data type").toUpperCase();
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
    const part = this.identifier("YEAR, MONTH or DAY").toUpperCase();
    this.expectWord("FROM");
    const value = this.readExpression();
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
    if (!countAll) arg = this.readExpression();
    this.expect(")");
    return { type: "aggregate", name, arg, distinct };
  }

  private functionCall(): Expr {
    const name = String(this.next().value).toUpperCase();
    this.expect("(");
    const args: Expr[] = [];
    if (!this.isSymbol(")")) {
      do args.push(this.readExpression());
      while (this.acceptSymbol(","));
    }
    this.expect(")");
    return { type: "call", name, args };
  }

  private columnOrSequence(): Expr {
    let name = this.identifier("a column name");
    if (this.acceptSymbol(".")) {
      if (this.acceptWord("NEXTVAL"))
        return { type: "sequence", sequence: name, op: "NEXTVAL" };
      if (this.acceptWord("CURRVAL"))
        return { type: "sequence", sequence: name, op: "CURRVAL" };
      name += "." + this.identifier("a column name");
    }
    return { type: "column", name: lowercase(name) };
  }

  private caseExpr(): Expr {
    this.expectWord("CASE");
    let subject: Expr | null = null;
    if (!this.isWord("WHEN")) subject = this.readExpression();
    const whens: { when: Expr; then: Expr }[] = [];
    while (this.acceptWord("WHEN")) {
      let when = this.readExpression();
      if (subject)
        when = { type: "binary", op: "=", left: subject, right: when };
      this.expectWord("THEN");
      whens.push({ when, then: this.readExpression() });
    }
    if (whens.length === 0) this.fail("CASE needs at least one WHEN");
    let otherwise: Expr | null = null;
    if (this.acceptWord("ELSE")) otherwise = this.readExpression();
    this.expectWord("END");
    return { type: "case", whens, otherwise };
  }
}
