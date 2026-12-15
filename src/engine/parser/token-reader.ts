import { SqlError } from "../errors.ts";
import { tokenize, type Token } from "./lexer.ts";

const RESERVED_WORDS = new Set(
  (
    "SELECT FROM WHERE GROUP BY HAVING ORDER FETCH JOIN INNER LEFT RIGHT FULL OUTER CROSS ON AND OR NOT AS IN IS " +
    "NULL LIKE BETWEEN UNION INTERSECT MINUS ASC DESC NULLS CASE WHEN THEN ELSE END DISTINCT EXISTS VALUES SET INTO " +
    "INSERT UPDATE DELETE CREATE DROP TABLE PRIMARY FOREIGN KEY REFERENCES UNIQUE CHECK DEFAULT CONSTRAINT"
  ).split(" "),
);

export function sqlName(name: string): string {
  const simpleName = /^[A-Za-z_][A-Za-z0-9_$#]*$/.test(name);
  if (simpleName && !RESERVED_WORDS.has(name.toUpperCase())) return name;
  return `"${name}"`;
}

export class TokenReader {
  readonly sql: string;
  private readonly tokens: Token[];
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

  protected next(): Token {
    const token = this.peek();
    this.cursor += 1;
    return token;
  }

  isSymbol(symbol: string, offset = 0): boolean {
    const token = this.peek(offset);
    return token.kind === "symbol" && token.value === symbol;
  }

  isWord(word: string, offset = 0): boolean {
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

  acceptWord(...words: string[]): boolean {
    for (const [offset, word] of words.entries()) {
      if (!this.isWord(word, offset)) return false;
    }

    this.cursor += words.length;
    return true;
  }

  expect(symbol: string): void {
    if (this.acceptSymbol(symbol)) return;
    if (symbol === ")") this.fail("ORA-00907: missing right parenthesis");
    this.fail(`Expected '${symbol}'`);
  }

  expectWord(...words: string[]): void {
    if (!this.acceptWord(...words)) this.fail(`Expected ${words.join(" ")}`);
  }

  fail(message: string): never {
    const token = this.peek();
    let near = "end of input";
    if (token.kind !== "eof")
      near = `'${this.sql.slice(token.start, token.end)}'`;
    throw new SqlError(`${message} near ${near}`);
  }

  isName(): boolean {
    const token = this.peek();
    return (
      token.kind === "word" &&
      (token.quoted || !RESERVED_WORDS.has(String(token.value).toUpperCase()))
    );
  }

  identifier(what = "a name"): string {
    if (!this.isName()) this.fail(`ORA-00904: expected ${what}`);
    return String(this.next().value);
  }

  number(): number {
    const negative = this.acceptSymbol("-") !== null;
    if (this.peek().kind !== "number") this.fail("Expected a number");
    const magnitude = this.next().value as number;
    if (negative) return -magnitude;
    return magnitude;
  }

  readColumnNames(): string[] {
    this.expect("(");
    const names = [this.identifier("a column name")];
    while (this.acceptSymbol(",")) names.push(this.identifier("a column name"));
    this.expect(")");
    return names;
  }
}
