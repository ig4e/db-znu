import type { ColumnDef, Value } from "./ast.ts";
import { SqlError } from "./errors.ts";

export function toNumber(value: Value): number | null {
  if (value === null) return null;
  if (typeof value === "number") return value;
  if (value === true) return 1;
  if (value === false) return 0;
  const number = Number(value);
  if (!value.trim() || !Number.isFinite(number)) return null;
  return number;
}

export function mustNumber(value: Value): number {
  const number = toNumber(value);
  if (number === null)
    throw new SqlError(`ORA-01722: invalid number '${toText(value)}'`);
  return number;
}

export function toText(value: Value): string {
  if (value === null) return "";
  if (typeof value === "number" && !Number.isInteger(value)) {
    return String(Math.round(value * 1e10) / 1e10);
  }
  return String(value);
}

export function compare(left: Value, right: Value): number {
  if (typeof left === "number" || typeof right === "number")
    return mustNumber(left) - mustNumber(right);
  const leftText = toText(left),
    rightText = toText(right);
  if (leftText < rightText) return -1;
  if (leftText > rightText) return 1;
  return 0;
}

export function truth(value: Value): boolean | null {
  if (value === null) return null;
  if (typeof value === "boolean") return value;
  return toNumber(value) !== 0;
}

const pad = (number: number, width = 2) => String(number).padStart(width, "0");

const MONTH_ABBR = [
  "JAN",
  "FEB",
  "MAR",
  "APR",
  "MAY",
  "JUN",
  "JUL",
  "AUG",
  "SEP",
  "OCT",
  "NOV",
  "DEC",
];

export function parseDate(value: Value): Date | null {
  if (value === null) return null;
  const text = String(value).trim();
  const iso =
    /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(
      text,
    );
  if (iso) {
    const [, year, month, day, hour = "0", minute = "0", second = "0"] = iso;
    return makeDate(+year, +month, +day, +hour, +minute, +second);
  }
  const ora = /^(\d{1,2})-([A-Za-z]{3})-(\d{2}|\d{4})$/.exec(text);
  if (!ora) return null;
  const [, day, month, yearText] = ora;
  let year = Number(yearText);
  if (yearText.length === 2) year = twoDigitYear(year);
  return makeDate(year, MONTH_ABBR.indexOf(month.toUpperCase()) + 1, +day);
}

export function twoDigitYear(shortYear: number): number {
  if (shortYear < 50) return 2000 + shortYear;
  return 1900 + shortYear;
}

export function makeDate(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): Date | null {
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (date.getUTCFullYear() !== year) return null;
  if (date.getUTCMonth() !== month - 1) return null;
  if (date.getUTCDate() !== day) return null;
  return date;
}

export function formatDate(date: Date): string {
  const day = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  if (date.getUTCHours() + date.getUTCMinutes() + date.getUTCSeconds() === 0)
    return day;
  return `${day} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

export function now(): Date {
  const date = new Date();
  return new Date(
    Date.UTC(
      date.getFullYear(),
      date.getMonth(),
      date.getDate(),
      date.getHours(),
      date.getMinutes(),
      date.getSeconds(),
    ),
  );
}

type Kind = "number" | "text" | "date";

const TYPE_KINDS: Record<string, Kind> = {
  NUMBER: "number",
  INTEGER: "number",
  INT: "number",
  SMALLINT: "number",
  DECIMAL: "number",
  NUMERIC: "number",
  FLOAT: "number",
  VARCHAR2: "text",
  VARCHAR: "text",
  NVARCHAR2: "text",
  CHAR: "text",
  NCHAR: "text",
  CLOB: "text",
  DATE: "date",
  TIMESTAMP: "date",
};
const INTEGER_TYPES = new Set(["INTEGER", "INT", "SMALLINT"]);

export function typeKind(type: string): Kind {
  const kind = TYPE_KINDS[type];
  if (!kind) throw new SqlError(`ORA-00902: invalid datatype ${type}`);
  return kind;
}

export function convert(
  value: Value,
  type: string,
  size: number | null,
  scale: number | null,
  what: string,
): Value {
  if (value === null) return null;
  switch (typeKind(type)) {
    case "number": {
      let number = mustNumber(value);
      let decimals = scale;
      if (decimals === null && (size !== null || INTEGER_TYPES.has(type)))
        decimals = 0;
      if (decimals !== null)
        number = Math.round(number * 10 ** decimals) / 10 ** decimals;
      if (size !== null && Math.abs(number) >= 10 ** (size - (scale || 0)))
        throw new SqlError(
          `ORA-01438: value ${number} larger than specified precision allowed for ${what}`,
        );
      return number;
    }
    case "text": {
      let text = toText(value);
      if (typeof value === "boolean") text = text.toUpperCase();
      if (size !== null && text.length > size)
        throw new SqlError(
          `ORA-12899: value too large for column ${what} (actual: ${text.length}, maximum: ${size})`,
        );
      return text;
    }
    case "date": {
      const date = parseDate(value);
      if (!date)
        throw new SqlError(
          `ORA-01861: '${toText(value)}' is not a valid date for ${what} (use DATE 'YYYY-MM-DD' or TO_DATE)`,
        );
      return formatDate(date);
    }
  }
}

export function convertForColumn(
  value: Value,
  col: ColumnDef,
  table: string,
): Value {
  return convert(value, col.type, col.size, col.scale, `${table}.${col.name}`);
}
