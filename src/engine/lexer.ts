import { SqlError } from "./errors.ts";

type TokenKind = "number" | "string" | "word" | "symbol" | "eof";

export interface Token {
  kind: TokenKind;
  value: string | number;
  start: number;
  end: number;
  quoted: boolean; // true for "Full Name": a quoted identifier is never treated as a keyword
}

// Every pattern starts with ^ so it only matches at the current position.
const RULES: { kind: TokenKind | "skip"; pattern: RegExp }[] = [
  { kind: "skip", pattern: /^\s+/ },
  { kind: "skip", pattern: /^--[^\n]*/ },
  { kind: "skip", pattern: /^\/\*[\s\S]*?\*\// },
  { kind: "number", pattern: /^(\d+\.\d*|\.\d+|\d+)/ },
  { kind: "string", pattern: /^'([^']|'')*'/ },
  { kind: "word", pattern: /^([A-Za-z_][A-Za-z0-9_$#]*|"[^"]+")/ },
  { kind: "symbol", pattern: /^(<=|>=|<>|!=|\|\||[(),;*+\-/=<>.])/ }, // two-character symbols first
];

function tokenFromMatch(kind: TokenKind, text: string, start: number): Token {
  const quoted = kind === "word" && text.startsWith('"');
  let value: Token["value"] = text;
  if (kind === "number") value = Number(text);
  if (kind === "string") value = text.slice(1, -1).replaceAll("''", "'");
  if (quoted) value = text.slice(1, -1);
  return { kind, value, start, end: start + text.length, quoted };
}

export function tokenize(sql: string): Token[] {
  const tokens: Token[] = [];
  let cursor = 0;
  while (cursor < sql.length) {
    const remaining = sql.slice(cursor);
    const start = cursor;
    for (const rule of RULES) {
      const match = rule.pattern.exec(remaining);
      if (!match) continue;

      const text = match[0];
      cursor += text.length;
      if (rule.kind !== "skip")
        tokens.push(tokenFromMatch(rule.kind, text, start));
      break;
    }
    if (cursor === start) {
      throw new SqlError(
        `ORA-00911: invalid character '${sql[cursor]}' at position ${cursor}`,
      );
    }
  }
  tokens.push({
    kind: "eof",
    value: "",
    start: sql.length,
    end: sql.length,
    quoted: false,
  });
  return tokens;
}
