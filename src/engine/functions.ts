import type { Value } from "./ast.ts";
import { SqlError } from "./errors.ts";
import {
  compare,
  convert,
  formatDate,
  makeDate,
  mustNumber,
  now,
  parseDate,
  toText,
  twoDigitYear,
} from "./values.ts";

type Fn = (args: Value[]) => Value;

const date = (value: Value): Date => {
  const parsedDate = parseDate(value);
  if (!parsedDate)
    throw new SqlError(`ORA-01858: '${toText(value)}' is not a valid date`);
  return parsedDate;
};
const daysInMonth = (inputDate: Date) =>
  new Date(
    Date.UTC(inputDate.getUTCFullYear(), inputDate.getUTCMonth() + 1, 0),
  ).getUTCDate();
const isLastDay = (inputDate: Date) =>
  inputDate.getUTCDate() === daysInMonth(inputDate);

function monthsBetween(later: Date, earlier: Date): number {
  const months =
    (later.getUTCFullYear() - earlier.getUTCFullYear()) * 12 +
    (later.getUTCMonth() - earlier.getUTCMonth());
  if (
    later.getUTCDate() === earlier.getUTCDate() ||
    (isLastDay(later) && isLastDay(earlier))
  )
    return months;
  const secondsA =
    later.getUTCHours() * 3600 +
    later.getUTCMinutes() * 60 +
    later.getUTCSeconds();
  const secondsB =
    earlier.getUTCHours() * 3600 +
    earlier.getUTCMinutes() * 60 +
    earlier.getUTCSeconds();
  return (
    months +
    (later.getUTCDate() -
      earlier.getUTCDate() +
      (secondsA - secondsB) / 86400) /
      31
  );
}

function addMonths(inputDate: Date, months: number): Date {
  const target = new Date(
    Date.UTC(
      inputDate.getUTCFullYear(),
      inputDate.getUTCMonth() + months,
      1,
      inputDate.getUTCHours(),
      inputDate.getUTCMinutes(),
      inputDate.getUTCSeconds(),
    ),
  );
  // Oracle: the last day of a month maps to the last day of the target month
  const lastDay = daysInMonth(target);
  let day = Math.min(inputDate.getUTCDate(), lastDay);
  if (isLastDay(inputDate)) day = lastDay;
  target.setUTCDate(day);
  return target;
}

const MONTHS = [
  "JANUARY",
  "FEBRUARY",
  "MARCH",
  "APRIL",
  "MAY",
  "JUNE",
  "JULY",
  "AUGUST",
  "SEPTEMBER",
  "OCTOBER",
  "NOVEMBER",
  "DECEMBER",
];
const DAYS = [
  "SUNDAY",
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
];
const FORMAT_TOKEN =
  /YYYY|RRRR|YY|RR|MONTH|MON|MM|DDD|DD|DAY|DY|HH24|HH|MI|SS|"[^"]*"/gi;
function matchCase(word: string, model: string): string {
  if (model === model.toUpperCase()) return word.toUpperCase();
  if (model === model.toLowerCase()) return word.toLowerCase();
  return word[0].toUpperCase() + word.slice(1).toLowerCase();
}

function toChar(inputDate: Date, fmt: string): string {
  const padNumber = (number: number, width = 2) =>
    String(number).padStart(width, "0");
  return fmt.replace(FORMAT_TOKEN, (token) => {
    switch (token.toUpperCase()) {
      case "YYYY":
      case "RRRR":
        return String(inputDate.getUTCFullYear());
      case "YY":
      case "RR":
        return padNumber(inputDate.getUTCFullYear() % 100);
      case "MM":
        return padNumber(inputDate.getUTCMonth() + 1);
      case "MON":
        return matchCase(MONTHS[inputDate.getUTCMonth()].slice(0, 3), token);
      case "MONTH":
        return matchCase(MONTHS[inputDate.getUTCMonth()], token);
      case "DD":
        return padNumber(inputDate.getUTCDate());
      case "DY":
        return matchCase(DAYS[inputDate.getUTCDay()].slice(0, 3), token);
      case "DAY":
        return matchCase(DAYS[inputDate.getUTCDay()], token);
      case "HH24":
        return padNumber(inputDate.getUTCHours());
      case "HH":
        return padNumber(inputDate.getUTCHours() % 12 || 12);
      case "MI":
        return padNumber(inputDate.getUTCMinutes());
      case "SS":
        return padNumber(inputDate.getUTCSeconds());
      default:
        return token.slice(1, -1); // "quoted text"
    }
  });
}

function toDate(text: string, fmt: string): Date {
  const parts: Record<string, number> = {
    YYYY: 1,
    MM: 1,
    DD: 1,
    HH24: 0,
    MI: 0,
    SS: 0,
  };
  const order: string[] = [];
  const regex = fmt
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(FORMAT_TOKEN, (token) => {
      const field = token.toUpperCase();
      order.push(field);
      if (field === "MON" || field === "MONTH") return "([A-Za-z]+)";
      return "(\\d+)";
    });
  const match = new RegExp(`^\\s*${regex}\\s*$`).exec(text);
  if (!match)
    throw new SqlError(
      `ORA-01861: literal '${text}' does not match format string '${fmt}'`,
    );
  for (const [index, field] of order.entries()) {
    const value = match[index + 1];
    if (field === "MON" || field === "MONTH") {
      const abbreviation = value.toUpperCase().slice(0, 3);
      parts.MM =
        MONTHS.findIndex((month) => month.startsWith(abbreviation)) + 1;
    } else if (field === "YY" || field === "RR") {
      parts.YYYY = twoDigitYear(Number(value));
    } else if (field === "RRRR") {
      parts.YYYY = Number(value);
    } else if (field === "HH") {
      parts.HH24 = Number(value);
    } else {
      parts[field] = Number(value);
    }
  }
  const parsedDate = makeDate(
    parts.YYYY,
    parts.MM,
    parts.DD,
    parts.HH24,
    parts.MI,
    parts.SS,
  );
  if (!parsedDate)
    throw new SqlError(`ORA-01839: '${text}' is not a valid date`);
  return parsedDate;
}

function numberToChar(number: number, fmt: string): string {
  let decimals = 0;
  if (fmt.includes("."))
    decimals = fmt.split(".")[1].replace(/[^90]/g, "").length;
  let formatted = Math.abs(number).toFixed(decimals);
  if (fmt.includes(","))
    formatted = formatted.replace(/^\d+/, (int) =>
      int.replace(/\B(?=(\d{3})+$)/g, ","),
    );
  if (fmt.includes("$")) formatted = "$" + formatted;
  if (number < 0) formatted = "-" + formatted;
  return formatted;
}

const FUNCTIONS: Record<string, Fn> = {
  UPPER: ([textValue]) => toText(textValue).toUpperCase(),
  LOWER: ([textValue]) => toText(textValue).toLowerCase(),
  INITCAP: ([textValue]) =>
    toText(textValue)
      .toLowerCase()
      .replace(
        /(^|[^a-z0-9])([a-z])/g,
        (match, separator, letter) => separator + letter.toUpperCase(),
      ),
  LENGTH: ([textValue]) => toText(textValue).length,
  // SUBSTR(s, start [, length]); a negative start counts from the end: SUBSTR('Ahmed', -3) = 'med'
  SUBSTR: ([textValue, start, len]) => {
    const text = toText(textValue);
    const position = mustNumber(start);
    let from = 0;
    if (position > 0) from = position - 1;
    if (position < 0) from = Math.max(0, text.length + position);
    let to = text.length;
    if (len !== undefined) to = from + Math.max(0, mustNumber(len));
    return text.slice(from, to) || null; // Oracle: an empty string is NULL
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
  MONTHS_BETWEEN: ([left, right]) => monthsBetween(date(left), date(right)),
  ADD_MONTHS: ([inputDate, months]) =>
    formatDate(addMonths(date(inputDate), mustNumber(months))),
  LAST_DAY: ([inputDate]) => {
    const parsedDate = date(inputDate);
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
    const parsedDate = date(inputDate);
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

  TO_CHAR: ([value, fmt]) => {
    if (fmt === undefined) return toText(value);
    if (typeof value === "number") return numberToChar(value, toText(fmt));
    return toChar(date(value), toText(fmt));
  },
  TO_DATE: ([textValue, fmt]) => {
    if (fmt === undefined) return formatDate(date(textValue));
    return formatDate(toDate(toText(textValue), toText(fmt)));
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
