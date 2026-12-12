/**
 * STEP 2 output — the AST (Abstract Syntax Tree).
 * The parser turns tokens into these plain objects; the executor and the database walk them.
 *
 *   Price * 2 > 100   becomes
 *   { type: 'binary', op: '>',
 *     left:  { type: 'binary', op: '*', left: { type: 'column', name: 'price' }, right: { type: 'literal', value: 2 } },
 *     right: { type: 'literal', value: 100 } }
 */

/** A single cell value. Dates are stored as text ('2025-03-14'), so they also sort correctly as text. */
export type Value = number | string | boolean | null;

export type AggregateName = 'COUNT' | 'SUM' | 'AVG' | 'MIN' | 'MAX';

/** Anything that produces a value: 5, Price, Price * 2, UPPER(Fname), Price BETWEEN 50 AND 100 ... */
export type Expr =
  | { type: 'literal'; value: Value } // 5, 'Egypt', NULL
  | { type: 'column'; name: string } // price or b.price (always lower-case)
  | { type: 'unary'; op: '-' | 'NOT'; operand: Expr }
  | { type: 'binary'; op: string; left: Expr; right: Expr } // + - * / || = <> < > <= >= AND OR
  | { type: 'between'; operand: Expr; low: Expr; high: Expr; negated: boolean }
  | { type: 'in'; operand: Expr; list: Expr[] | null; query: SelectStmt | null; negated: boolean } // IN (1, 2) or IN (SELECT ...)
  | { type: 'like'; operand: Expr; pattern: Expr; negated: boolean }
  | { type: 'isNull'; operand: Expr; negated: boolean }
  | { type: 'exists'; query: SelectStmt }
  | { type: 'subquery'; query: SelectStmt } // (SELECT MAX(Price) FROM BOOK)
  | { type: 'case'; whens: { when: Expr; then: Expr }[]; otherwise: Expr | null }
  | { type: 'call'; name: string; args: Expr[] } // UPPER(Fname), SYSDATE
  | { type: 'aggregate'; name: AggregateName; arg: Expr | null; distinct: boolean } // arg is null for COUNT(*)
  | { type: 'sequence'; sequence: string; op: 'NEXTVAL' | 'CURRVAL' }; // my_seq.NEXTVAL

/** One entry of the SELECT list: either * / b.*, or an expression with an optional alias. */
export type SelectItem =
  | { kind: 'star'; table: string | null } // table is null for *, 'b' for b.*
  | { kind: 'expr'; expr: Expr; name: string; alias: string | null }; // name = the column header

export interface JoinClause {
  kind: 'from' | 'inner' | 'left' | 'right' | 'full' | 'cross';
  table: string;
  alias: string; // lower-case; equals the table name when no alias is given
  on: Expr | null;
}

/** One SELECT ... FROM ... WHERE ... GROUP BY ... HAVING block. */
export interface SelectCore {
  distinct: boolean;
  columns: SelectItem[];
  from: JoinClause[];
  where: Expr | null;
  groupBy: Expr[];
  having: Expr | null;
}

export type SetOperator = 'UNION' | 'UNION ALL' | 'INTERSECT' | 'MINUS';

/** A full query: one or more blocks joined by UNION / INTERSECT / MINUS, then ORDER BY and FETCH FIRST. */
export interface SelectStmt extends SelectCore {
  kind: 'select';
  compounds: { op: SetOperator; core: SelectCore }[];
  orderBy: { expr: Expr; desc: boolean; nullsFirst: boolean }[];
  fetchFirst: number | null;
}

export interface ColumnDef {
  name: string;
  type: string; // NUMBER, VARCHAR2, DATE ...
  size: number | null; // VARCHAR2(50) -> 50, NUMBER(6,2) -> 6
  scale: number | null; // NUMBER(6,2) -> 2
  notNull: boolean;
  notNullName?: string;
  identity: { start: number; step: number; always: boolean } | null; // GENERATED ... AS IDENTITY
  default: string | null; // SQL text of the DEFAULT expression, e.g. 'SYSDATE'
}

/**
 * CHECK conditions are kept as SQL text (not as a tree) so they can be saved in the JSON file
 * and shown in USER_CONSTRAINTS. They are parsed again when a row is checked.
 */
export type Constraint =
  | { kind: 'primaryKey'; name: string; columns: string[] }
  | { kind: 'unique'; name: string; columns: string[] }
  | { kind: 'check'; name: string; check: string }
  | ForeignKey;

export interface ForeignKey {
  kind: 'foreignKey';
  name: string;
  columns: string[]; // columns in this (child) table
  table: string; // the parent table
  refColumns: string[]; // columns in the parent table; empty = "its primary key" (filled in by CREATE TABLE)
  onDelete: 'NO ACTION' | 'CASCADE' | 'SET NULL';
}

export interface CreateTableStmt {
  kind: 'createTable';
  name: string;
  columns: ColumnDef[];
  constraints: Constraint[];
}

export interface InsertStmt {
  kind: 'insert';
  table: string;
  columns: string[] | null; // null = all columns, in table order
  rows: Expr[][] | null; // INSERT ... VALUES (...), (...)
  query: SelectStmt | null; // INSERT ... SELECT ...
}

export interface UpdateStmt {
  kind: 'update';
  table: string;
  set: { column: string; value: Expr }[];
  where: Expr | null;
}

export interface DeleteStmt {
  kind: 'delete';
  table: string;
  where: Expr | null;
}

export type Statement =
  | SelectStmt
  | CreateTableStmt
  | InsertStmt
  | UpdateStmt
  | DeleteStmt
  | { kind: 'createSequence'; name: string; start: number; step: number }
  | { kind: 'dropTable'; name: string; ifExists: boolean; cascade: boolean }
  | { kind: 'dropSequence'; name: string; ifExists: boolean }
  | { kind: 'truncate'; table: string }
  | { kind: 'commit' }
  | { kind: 'rollback'; savepoint: string | null }
  | { kind: 'savepoint'; name: string }
  | { kind: 'describe'; table: string };
