import type {
  ColumnDef,
  Constraint,
  CreateTableStmt,
  Expr,
  ForeignKey,
  Statement,
} from "../ast.ts";
import type { ExpressionParser } from "./expressions.ts";

function expressionText(parser: ExpressionParser, parse: () => Expr): string {
  const start = parser.peek().start;
  parse();
  return parser.sql.slice(start, parser.previousEnd());
}

export function parseCreateTable(parser: ExpressionParser): CreateTableStmt {
  const definition: CreateTableStmt = {
    kind: "createTable",
    name: parser.identifier("a table name"),
    columns: [],
    constraints: [],
  };
  parser.expect("(");
  do {
    const name = readConstraintName(parser);
    const constraint = readTableConstraint(parser, name);
    if (constraint) definition.constraints.push(constraint);
    else if (name)
      parser.fail("Expected PRIMARY KEY, UNIQUE, CHECK or FOREIGN KEY");
    else definition.columns.push(readColumnDefinition(parser, definition));
  } while (parser.acceptSymbol(","));
  parser.expect(")");
  return definition;
}

function readTableConstraint(
  parser: ExpressionParser,
  name: string,
): Constraint | null {
  if (parser.acceptWord("PRIMARY", "KEY"))
    return { kind: "primaryKey", name, columns: parser.readColumnNames() };
  if (parser.acceptWord("UNIQUE"))
    return { kind: "unique", name, columns: parser.readColumnNames() };
  if (parser.acceptWord("CHECK"))
    return { kind: "check", name, check: readCheckCondition(parser) };
  if (parser.acceptWord("FOREIGN", "KEY")) {
    const columns = parser.readColumnNames();
    parser.expectWord("REFERENCES");
    return readReferences(parser, name, columns);
  }
  return null;
}

function readCheckCondition(parser: ExpressionParser): string {
  parser.expect("(");
  const text = expressionText(parser, () => parser.readExpression());
  parser.expect(")");
  return text;
}

function readReferences(
  parser: ExpressionParser,
  name: string,
  columns: string[],
): ForeignKey {
  const table = parser.identifier("a table name");
  let refColumns: string[] = [];
  if (parser.isSymbol("(")) refColumns = parser.readColumnNames();
  let onDelete: ForeignKey["onDelete"] = "NO ACTION";
  if (parser.acceptWord("ON", "DELETE", "CASCADE")) onDelete = "CASCADE";
  else if (parser.acceptWord("ON", "DELETE", "SET", "NULL"))
    onDelete = "SET NULL";
  return { kind: "foreignKey", name, columns, table, refColumns, onDelete };
}

function readColumnDefinition(
  parser: ExpressionParser,
  table: CreateTableStmt,
): ColumnDef {
  const column: ColumnDef = {
    name: parser.identifier("a column name"),
    type: "",
    size: null,
    scale: null,
    notNull: false,
    identity: null,
    default: null,
  };
  column.type = parser.identifier("a data type").toUpperCase();
  if (parser.acceptSymbol("(")) {
    column.size = parser.number();
    if (!parser.acceptWord("BYTE")) parser.acceptWord("CHAR");
    if (parser.acceptSymbol(",")) column.scale = parser.number();
    parser.expect(")");
  }
  while (true) {
    const name = readConstraintName(parser);
    if (parser.acceptWord("PRIMARY", "KEY"))
      table.constraints.push({
        kind: "primaryKey",
        name,
        columns: [column.name],
      });
    else if (parser.acceptWord("UNIQUE"))
      table.constraints.push({ kind: "unique", name, columns: [column.name] });
    else if (parser.acceptWord("CHECK"))
      table.constraints.push({
        kind: "check",
        name,
        check: readCheckCondition(parser),
      });
    else if (parser.acceptWord("REFERENCES"))
      table.constraints.push(readReferences(parser, name, [column.name]));
    else if (parser.acceptWord("NOT", "NULL")) {
      column.notNull = true;
      if (name) column.notNullName = name;
    } else if (parser.acceptWord("NULL")) column.notNull = false;
    else if (parser.acceptWord("DEFAULT"))
      column.default = expressionText(parser, () => parser.additive());
    else if (parser.acceptWord("GENERATED")) column.identity = identity(parser);
    else if (name) parser.fail("Expected a constraint after CONSTRAINT name");
    else return column;
  }
}

function readSequenceOptions(parser: ExpressionParser) {
  let start = 1;
  let step = 1;
  while (true) {
    if (parser.acceptWord("START", "WITH")) start = parser.number();
    else if (parser.acceptWord("INCREMENT", "BY")) step = parser.number();
    else return { start, step };
  }
}

function identity(
  parser: ExpressionParser,
): NonNullable<ColumnDef["identity"]> {
  const byDefault = parser.acceptWord("BY", "DEFAULT");
  if (!byDefault) parser.acceptWord("ALWAYS");
  parser.expectWord("AS", "IDENTITY");
  if (!parser.acceptSymbol("("))
    return { start: 1, step: 1, always: !byDefault };
  const options = readSequenceOptions(parser);
  parser.expect(")");
  return { ...options, always: !byDefault };
}

export function parseCreateSequence(parser: ExpressionParser): Statement {
  const name = parser.identifier("a sequence name");
  return { kind: "createSequence", name, ...readSequenceOptions(parser) };
}

function readConstraintName(parser: ExpressionParser): string {
  if (!parser.acceptWord("CONSTRAINT")) return "";
  return parser.identifier("a constraint name");
}
