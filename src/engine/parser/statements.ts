import type { Expr, Statement } from "../ast.ts";
import { parseCreateSequence, parseCreateTable } from "./definitions.ts";
import { ExpressionParser } from "./expressions.ts";
import type { Token } from "./lexer.ts";
import { parseSelect } from "./select.ts";

export function parseScript(
  sql: string,
  tokens?: Token[],
): { stmt: Statement; text: string }[] {
  const parser = new ExpressionParser(sql, tokens);
  const statements = [];
  while (!parser.atEnd()) {
    if (parser.acceptSymbol(";", "/")) continue;
    const start = parser.peek().start;
    const stmt = parseStatement(parser);
    const text = sql.slice(start, parser.previousEnd()).trim();
    statements.push({ stmt, text });
    if (parser.atEnd()) break;
    if (!parser.acceptSymbol(";", "/"))
      parser.fail("ORA-00933: SQL command not properly ended");
  }
  return statements;
}

export function parseExpression(sql: string): Expr {
  const parser = new ExpressionParser(sql);
  const expression = parser.readExpression();
  if (!parser.atEnd()) parser.fail("Unexpected text after expression");
  return expression;
}

function parseStatement(parser: ExpressionParser): Statement {
  if (parser.isWord("SELECT") || parser.isSymbol("("))
    return parseSelect(parser);
  if (parser.acceptWord("INSERT")) return parseInsert(parser);
  if (parser.acceptWord("UPDATE")) return parseUpdate(parser);
  if (parser.acceptWord("DELETE")) return parseDelete(parser);
  if (parser.acceptWord("CREATE", "TABLE")) return parseCreateTable(parser);
  if (parser.acceptWord("CREATE", "SEQUENCE"))
    return parseCreateSequence(parser);
  if (parser.acceptWord("DROP", "TABLE")) {
    const ifExists = parser.acceptWord("IF", "EXISTS");
    const name = parser.identifier("a table name");
    const cascade = parser.acceptWord("CASCADE", "CONSTRAINTS");
    return { kind: "dropTable", name, ifExists, cascade };
  }
  if (parser.acceptWord("DROP", "SEQUENCE")) {
    const ifExists = parser.acceptWord("IF", "EXISTS");
    return {
      kind: "dropSequence",
      name: parser.identifier("a sequence name"),
      ifExists,
    };
  }
  if (parser.acceptWord("TRUNCATE", "TABLE"))
    return { kind: "truncate", table: parser.identifier("a table name") };
  if (parser.acceptWord("COMMIT")) {
    return { kind: "commit" };
  }
  if (parser.acceptWord("ROLLBACK")) {
    if (!parser.acceptWord("TO")) return { kind: "rollback", savepoint: null };
    parser.acceptWord("SAVEPOINT");
    return {
      kind: "rollback",
      savepoint: parser.identifier("a savepoint name"),
    };
  }
  if (parser.acceptWord("SAVEPOINT"))
    return { kind: "savepoint", name: parser.identifier("a savepoint name") };
  if (parser.acceptWord("DESCRIBE") || parser.acceptWord("DESC"))
    return { kind: "describe", table: parser.identifier("a table name") };
  parser.fail("ORA-00900: invalid SQL statement");
}

function parseInsert(parser: ExpressionParser): Statement {
  parser.expectWord("INTO");
  const table = parser.identifier("a table name");
  let columns: string[] | null = null;
  if (parser.isSymbol("(")) columns = parser.readColumnNames();
  if (parser.isWord("SELECT"))
    return {
      kind: "insert",
      table,
      columns,
      rows: null,
      query: parseSelect(parser),
    };
  parser.expectWord("VALUES");
  const rows: Expr[][] = [];
  do rows.push(parser.readExpressionList());
  while (parser.acceptSymbol(","));
  return { kind: "insert", table, columns, rows, query: null };
}

function parseUpdate(parser: ExpressionParser): Statement {
  const table = parser.identifier("a table name");
  parser.expectWord("SET");
  const set: { column: string; value: Expr }[] = [];
  do {
    const column = parser.identifier("a column name");
    parser.expect("=");
    set.push({ column, value: parser.readExpression() });
  } while (parser.acceptSymbol(","));
  const where = parser.readWhere();
  return { kind: "update", table, set, where };
}

function parseDelete(parser: ExpressionParser): Statement {
  parser.acceptWord("FROM");
  const table = parser.identifier("a table name");
  const where = parser.readWhere();
  return { kind: "delete", table, where };
}
