import type { Expr, SelectItem, Value } from "../ast.ts";
import { SqlError } from "../errors.ts";
import { lowercase, splitColumnName } from "../utils.ts";
import type { EvaluationContext, ProjectedRow } from "./context.ts";
import { evaluate, readValue } from "./evaluator.ts";

type OutputField =
  { heading: string; expression: Expr } | { heading: string; key: string };

export function resolveProjection(
  items: SelectItem[],
  sources: EvaluationContext["sources"],
): OutputField[] {
  const fields: OutputField[] = [];
  for (const item of items) {
    if (item.kind === "expr") {
      let heading = item.name;
      if (item.expr.type === "column" && !item.alias) {
        const declared = declaredColumnName(item.expr.name, sources);
        if (declared !== undefined) heading = declared;
      }
      fields.push({ heading, expression: item.expr });
      continue;
    }
    const tables = sources.filter(
      (source) => item.table === null || source.alias === item.table,
    );
    if (tables.length === 0)
      throw new SqlError(`ORA-00904: "${item.table}": invalid identifier`);
    for (const source of tables) {
      for (const column of source.table.schema.columns) {
        const key = `${source.alias}.${lowercase(column.name)}`;
        fields.push({ heading: column.name, key });
      }
    }
  }
  return fields;
}

export function projectRows(
  contexts: EvaluationContext[],
  fields: OutputField[],
): ProjectedRow[] {
  const output: ProjectedRow[] = [];
  for (const context of contexts) {
    const values: Value[] = [];
    for (const field of fields) {
      if ("key" in field) values.push(readValue(context.row, field.key));
      else values.push(evaluate(field.expression, context));
    }
    output.push({ context, values });
  }
  return output;
}

function declaredColumnName(
  name: string,
  sources: EvaluationContext["sources"],
): string | undefined {
  const [alias, column] = splitColumnName(name);
  for (const source of sources) {
    if (alias !== null && source.alias !== alias) continue;
    const found = source.table.schema.columns.find(
      (field) => lowercase(field.name) === column,
    );
    if (found) return found.name;
  }
}
