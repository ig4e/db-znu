export type Value = number | string | boolean | null;

export type AggregateName = "COUNT" | "SUM" | "AVG" | "MIN" | "MAX";

export type Expr =
  | { type: "literal"; value: Value } // 5, 'Egypt', NULL
  | { type: "column"; name: string } // price or b.price (always lower-case)
  | { type: "unary"; op: "-" | "NOT"; operand: Expr }
  | { type: "binary"; op: string; left: Expr; right: Expr }
  | { type: "between"; operand: Expr; low: Expr; high: Expr; negated: boolean }
  | {
      type: "in";
      operand: Expr;
      list: Expr[] | null;
      query: SelectStmt | null;
      negated: boolean;
    }
  | { type: "like"; operand: Expr; pattern: Expr; negated: boolean }
  | { type: "isNull"; operand: Expr; negated: boolean }
  | { type: "exists"; query: SelectStmt }
  | { type: "subquery"; query: SelectStmt }
  | {
      type: "case";
      whens: { when: Expr; then: Expr }[];
      otherwise: Expr | null;
    }
  | { type: "call"; name: string; args: Expr[] }
  | {
      type: "aggregate";
      name: AggregateName;
      arg: Expr | null;
      distinct: boolean;
    }
  | { type: "sequence"; sequence: string; op: "NEXTVAL" | "CURRVAL" };

export type SelectItem =
  | { kind: "star"; table: string | null }
  | { kind: "expr"; expr: Expr; name: string; alias: string | null };

export interface JoinClause {
  kind: "from" | "inner" | "left" | "right" | "full" | "cross";
  table: string;
  alias: string; // lower-case; equals the table name when no alias is given
  on: Expr | null;
}

export interface SelectCore {
  distinct: boolean;
  columns: SelectItem[];
  from: JoinClause[];
  where: Expr | null;
  groupBy: Expr[];
  having: Expr | null;
}

export type SetOperator = "UNION" | "UNION ALL" | "INTERSECT" | "MINUS";

export interface SelectStmt extends SelectCore {
  kind: "select";
  compounds: { op: SetOperator; core: SelectCore }[];
  orderBy: { expr: Expr; desc: boolean; nullsFirst: boolean }[];
  fetchFirst: number | null;
}

export interface ColumnDef {
  name: string;
  type: string;
  size: number | null;
  scale: number | null;
  notNull: boolean;
  notNullName?: string;
  identity: { start: number; step: number; always: boolean } | null;
  default: string | null;
}

export type Constraint =
  | { kind: "primaryKey"; name: string; columns: string[] }
  | { kind: "unique"; name: string; columns: string[] }
  | { kind: "check"; name: string; check: string }
  | ForeignKey;

export interface ForeignKey {
  kind: "foreignKey";
  name: string;
  columns: string[];
  table: string;
  refColumns: string[]; // columns in the parent table; empty = "its primary key" (filled in by CREATE TABLE)
  onDelete: "NO ACTION" | "CASCADE" | "SET NULL";
}

export interface CreateTableStmt {
  kind: "createTable";
  name: string;
  columns: ColumnDef[];
  constraints: Constraint[];
}

export interface InsertStmt {
  kind: "insert";
  table: string;
  columns: string[] | null;
  rows: Expr[][] | null;
  query: SelectStmt | null;
}

export interface UpdateStmt {
  kind: "update";
  table: string;
  set: { column: string; value: Expr }[];
  where: Expr | null;
}

export interface DeleteStmt {
  kind: "delete";
  table: string;
  where: Expr | null;
}

export type Statement =
  | SelectStmt
  | CreateTableStmt
  | InsertStmt
  | UpdateStmt
  | DeleteStmt
  | { kind: "createSequence"; name: string; start: number; step: number }
  | { kind: "dropTable"; name: string; ifExists: boolean; cascade: boolean }
  | { kind: "dropSequence"; name: string; ifExists: boolean }
  | { kind: "truncate"; table: string }
  | { kind: "commit" }
  | { kind: "rollback"; savepoint: string | null }
  | { kind: "savepoint"; name: string }
  | { kind: "describe"; table: string };
