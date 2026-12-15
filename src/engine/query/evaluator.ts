import type { Expr, Value } from "../ast.ts";
import { SqlError } from "../errors.ts";
import { callFunction } from "../functions/scalar.ts";
import { compare, mustNumber, toText, truth } from "../values.ts";
import type { Row } from "../storage/model.ts";
import type { EvaluationContext } from "./context.ts";
import { runSelect } from "./select.ts";
import { lowercase, splitColumnName, uniqueBy } from "../utils.ts";

export const ROWNUM_KEY = "#rownum";

export function evaluate(expression: Expr, context: EvaluationContext): Value {
  switch (expression.type) {
    case "literal":
      return expression.value;
    case "column":
      return resolveColumn(expression.name, context);
    case "unary": {
      const value = evaluate(expression.operand, context);
      if (value === null) return null;
      if (expression.op === "-") return -mustNumber(value);
      return !truth(value);
    }
    case "binary":
      if (expression.op === "AND" || expression.op === "OR")
        return evaluateLogical(
          expression.op,
          expression.left,
          expression.right,
          context,
        );
      const leftValue = evaluate(expression.left, context);
      const rightValue = evaluate(expression.right, context);
      return evaluateBinary(expression.op, leftValue, rightValue);
    case "between": {
      const value = evaluate(expression.operand, context),
        low = evaluate(expression.low, context),
        high = evaluate(expression.high, context);
      if (value === null || low === null || high === null) return null;
      const inside = compare(value, low) >= 0 && compare(value, high) <= 0;
      if (expression.negated) return !inside;
      return inside;
    }
    case "in": {
      const value = evaluate(expression.operand, context);
      if (value === null) return null;
      const list: Value[] = [];
      if (expression.query) {
        const result = runSelect(expression.query, context.db, context);
        for (const row of result.rows) list.push(row[0]);
      } else if (expression.list) {
        for (const candidate of expression.list)
          list.push(evaluate(candidate, context));
      }
      if (
        list.some(
          (candidate) => candidate !== null && compare(value, candidate) === 0,
        )
      )
        return !expression.negated;
      if (list.includes(null)) return null; // A NULL in the list makes a non-match unknown.
      return expression.negated;
    }
    case "like": {
      const value = evaluate(expression.operand, context),
        pattern = evaluate(expression.pattern, context);
      if (value === null || pattern === null) return null;
      const matches = likeToRegex(toText(pattern)).test(toText(value));
      if (expression.negated) return !matches;
      return matches;
    }
    case "isNull": {
      const isNull = evaluate(expression.operand, context) === null;
      if (expression.negated) return !isNull;
      return isNull;
    }
    case "exists":
      return runSelect(expression.query, context.db, context).rows.length > 0;
    case "subquery": {
      const { rows } = runSelect(expression.query, context.db, context);
      if (rows.length > 1)
        throw new SqlError(
          "ORA-01427: single-row subquery returns more than one row",
        );
      if (rows.length === 0 || rows[0].length === 0) return null;
      return rows[0][0];
    }
    case "case": {
      for (const branch of expression.whens)
        if (truth(evaluate(branch.when, context)) === true)
          return evaluate(branch.then, context);
      if (expression.otherwise) return evaluate(expression.otherwise, context);
      return null;
    }
    case "call":
      return callFunction(
        expression.name,
        expression.args.map((argument) => evaluate(argument, context)),
      );
    case "aggregate":
      return evaluateAggregate(expression, context);
    case "sequence":
      return context.db.sequence(expression.sequence, expression.op);
  }
}

export function readValue(row: Row, key: string): Value {
  const value = row[key];
  if (value === undefined) return null;
  return value;
}

function resolveColumn(name: string, context: EvaluationContext): Value {
  if (name === "rownum") return readValue(context.row, ROWNUM_KEY);
  const [alias, column] = splitColumnName(name);

  let scope: EvaluationContext | null = context;
  while (scope) {
    const owners: string[] = [];
    for (const source of scope.sources) {
      if (alias !== null && source.alias !== alias) continue;
      const columns = source.table.schema.columns;
      if (columns.some((field) => lowercase(field.name) === column))
        owners.push(source.alias);
    }

    if (owners.length === 1)
      return readValue(scope.row, `${owners[0]}.${column}`);
    if (owners.length > 1) {
      const choices = owners.map((owner) => `${owner}.${name}`).join(" or ");
      throw new SqlError(
        `ORA-00918: column ambiguously defined: ${name.toUpperCase()} (write ${choices})`,
      );
    }
    scope = scope.outer;
  }
  throw new SqlError(`ORA-00904: "${name.toUpperCase()}": invalid identifier`);
}

function evaluateLogical(
  op: "AND" | "OR",
  leftExpression: Expr,
  rightExpression: Expr,
  context: EvaluationContext,
): Value {
  const decisive = op === "OR";
  const left = truth(evaluate(leftExpression, context));
  if (left === decisive) return decisive;
  const right = truth(evaluate(rightExpression, context));
  if (right === decisive) return decisive;
  if (left === null || right === null) return null;
  return !decisive;
}

function evaluateBinary(op: string, left: Value, right: Value): Value {
  if (op === "||") return toText(left) + toText(right) || null;
  if (left === null || right === null) return null;
  switch (op) {
    case "=":
      return compare(left, right) === 0;
    case "<>":
      return compare(left, right) !== 0;
    case "<":
      return compare(left, right) < 0;
    case ">":
      return compare(left, right) > 0;
    case "<=":
      return compare(left, right) <= 0;
    case ">=":
      return compare(left, right) >= 0;
  }
  const first = mustNumber(left),
    second = mustNumber(right);
  switch (op) {
    case "+":
      return first + second;
    case "-":
      return first - second;
    case "*":
      return first * second;
    case "/":
      if (second === 0)
        throw new SqlError("ORA-01476: divisor is equal to zero");
      return first / second;
  }
  throw new SqlError(`Unknown operator ${op}`);
}

function evaluateAggregate(
  expression: Extract<Expr, { type: "aggregate" }>,
  context: EvaluationContext,
): Value {
  if (!context.group)
    throw new SqlError("ORA-00934: group function is not allowed here");
  const arg = expression.arg;
  if (arg === null) return context.group.length;

  let values: Value[] = [];
  for (const row of context.group) {
    const value = evaluate(arg, { ...context, row, group: null });
    if (value !== null) values.push(value);
  }
  if (expression.distinct)
    values = uniqueBy(values, (value) => JSON.stringify(value));
  if (expression.name === "COUNT") return values.length;
  if (values.length === 0) return null;
  if (expression.name === "MIN" || expression.name === "MAX") {
    let best = values[0];
    for (const value of values) {
      const comparison = compare(value, best);
      if (expression.name === "MIN" && comparison < 0) best = value;
      if (expression.name === "MAX" && comparison > 0) best = value;
    }
    return best;
  }
  let sum = 0;
  for (const value of values) sum += mustNumber(value);
  if (expression.name === "SUM") return sum;
  return sum / values.length;
}

function likeToRegex(pattern: string): RegExp {
  let re = "";
  for (const ch of pattern) {
    if (ch === "%") re += ".*";
    else if (ch === "_") re += ".";
    else re += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`, "s");
}
