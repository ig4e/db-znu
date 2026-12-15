import type { Value } from "../ast.ts";
import { SqlError } from "../errors.ts";
import {
  compare,
  convert,
  formatDate,
  mustNumber,
  now,
  parseDate,
  toText,
} from "../values.ts";
import {
  addMonths,
  requireDate,
  daysInMonth,
  monthsBetween,
  formatDateWithMask,
  parseDateWithMask,
} from "./dates.ts";

type ScalarFunction = (args: Value[]) => Value;

function formatNumberWithMask(number: number, format: string): string {
  let decimals = 0;
  if (format.includes("."))
    decimals = format.split(".")[1].replace(/[^90]/g, "").length;
  let formatted = Math.abs(number).toFixed(decimals);
  if (format.includes(","))
    formatted = formatted.replace(/^\d+/, (int) =>
      int.replace(/\B(?=(\d{3})+$)/g, ","),
    );
  if (format.includes("$")) formatted = "$" + formatted;
  if (number < 0) formatted = "-" + formatted;
  return formatted;
}

const FUNCTIONS: Record<string, ScalarFunction> = {
  UPPER: ([textValue]) => toText(textValue).toUpperCase(),
  LOWER: ([textValue]) => toText(textValue).toLowerCase(),
  INITCAP: ([textValue]) =>
    toText(textValue)
      .toLowerCase()
      .replace(
        /(^|[^a-z0-9])([a-z])/g,
        (_match, separator, letter) => separator + letter.toUpperCase(),
      ),
  LENGTH: ([textValue]) => toText(textValue).length,
  SUBSTR: ([textValue, start, len]) => {
    const text = toText(textValue);
    const position = mustNumber(start);
    let from = 0;
    if (position > 0) from = position - 1;
    if (position < 0) from = Math.max(0, text.length + position);
    let to = text.length;
    if (len !== undefined) to = from + Math.max(0, mustNumber(len));
    return text.slice(from, to) || null;
  },
  INSTR: ([textValue, sub]) => toText(textValue).indexOf(toText(sub)) + 1,
  CONCAT: ([left, right]) => toText(left) + toText(right),
  LPAD: ([textValue, width, fill = " "]) =>
    toText(textValue)
      .padStart(mustNumber(width), toText(fill))
      .slice(0, mustNumber(width)),
  RPAD: ([textValue, width, fill = " "]) =>
    toText(textValue)
      .padEnd(mustNumber(width), toText(fill))
      .slice(0, mustNumber(width)),
  TRIM: ([textValue]) => toText(textValue).trim(),
  LTRIM: ([textValue]) => toText(textValue).trimStart(),
  RTRIM: ([textValue]) => toText(textValue).trimEnd(),
  REPLACE: ([textValue, search, replacement = ""]) =>
    toText(textValue).replaceAll(toText(search), toText(replacement)),
  REVERSE: ([textValue]) => [...toText(textValue)].reverse().join(""),

  ABS: ([input]) => Math.abs(mustNumber(input)),
  ROUND: ([input, digits = 0]) => {
    const factor = 10 ** mustNumber(digits);
    return Math.round(mustNumber(input) * factor) / factor;
  },
  TRUNC: ([input, digits = 0]) => {
    let asDate = null;
    if (typeof input === "string") asDate = parseDate(input);
    if (asDate)
      return formatDate(
        new Date(
          Date.UTC(
            asDate.getUTCFullYear(),
            asDate.getUTCMonth(),
            asDate.getUTCDate(),
          ),
        ),
      );
    const factor = 10 ** mustNumber(digits);
    return Math.trunc(mustNumber(input) * factor) / factor;
  },
  CEIL: ([input]) => Math.ceil(mustNumber(input)),
  FLOOR: ([input]) => Math.floor(mustNumber(input)),
  MOD: ([input, divisor]) => {
    const denominator = mustNumber(divisor);
    if (denominator === 0) return mustNumber(input);
    return mustNumber(input) % denominator;
  },
  POWER: ([base, exponent]) => mustNumber(base) ** mustNumber(exponent),
  SQRT: ([input]) => Math.sqrt(mustNumber(input)),
  SIGN: ([input]) => Math.sign(mustNumber(input)),
  GREATEST: (args) =>
    args.reduce((largest, value) => {
      if (compare(value, largest) > 0) return value;
      return largest;
    }),
  LEAST: (args) =>
    args.reduce((smallest, value) => {
      if (compare(value, smallest) < 0) return value;
      return smallest;
    }),

  SYSDATE: () => formatDate(now()),
  SYSTIMESTAMP: () => formatDate(now()),
  CURRENT_DATE: () => formatDate(now()),
  CURRENT_TIMESTAMP: () => formatDate(now()),
  MONTHS_BETWEEN: ([left, right]) =>
    monthsBetween(requireDate(left), requireDate(right)),
  ADD_MONTHS: ([inputDate, months]) =>
    formatDate(addMonths(requireDate(inputDate), mustNumber(months))),
  LAST_DAY: ([inputDate]) => {
    const parsedDate = requireDate(inputDate);
    return formatDate(
      new Date(
        Date.UTC(
          parsedDate.getUTCFullYear(),
          parsedDate.getUTCMonth(),
          daysInMonth(parsedDate),
        ),
      ),
    );
  },
  EXTRACT: ([part, inputDate]) => {
    const parsedDate = requireDate(inputDate);
    const value = {
      YEAR: parsedDate.getUTCFullYear(),
      MONTH: parsedDate.getUTCMonth() + 1,
      DAY: parsedDate.getUTCDate(),
      HOUR: parsedDate.getUTCHours(),
      MINUTE: parsedDate.getUTCMinutes(),
    }[toText(part)];
    if (value === undefined)
      throw new SqlError(`EXTRACT does not support ${toText(part)}`);
    return value;
  },

  TO_CHAR: ([value, format]) => {
    if (format === undefined) return toText(value);
    if (typeof value === "number")
      return formatNumberWithMask(value, toText(format));
    return formatDateWithMask(requireDate(value), toText(format));
  },
  TO_DATE: ([textValue, format]) => {
    if (format === undefined) return formatDate(requireDate(textValue));
    return formatDate(parseDateWithMask(toText(textValue), toText(format)));
  },
  TO_NUMBER: ([textValue]) =>
    mustNumber(toText(textValue).replace(/[$,]/g, "")),
  CAST: ([value, type]) => convert(value, String(type), null, null, "CAST"),

  NVL: ([value, fallback]) => {
    if (value === null || value === undefined) return fallback;
    return value;
  },
  NVL2: ([value, present, missing]) => {
    if (value === null) return missing;
    return present;
  },
  COALESCE: (args) => {
    for (const value of args) if (value !== null) return value;
    return null;
  },
  NULLIF: ([left, right]) => {
    if (left !== null && right !== null && toText(left) === toText(right))
      return null;
    return left;
  },
  DECODE: ([value, ...pairs]) => {
    const same = (left: Value, right: Value) =>
      left === right ||
      (left !== null && right !== null && toText(left) === toText(right));
    for (let index = 0; index + 1 < pairs.length; index += 2)
      if (same(value, pairs[index])) return pairs[index + 1];
    const hasDefault = pairs.length % 2 === 1;
    if (hasDefault) return pairs[pairs.length - 1];
    return null;
  },
};

const NULL_SAFE = new Set([
  "NVL",
  "NVL2",
  "COALESCE",
  "NULLIF",
  "DECODE",
  "CONCAT",
  "SYSDATE",
  "SYSTIMESTAMP",
  "CURRENT_DATE",
  "CURRENT_TIMESTAMP",
]);

export function callFunction(name: string, args: Value[]): Value {
  const fn = FUNCTIONS[name];
  if (!fn)
    throw new SqlError(
      `ORA-00904: "${name}": invalid identifier (unknown function)`,
    );
  if (!NULL_SAFE.has(name) && args.some((left) => left === null)) return null;
  return fn(args);
}
