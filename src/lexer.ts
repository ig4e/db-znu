/**
 * STEP 1 — LEXER (tokenizer)
 * Turns raw SQL text into a flat list of tokens:
 *
 *   SELECT Price * 2 FROM BOOK;
 *   -> [word SELECT] [word Price] [symbol *] [number 2] [word FROM] [word BOOK] [symbol ;]
 *
 * How: at the current position, try each rule below in order. The first rule that
 * matches wins, we record a token, move past the matched text, and repeat.
 */
import { SqlError } from './errors.ts';

export type TokenKind = 'number' | 'string' | 'word' | 'symbol' | 'eof';

export interface Token {
  kind: TokenKind;
  value: string | number; // 12.5 for a number, Ahmed for 'Ahmed', SELECT for a word
  start: number; // where the token starts and ends in the SQL text (for error messages)
  end: number;
  quoted: boolean; // true for "Full Name": a quoted identifier is never treated as a keyword
}

// Every pattern starts with ^ so it only matches at the current position.
const RULES: { kind: TokenKind | 'skip'; pattern: RegExp }[] = [
  { kind: 'skip', pattern: /^\s+/ }, // spaces and new lines
  { kind: 'skip', pattern: /^--[^\n]*/ }, // -- comment until the end of the line
  { kind: 'skip', pattern: /^\/\*[\s\S]*?\*\// }, // /* block comment */
  { kind: 'number', pattern: /^(\d+\.\d*|\.\d+|\d+)/ }, // 12   12.5   .5
  { kind: 'string', pattern: /^'([^']|'')*'/ }, // 'text'   'it''s'  ('' is a quote inside a string)
  { kind: 'word', pattern: /^([A-Za-z_][A-Za-z0-9_$#]*|"[^"]+")/ }, // SELECT  Price  "Full Name"
  { kind: 'symbol', pattern: /^(<=|>=|<>|!=|\|\||[(),;*+\-/=<>.])/ }, // two-character symbols first
];

export function tokenize(sql: string): Token[] {
  const tokens: Token[] = [];
  let pos = 0;
  while (pos < sql.length) {
    const rest = sql.slice(pos);
    const rule = RULES.find((r) => r.pattern.test(rest));
    if (!rule) throw new SqlError(`ORA-00911: invalid character '${sql[pos]}' at position ${pos}`);

    const text = rule.pattern.exec(rest)![0];
    const start = pos;
    pos += text.length;
    if (rule.kind === 'skip') continue;

    const token: Token = { kind: rule.kind, value: text, start, end: pos, quoted: false };
    if (rule.kind === 'number') token.value = Number(text);
    if (rule.kind === 'string') token.value = text.slice(1, -1).replaceAll("''", "'"); // drop the quotes
    if (rule.kind === 'word' && text.startsWith('"')) {
      token.value = text.slice(1, -1);
      token.quoted = true;
    }
    tokens.push(token);
  }
  // An end-of-input marker, so the parser can always look at "the next token" safely.
  tokens.push({ kind: 'eof', value: '', start: sql.length, end: sql.length, quoted: false });
  return tokens;
}
