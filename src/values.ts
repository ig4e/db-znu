/**
 * How values behave: comparison, NULL handling, data types and dates — following Oracle's rules.
 * Dates are stored as ISO text ('2025-03-14'), so comparing them as text gives the right order.
 */
import type { ColumnDef, Value } from './ast.ts';
import { SqlError } from './errors.ts';

/** Turns '12', 12, true into numbers; anything non-numeric into null. */
export function toNumber(v: Value): number | null {
  if (v === null) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(v);
  return v.trim() !== '' && Number.isFinite(n) ? n : null;
}

/** Like toNumber, but a non-numeric string is an error — Oracle's ORA-01722. */
export function mustNumber(v: Value): number {
  const n = toNumber(v);
  if (n === null) throw new SqlError(`ORA-01722: invalid number '${toText(v)}'`);
  return n;
}

export function toText(v: Value): string {
  if (v === null) return '';
  if (typeof v === 'number' && !Number.isInteger(v)) {
    // Computers store 0.1 + 0.2 as 0.30000000000000004; rounding to 10 decimals hides that noise
    return String(Math.round(v * 1e10) / 1e10);
  }
  return String(v);
}

/** Compare two non-null values: negative, 0 or positive. Text comparison is case-sensitive, as in Oracle. */
export function compare(a: Value, b: Value): number {
  if (typeof a === 'number' || typeof b === 'number') return mustNumber(a) - mustNumber(b);
  const x = toText(a), y = toText(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/** SQL's three-valued logic: a condition is true, false, or unknown (null). Numbers: 0 is false, anything else true. */
export function truth(v: Value): boolean | null {
  if (v === null) return null;
  if (typeof v === 'boolean') return v;
  return toNumber(v) !== 0;
}

// ───────────── dates ─────────────
const pad = (n: number, width = 2) => String(n).padStart(width, '0');

const MONTH_ABBR = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** Parse '2025-03-14', '2025-03-14 10:30:00' or Oracle's default format '14-MAR-2025' / '14-MAR-25'. */
export function parseDate(v: Value): Date | null {
  if (v === null) return null;
  const text = String(v).trim();
  // 2025-03-14, optionally followed by a time 10:30 or 10:30:00
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(text);
  if (iso) {
    const [, y, mo, d, h = '0', mi = '0', s = '0'] = iso;
    return makeDate(+y, +mo, +d, +h, +mi, +s);
  }
  // 14-MAR-2025 or 14-MAR-25
  const ora = /^(\d{1,2})-([A-Za-z]{3})-(\d{2}|\d{4})$/.exec(text);
  if (!ora) return null;
  const [, day, month, yearText] = ora;
  const year = yearText.length === 2 ? twoDigitYear(+yearText) : +yearText;
  return makeDate(year, MONTH_ABBR.indexOf(month.toUpperCase()) + 1, +day);
}

/** Oracle's RR rule for two-digit years: 00–49 -> 2000–2049, 50–99 -> 1950–1999. */
export function twoDigitYear(yy: number): number {
  return yy < 50 ? 2000 + yy : 1900 + yy;
}

/** Build a date, rejecting impossible ones like February 30. */
export function makeDate(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): Date | null {
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d ? date : null;
}

/** ISO text; the time part is only shown when it is not midnight. */
export function formatDate(d: Date): string {
  const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  if (d.getUTCHours() + d.getUTCMinutes() + d.getUTCSeconds() === 0) return day;
  return `${day} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/** "Now" in local time, expressed as a UTC Date so every date helper uses one convention. */
export function now(): Date {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()));
}

// ───────────── data types ─────────────
type Kind = 'number' | 'text' | 'date';

const TYPE_KINDS: Record<string, Kind> = {
  NUMBER: 'number', INTEGER: 'number', INT: 'number', SMALLINT: 'number', DECIMAL: 'number', NUMERIC: 'number', FLOAT: 'number',
  VARCHAR2: 'text', VARCHAR: 'text', NVARCHAR2: 'text', CHAR: 'text', NCHAR: 'text', CLOB: 'text',
  DATE: 'date', TIMESTAMP: 'date',
};
const INTEGER_TYPES = new Set(['INTEGER', 'INT', 'SMALLINT']);

export function typeKind(type: string): Kind {
  const kind = TYPE_KINDS[type];
  if (!kind) throw new SqlError(`ORA-00902: invalid datatype ${type}`);
  return kind;
}

/** Convert a value to a type (used by CAST and when storing into a column). Throws if impossible. */
export function convert(v: Value, type: string, size: number | null, scale: number | null, what: string): Value {
  if (v === null) return null;
  switch (typeKind(type)) {
    case 'number': {
      let n = mustNumber(v);
      // NUMBER(6,2) keeps 2 decimals; NUMBER(5) and INTEGER keep none. Oracle rounds, it does not reject.
      const decimals = scale ?? (size !== null || INTEGER_TYPES.has(type) ? 0 : null);
      if (decimals !== null) n = Math.round(n * 10 ** decimals) / 10 ** decimals;
      if (size !== null && Math.abs(n) >= 10 ** (size - (scale ?? 0)))
        throw new SqlError(`ORA-01438: value ${n} larger than specified precision allowed for ${what}`);
      return n;
    }
    case 'text': {
      const s = typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : toText(v);
      if (size !== null && s.length > size)
        throw new SqlError(`ORA-12899: value too large for column ${what} (actual: ${s.length}, maximum: ${size})`);
      return s;
    }
    case 'date': {
      const d = parseDate(v);
      if (!d) throw new SqlError(`ORA-01861: '${toText(v)}' is not a valid date for ${what} (use DATE 'YYYY-MM-DD' or TO_DATE)`);
      return formatDate(d);
    }
  }
}

export function convertForColumn(v: Value, col: ColumnDef, table: string): Value {
  return convert(v, col.type, col.size, col.scale, `${table}.${col.name}`);
}
