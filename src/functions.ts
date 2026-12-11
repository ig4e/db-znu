/**
 * Oracle built-in single-row functions. Adding a new one is a single line in FUNCTIONS.
 * Unless listed in NULL_SAFE, a NULL argument gives a NULL result (as in Oracle).
 */
import type { Value } from './ast.ts';
import { SqlError } from './errors.ts';
import { compare, convert, formatDate, makeDate, mustNumber, now, parseDate, toText, twoDigitYear } from './values.ts';

/** Every function takes the already-computed argument values and returns one value. */
type Fn = (args: Value[]) => Value;

const num = mustNumber; // short name, used a lot below
const date = (v: Value): Date => {
  const d = parseDate(v);
  if (!d) throw new SqlError(`ORA-01858: '${toText(v)}' is not a valid date`);
  return d;
};
const daysInMonth = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
const isLastDay = (d: Date) => d.getUTCDate() === daysInMonth(d);

/** MONTHS_BETWEEN, exactly as Oracle defines it: whole months, plus (day difference / 31) for the rest. */
function monthsBetween(a: Date, b: Date): number {
  const months = (a.getUTCFullYear() - b.getUTCFullYear()) * 12 + (a.getUTCMonth() - b.getUTCMonth());
  if (a.getUTCDate() === b.getUTCDate() || (isLastDay(a) && isLastDay(b))) return months;
  const secondsA = a.getUTCHours() * 3600 + a.getUTCMinutes() * 60 + a.getUTCSeconds();
  const secondsB = b.getUTCHours() * 3600 + b.getUTCMinutes() * 60 + b.getUTCSeconds();
  return months + (a.getUTCDate() - b.getUTCDate() + (secondsA - secondsB) / 86400) / 31;
}

function addMonths(d: Date, n: number): Date {
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()));
  // Oracle: the last day of a month maps to the last day of the target month
  target.setUTCDate(isLastDay(d) ? daysInMonth(target) : Math.min(d.getUTCDate(), daysInMonth(target)));
  return target;
}

// ── TO_CHAR / TO_DATE format models: YYYY MM DD MON MONTH DY DAY HH24 MI SS ──
const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
const DAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
const FORMAT_TOKEN = /YYYY|RRRR|YY|RR|MONTH|MON|MM|DDD|DD|DAY|DY|HH24|HH|MI|SS|"[^"]*"/gi;
/** Write the word in the same case as the format: 'MON' -> JAN, 'Mon' -> Jan, 'mon' -> jan */
function matchCase(word: string, model: string): string {
  if (model === model.toUpperCase()) return word.toUpperCase();
  if (model === model.toLowerCase()) return word.toLowerCase();
  return word[0].toUpperCase() + word.slice(1).toLowerCase();
}

function toChar(d: Date, fmt: string): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return fmt.replace(FORMAT_TOKEN, (t) => {
    switch (t.toUpperCase()) {
      case 'YYYY': case 'RRRR': return String(d.getUTCFullYear());
      case 'YY': case 'RR': return p(d.getUTCFullYear() % 100);
      case 'MM': return p(d.getUTCMonth() + 1);
      case 'MON': return matchCase(MONTHS[d.getUTCMonth()].slice(0, 3), t);
      case 'MONTH': return matchCase(MONTHS[d.getUTCMonth()], t);
      case 'DD': return p(d.getUTCDate());
      case 'DY': return matchCase(DAYS[d.getUTCDay()].slice(0, 3), t);
      case 'DAY': return matchCase(DAYS[d.getUTCDay()], t);
      case 'HH24': return p(d.getUTCHours());
      case 'HH': return p(d.getUTCHours() % 12 || 12);
      case 'MI': return p(d.getUTCMinutes());
      case 'SS': return p(d.getUTCSeconds());
      default: return t.slice(1, -1); // "quoted text"
    }
  });
}

function toDate(text: string, fmt: string): Date {
  const parts: Record<string, number> = { YYYY: 1, MM: 1, DD: 1, HH24: 0, MI: 0, SS: 0 };
  const order: string[] = [];
  const regex = fmt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(FORMAT_TOKEN, (t) => {
    const u = t.toUpperCase();
    order.push(u);
    return u === 'MON' || u === 'MONTH' ? '([A-Za-z]+)' : '(\\d+)';
  });
  const m = new RegExp(`^\\s*${regex}\\s*$`).exec(text);
  if (!m) throw new SqlError(`ORA-01861: literal '${text}' does not match format string '${fmt}'`);
  order.forEach((u, i) => {
    const v = m[i + 1];
    if (u === 'MON' || u === 'MONTH') parts.MM = MONTHS.findIndex((x) => x.startsWith(v.toUpperCase().slice(0, 3))) + 1;
    else if (u === 'YY' || u === 'RR') parts.YYYY = twoDigitYear(+v);
    else parts[u === 'RRRR' ? 'YYYY' : u === 'HH' ? 'HH24' : u] = +v;
  });
  const d = makeDate(parts.YYYY, parts.MM, parts.DD, parts.HH24, parts.MI, parts.SS);
  if (!d) throw new SqlError(`ORA-01839: '${text}' is not a valid date`);
  return d;
}

/** TO_CHAR(number, '9,999.99') — supports 9, 0, the decimal point, group commas and a leading $. */
function numberToChar(n: number, fmt: string): string {
  const decimals = fmt.includes('.') ? fmt.split('.')[1].replace(/[^90]/g, '').length : 0;
  let s = Math.abs(n).toFixed(decimals);
  if (fmt.includes(',')) s = s.replace(/^\d+/, (int) => int.replace(/\B(?=(\d{3})+$)/g, ','));
  return (n < 0 ? '-' : '') + (fmt.includes('$') ? '$' : '') + s;
}

const FUNCTIONS: Record<string, Fn> = {
  // ── character functions ──
  UPPER: ([s]) => toText(s).toUpperCase(),
  LOWER: ([s]) => toText(s).toLowerCase(),
  INITCAP: ([s]) => toText(s).toLowerCase().replace(/(^|[^a-z0-9])([a-z])/g, (_, a, b) => a + b.toUpperCase()),
  LENGTH: ([s]) => toText(s).length,
  // SUBSTR(s, start [, length]); a negative start counts from the end: SUBSTR('Ahmed', -3) = 'med'
  SUBSTR: ([s, start, len]) => {
    const text = toText(s);
    const position = num(start);
    let from = 0; // SQL counts from 1, JavaScript from 0
    if (position > 0) from = position - 1;
    if (position < 0) from = Math.max(0, text.length + position);
    const to = len === undefined ? text.length : from + Math.max(0, num(len));
    return text.slice(from, to) || null; // Oracle: an empty string is NULL
  },
  INSTR: ([s, sub]) => toText(s).indexOf(toText(sub)) + 1,
  CONCAT: ([a, b]) => toText(a) + toText(b),
  LPAD: ([s, n, c = ' ']) => toText(s).padStart(num(n), toText(c)).slice(0, num(n)),
  RPAD: ([s, n, c = ' ']) => toText(s).padEnd(num(n), toText(c)).slice(0, num(n)),
  TRIM: ([s]) => toText(s).trim(),
  LTRIM: ([s]) => toText(s).trimStart(),
  RTRIM: ([s]) => toText(s).trimEnd(),
  REPLACE: ([s, a, b]) => toText(s).replaceAll(toText(a), b === undefined ? '' : toText(b)),
  REVERSE: ([s]) => [...toText(s)].reverse().join(''),

  // ── number functions ──
  ABS: ([x]) => Math.abs(num(x)),
  ROUND: ([x, d]) => { const f = 10 ** (d === undefined ? 0 : num(d)); return Math.round(num(x) * f) / f; },
  TRUNC: ([x, d]) => {
    const asDate = typeof x === 'string' ? parseDate(x) : null;
    if (asDate) return formatDate(new Date(Date.UTC(asDate.getUTCFullYear(), asDate.getUTCMonth(), asDate.getUTCDate()))); // TRUNC(SYSDATE)
    const f = 10 ** (d === undefined ? 0 : num(d));
    return Math.trunc(num(x) * f) / f;
  },
  CEIL: ([x]) => Math.ceil(num(x)),
  FLOOR: ([x]) => Math.floor(num(x)),
  MOD: ([x, y]) => (num(y) === 0 ? num(x) : num(x) % num(y)),
  POWER: ([x, y]) => num(x) ** num(y),
  SQRT: ([x]) => Math.sqrt(num(x)),
  SIGN: ([x]) => Math.sign(num(x)),
  GREATEST: (args) => args.reduce((m, v) => (compare(v, m) > 0 ? v : m)),
  LEAST: (args) => args.reduce((m, v) => (compare(v, m) < 0 ? v : m)),

  // ── date functions ──
  SYSDATE: () => formatDate(now()),
  SYSTIMESTAMP: () => formatDate(now()),
  CURRENT_DATE: () => formatDate(now()),
  CURRENT_TIMESTAMP: () => formatDate(now()),
  MONTHS_BETWEEN: ([a, b]) => monthsBetween(date(a), date(b)),
  ADD_MONTHS: ([d, n]) => formatDate(addMonths(date(d), num(n))),
  LAST_DAY: ([d]) => { const x = date(d); return formatDate(new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), daysInMonth(x)))); },
  EXTRACT: ([part, d]) => {
    const x = date(d);
    const value = { YEAR: x.getUTCFullYear(), MONTH: x.getUTCMonth() + 1, DAY: x.getUTCDate(), HOUR: x.getUTCHours(), MINUTE: x.getUTCMinutes() }[toText(part)];
    if (value === undefined) throw new SqlError(`EXTRACT does not support ${toText(part)}`);
    return value;
  },

  // ── conversion functions ──
  TO_CHAR: ([v, fmt]) => {
    if (fmt === undefined) return toText(v);
    if (typeof v === 'number') return numberToChar(v, toText(fmt));
    return toChar(date(v), toText(fmt));
  },
  TO_DATE: ([s, fmt]) => formatDate(fmt === undefined ? date(s) : toDate(toText(s), toText(fmt))),
  TO_NUMBER: ([s]) => num(toText(s).replace(/[$,]/g, '')),
  CAST: ([v, type]) => convert(v, String(type), null, null, 'CAST'),

  // ── NULL handling (these do NOT return NULL automatically) ──
  NVL: ([a, b]) => a ?? b,
  NVL2: ([a, b, c]) => (a !== null ? b : c),
  COALESCE: (args) => args.find((a) => a !== null) ?? null,
  NULLIF: ([a, b]) => (a !== null && b !== null && toText(a) === toText(b) ? null : a),
  // DECODE(expr, search1, result1, search2, result2, ..., default) — NULL matches NULL here
  DECODE: ([v, ...pairs]) => {
    const same = (a: Value, b: Value) => a === b || (a !== null && b !== null && toText(a) === toText(b));
    for (let i = 0; i + 1 < pairs.length; i += 2) if (same(v, pairs[i])) return pairs[i + 1];
    const hasDefault = pairs.length % 2 === 1; // an odd count means the last one is the default
    return hasDefault ? pairs[pairs.length - 1] : null;
  },
};

const NULL_SAFE = new Set(['NVL', 'NVL2', 'COALESCE', 'NULLIF', 'DECODE', 'CONCAT', 'SYSDATE', 'SYSTIMESTAMP', 'CURRENT_DATE', 'CURRENT_TIMESTAMP']);

export function callFunction(name: string, args: Value[]): Value {
  const fn = FUNCTIONS[name];
  if (!fn) throw new SqlError(`ORA-00904: "${name}": invalid identifier (unknown function)`);
  if (!NULL_SAFE.has(name) && args.some((a) => a === null)) return null;
  return fn(args);
}
