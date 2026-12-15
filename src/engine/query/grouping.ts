import type { Expr, SelectCore, Value } from "../ast.ts";
import { SqlError } from "../errors.ts";
import type { Row } from "../storage/model.ts";
import { truth } from "../values.ts";
import type { EvaluationContext, ExecutionTrace } from "./context.ts";
import { evaluate } from "./evaluator.ts";

export function isGrouped(query: SelectCore): boolean {
  return (
    query.groupBy.length > 0 ||
    query.having !== null ||
    query.columns.some(
      (item) => item.kind === "expr" && hasAggregate(item.expr),
    )
  );
}

export function groupRows(
  rows: Row[],
  query: SelectCore,
  contextFor: (row: Row, group: Row[] | null) => EvaluationContext,
  trace?: ExecutionTrace,
): EvaluationContext[] {
  for (const item of query.columns) {
    if (item.kind === "star")
      throw new SqlError(
        "ORA-00979: not a GROUP BY expression (SELECT * cannot be grouped)",
      );
    validateGrouping(item.expr, query.groupBy);
  }

  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const context = contextFor(row, null);
    const keyValues: Value[] = [];
    for (const expression of query.groupBy) {
      keyValues.push(evaluate(expression, context));
    }
    const key = JSON.stringify(keyValues);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }

  if (query.groupBy.length === 0 && groups.size === 0) groups.set("", []);

  const contexts: EvaluationContext[] = [];
  for (const group of groups.values()) {
    const [firstRow = {}] = group;
    contexts.push(contextFor(firstRow, group));
  }
  let stage = "AGGREGATE";
  if (query.groupBy.length > 0) stage = "GROUP BY";
  if (trace) trace.push({ stage, detail: "Form groups", count: groups.size });
  const having = query.having;
  if (!having) return contexts;
  const kept = contexts.filter(
    (context) => truth(evaluate(having, context)) === true,
  );
  if (trace)
    trace.push({
      stage: "HAVING",
      detail: "Keep matching groups",
      count: kept.length,
    });
  return kept;
}

function childExpressions(expression: Expr): Expr[] {
  switch (expression.type) {
    case "unary":
      return [expression.operand];
    case "binary":
      return [expression.left, expression.right];
    case "between":
      return [expression.operand, expression.low, expression.high];
    case "in":
      if (expression.list) return [expression.operand, ...expression.list];
      return [expression.operand];
    case "like":
      return [expression.operand, expression.pattern];
    case "isNull":
      return [expression.operand];
    case "case":
      const branches: Expr[] = [];
      for (const branch of expression.whens)
        branches.push(branch.when, branch.then);
      if (expression.otherwise) branches.push(expression.otherwise);
      return branches;
    case "call":
      return expression.args;
    default:
      return [];
  }
}

function hasAggregate(expression: Expr): boolean {
  return (
    expression.type === "aggregate" ||
    childExpressions(expression).some(hasAggregate)
  );
}

function validateGrouping(expression: Expr, groupBy: Expr[]): void {
  if (expression.type === "aggregate") return;
  const sameAs = (groupExpression: Expr) =>
    JSON.stringify(groupExpression) === JSON.stringify(expression) ||
    (groupExpression.type === "column" &&
      expression.type === "column" &&
      groupExpression.name.split(".").pop() ===
        expression.name.split(".").pop());
  if (groupBy.some(sameAs)) return;
  if (expression.type === "column" && expression.name !== "rownum")
    throw new SqlError(
      `ORA-00979: not a GROUP BY expression: ${expression.name.toUpperCase()} must be in GROUP BY or inside an aggregate`,
    );
  childExpressions(expression).forEach((child) =>
    validateGrouping(child, groupBy),
  );
}
