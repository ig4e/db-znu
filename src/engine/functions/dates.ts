import type { Value } from "../ast.ts";
import { SqlError } from "../errors.ts";
import { makeDate, parseDate, toText, twoDigitYear } from "../values.ts";

export const requireDate = (value: Value): Date => {
  const parsedDate = parseDate(value);
  if (!parsedDate)
    throw new SqlError(`ORA-01858: '${toText(value)}' is not a valid date`);
  return parsedDate;
};
export const daysInMonth = (inputDate: Date) =>
  new Date(
    Date.UTC(inputDate.getUTCFullYear(), inputDate.getUTCMonth() + 1, 0),
  ).getUTCDate();
const isLastDay = (inputDate: Date) =>
  inputDate.getUTCDate() === daysInMonth(inputDate);

export function monthsBetween(later: Date, earlier: Date): number {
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

export function addMonths(inputDate: Date, months: number): Date {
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
  // Month-end dates stay at month-end.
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

export function formatDateWithMask(inputDate: Date, format: string): string {
  const padNumber = (number: number, width = 2) =>
    String(number).padStart(width, "0");
  return format.replace(FORMAT_TOKEN, (token) => {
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
        return token.slice(1, -1);
    }
  });
}

export function parseDateWithMask(text: string, format: string): Date {
  const parts: Record<string, number> = {
    YYYY: 1,
    MM: 1,
    DD: 1,
    HH24: 0,
    MI: 0,
    SS: 0,
  };
  const order: string[] = [];
  const regex = format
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
      `ORA-01861: literal '${text}' does not match format string '${format}'`,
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
