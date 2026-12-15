import type {
  Expr,
  JoinClause,
  SelectCore,
  SelectItem,
  SelectStmt,
  SetOperator,
} from "../ast.ts";
import { lowercase } from "../utils.ts";
import type { ExpressionParser } from "./expressions.ts";

export function parseSelect(parser: ExpressionParser): SelectStmt {
  const core = readQueryBlock(parser);
  const compounds: SelectStmt["compounds"] = [];
  while (true) {
    const op = readSetOperator(parser);
    if (!op) break;
    compounds.push({ op, core: readQueryBlock(parser) });
  }
  const orderBy = readOrdering(parser);
  const fetchFirst = readLimit(parser);
  return { kind: "select", ...core, compounds, orderBy, fetchFirst };
}

function readSetOperator(parser: ExpressionParser): SetOperator | null {
  if (parser.acceptWord("UNION", "ALL")) return "UNION ALL";
  if (parser.acceptWord("UNION")) return "UNION";
  if (parser.acceptWord("INTERSECT")) return "INTERSECT";
  if (parser.acceptWord("MINUS")) return "MINUS";
  return null;
}

function readOrdering(parser: ExpressionParser): SelectStmt["orderBy"] {
  const ordering: SelectStmt["orderBy"] = [];
  if (!parser.acceptWord("ORDER", "BY")) return ordering;
  do {
    const expr = parser.readExpression();
    const desc = parser.acceptWord("DESC");
    if (!desc) parser.acceptWord("ASC");
    let nullsFirst = desc;
    if (parser.acceptWord("NULLS", "FIRST")) nullsFirst = true;
    else if (parser.acceptWord("NULLS", "LAST")) nullsFirst = false;
    ordering.push({ expr, desc, nullsFirst });
  } while (parser.acceptSymbol(","));
  return ordering;
}

function readLimit(parser: ExpressionParser): number | null {
  if (!parser.acceptWord("FETCH")) return null;
  if (!parser.acceptWord("FIRST")) parser.expectWord("NEXT");
  const limit = parser.number();
  if (!parser.acceptWord("ROWS")) parser.expectWord("ROW");
  parser.expectWord("ONLY");
  return limit;
}

function readQueryBlock(parser: ExpressionParser): SelectCore {
  if (parser.acceptSymbol("(")) {
    const inner = readQueryBlock(parser);
    parser.expect(")");
    return inner;
  }
  parser.expectWord("SELECT");
  const core: SelectCore = {
    distinct: false,
    columns: [],
    from: [],
    where: null,
    groupBy: [],
    having: null,
  };
  core.distinct = parser.acceptWord("DISTINCT");
  if (!core.distinct) parser.acceptWord("ALL");
  do core.columns.push(readSelectItem(parser));
  while (parser.acceptSymbol(","));

  parser.expectWord("FROM");
  core.from = readSources(parser);

  core.where = parser.readWhere();
  if (parser.acceptWord("GROUP", "BY")) {
    do core.groupBy.push(parser.readExpression());
    while (parser.acceptSymbol(","));
  }
  if (parser.acceptWord("HAVING")) core.having = parser.readExpression();
  return core;
}

function readSources(parser: ExpressionParser): JoinClause[] {
  const first = readTableReference(parser);
  const sources: JoinClause[] = [{ kind: "from", ...first, on: null }];

  while (true) {
    const kind = readJoinKind(parser);
    if (!kind) return sources;

    const table = readTableReference(parser);
    let on: Expr | null = null;
    if (kind !== "cross") {
      parser.expectWord("ON");
      on = parser.readExpression();
    }
    sources.push({ kind, ...table, on });
  }
}

function readJoinKind(parser: ExpressionParser): JoinClause["kind"] | null {
  if (parser.acceptSymbol(",")) return "cross";
  if (parser.acceptWord("JOIN") || parser.acceptWord("INNER", "JOIN"))
    return "inner";
  if (
    parser.acceptWord("LEFT", "JOIN") ||
    parser.acceptWord("LEFT", "OUTER", "JOIN")
  )
    return "left";
  if (
    parser.acceptWord("RIGHT", "JOIN") ||
    parser.acceptWord("RIGHT", "OUTER", "JOIN")
  )
    return "right";
  if (
    parser.acceptWord("FULL", "JOIN") ||
    parser.acceptWord("FULL", "OUTER", "JOIN")
  )
    return "full";
  if (parser.acceptWord("CROSS", "JOIN")) return "cross";
  return null;
}

function readSelectItem(parser: ExpressionParser): SelectItem {
  if (parser.acceptSymbol("*")) return { kind: "star", table: null };
  if (
    parser.peek().kind === "word" &&
    parser.isSymbol(".", 1) &&
    parser.isSymbol("*", 2)
  ) {
    const table = lowercase(parser.identifier());
    parser.expect(".");
    parser.expect("*");
    return { kind: "star", table };
  }
  const start = parser.peek().start;
  const expr = parser.readExpression();
  const text = parser.sql.slice(start, parser.previousEnd());
  let alias: string | null = null;
  if (parser.acceptWord("AS") || parser.isName())
    alias = parser.identifier("an alias");
  let name = text;
  if (expr.type === "column") name = text.split(".").pop()!.replaceAll('"', "");
  if (alias) name = alias;
  return { kind: "expr", expr, name, alias };
}

function readTableReference(parser: ExpressionParser): {
  table: string;
  alias: string;
} {
  const table = parser.identifier("a table name");
  parser.acceptWord("AS");
  let alias = table;
  if (parser.isName()) alias = parser.identifier();
  return { table, alias: lowercase(alias) };
}
