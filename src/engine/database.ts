/**
 * STEP 3b — DATABASE: storage, DDL, DML, constraints and transactions.
 *
 *   SQL text --lexer--> tokens --parser--> AST --Database.execute--> results
 *
 * Oracle behaviour reproduced here:
 *  - INSERT/UPDATE/DELETE stay *pending* until COMMIT; ROLLBACK undoes them (SAVEPOINT works too).
 *  - DDL (CREATE/DROP/TRUNCATE) commits automatically.
 *  - Each statement is all-or-nothing: if one row fails, the whole statement is undone.
 *  - Constraints: data types, NOT NULL, CHECK, PRIMARY KEY, UNIQUE, FOREIGN KEY (+ ON DELETE CASCADE / SET NULL).
 *  - DUAL and the data dictionary views USER_TABLES, USER_TAB_COLUMNS, USER_CONSTRAINTS, USER_CONS_COLUMNS, USER_SEQUENCES.
 *
 * How transactions work: the tables are plain JavaScript objects. A "snapshot" is a full copy of them
 * (made with JSON.stringify). COMMIT keeps a snapshot; ROLLBACK puts it back. Simple, and fine for small data.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { ColumnDef, CreateTableStmt, DeleteStmt, Expr, ForeignKey, InsertStmt, Statement, UpdateStmt, Value } from './ast.ts';
import { SqlError } from './errors.ts';
import { evaluate, qualify, runSelect, type Trace, type Catalog, type Context, type Row, type Table } from './executor.ts';
import { parseExpression, parseScript, sqlName } from './parser.ts';
import { convertForColumn, truth, typeKind } from './values.ts';

/** The result of one statement. Queries fill columns/rows; other statements only a message. */
interface Result {
  sql: string;
  columns: string[];
  rows: Value[][];
  message: string;
  error?: string;
  timeMs: number;
  trace?: Trace;
}

/** What a single statement returns before timing and error handling are added. */
type Output = { message: string; columns?: string[]; rows?: Value[][] };

interface Sequence {
  name: string;
  step: number;
  next: number;
  current: number | null; // CURRVAL: only defined after the first NEXTVAL
}

const lc = (s: string) => s.toLowerCase();
const DDL = new Set(['createTable', 'createSequence', 'dropTable', 'dropSequence', 'truncate']);
const DML = new Set(['insert', 'update', 'delete']);

export class Database implements Catalog {
  private tables = new Map<string, Table>(); // key: lower-case table name
  private sequences = new Map<string, Sequence>();
  private committed: string; // snapshot of the tables at the last COMMIT
  private savepoints = new Map<string, string>(); // savepoint name -> snapshot
  private nextConstraintId = 1; // unnamed constraints are called SYS_C000001, SYS_C000002, ... like Oracle does
  private parsedChecks = new Map<string, Expr>(); // SQL text of a CHECK/DEFAULT -> its parsed tree (parse once)
  private file: string | undefined;
  /** True while there are INSERT/UPDATE/DELETE changes that have not been committed yet. */
  pending = false;

  /** @param file JSON file to load from and save to. Leave it out for a database that lives only in memory. */
  constructor(file?: string) {
    this.file = file;
    if (file && fs.existsSync(file)) {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const t of saved.tables as Table[]) this.tables.set(lc(t.schema.name), t);
      for (const s of saved.sequences as Sequence[]) this.sequences.set(lc(s.name), { ...s, current: null });
      this.nextConstraintId = saved.nextConstraintId;
    }
    this.committed = this.snapshot();
  }

  /** Run a script of one or more statements. An error stops only its own statement; the rest still run. */
  execute(sql: string, trace = false): Result[] {
    sql = sql.replace(/\r\n?/g, '\n'); // Windows line endings -> \n
    let statements: { stmt: Statement; text: string }[];
    try {
      statements = parseScript(sql);
    } catch (e) {
      return [{ sql, columns: [], rows: [], message: '', error: errorText(e), timeMs: 0 }];
    }
    return statements.map(({ stmt, text }) => this.executeOne(stmt, text, trace ? [] : undefined));
  }

  private executeOne(stmt: Statement, sql: string, trace?: Trace): Result {
    const started = performance.now();
    const result: Result = { sql, columns: [], rows: [], message: '', timeMs: 0 };
    if (trace) result.trace = trace;
    const isDDL = DDL.has(stmt.kind), isDML = DML.has(stmt.kind);

    if (isDDL) this.commit(); // Oracle commits pending work before any DDL ...
    const before = isDDL || isDML ? this.snapshot() : null; // ... and keeps a copy to undo this statement if it fails
    try {
      const out = this.run(stmt, trace);
      result.message = out.message;
      result.columns = out.columns ?? [];
      result.rows = out.rows ?? [];
      if (isDDL) this.commit(); // ... and commits again after it
      if (isDML) this.pending = true;
      if (stmt.kind !== 'select') {
        const stage = stmt.kind.replace(/[A-Z]/g, ' $&').toUpperCase();
        trace?.push({ stage, detail: out.message });
        if (isDML) trace?.push({ stage: 'PENDING', detail: 'Waiting for COMMIT or ROLLBACK' });
        if (isDDL) trace?.push({ stage: 'COMMIT', detail: 'Schema changes saved automatically' });
      }
    } catch (e) {
      if (before) this.restore(before); // statement-level rollback: undo the half-done statement
      result.error = errorText(e);
      if (before) trace?.push({ stage: 'ROLLBACK', detail: 'Undid this statement' });
    }
    result.timeMs = performance.now() - started;
    return result;
  }

  /** Current table definitions, row counts and column metadata. */
  schema() {
    return [...this.tables.values()].map((t) => ({
      name: t.schema.name,
      sql: createTableSql(t.schema),
      selectSql: `SELECT * FROM ${sqlName(t.schema.name)};`,
      rows: t.rows.length,
      columns: t.schema.columns.map((c) => ({
        name: c.name,
        type: typeText(c),
        pk: t.schema.constraints.some((k) => k.kind === 'primaryKey' && hasName(k.columns, c.name)),
        fk: foreignKeys(t).find((fk) => hasName(fk.columns, c.name))?.table ?? null,
      })),
    }));
  }

  // ───────────────────────── transactions & saving ─────────────────────────
  /** A full copy of all tables, as text. */
  private snapshot(): string {
    return JSON.stringify([...this.tables.values()]);
  }
  private restore(snapshot: string): void {
    const tables = JSON.parse(snapshot) as Table[];
    this.tables = new Map(tables.map((t) => [lc(t.schema.name), t]));
  }
  private commit(): void {
    this.committed = this.snapshot();
    this.savepoints.clear();
    this.pending = false;
    this.save();
  }
  private rollback(savepoint: string | null): void {
    if (savepoint === null) {
      this.restore(this.committed);
      this.savepoints.clear();
      this.pending = false;
      return;
    }
    const snapshot = this.savepoints.get(lc(savepoint));
    if (!snapshot) throw new SqlError(`ORA-01086: savepoint '${savepoint.toUpperCase()}' never established`);
    this.restore(snapshot);
  }
  /** Write the committed data to the JSON file. */
  private save(): void {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const data = { tables: JSON.parse(this.committed), sequences: [...this.sequences.values()], nextConstraintId: this.nextConstraintId };
    const tmp = this.file + '.tmp'; // write a temp file, then rename: a crash never leaves a half-written file
    fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
    fs.renameSync(tmp, this.file);
  }

  // ───────────────────────── one statement ─────────────────────────
  private run(stmt: Statement, trace?: Trace): Output {
    switch (stmt.kind) {
      case 'select': {
        const { columns, rows } = runSelect(stmt, this, null, trace);
        return { columns, rows, message: `${plural(rows.length, 'row')} selected.` };
      }
      case 'createTable': return this.createTable(stmt);
      case 'dropTable': return this.dropTable(stmt.name, stmt.ifExists, stmt.cascade);
      case 'truncate': return this.truncate(stmt.table);
      case 'createSequence':
        if (this.sequences.has(lc(stmt.name))) throw new SqlError('ORA-00955: name is already used by an existing object');
        this.sequences.set(lc(stmt.name), { name: stmt.name, step: stmt.step, next: stmt.start, current: null });
        return { message: 'Sequence created.' };
      case 'dropSequence':
        if (!this.sequences.delete(lc(stmt.name)) && !stmt.ifExists) throw new SqlError('ORA-02289: sequence does not exist');
        return { message: 'Sequence dropped.' };
      case 'insert': return this.insert(stmt);
      case 'update': return this.update(stmt);
      case 'delete': return this.delete(stmt);
      case 'commit':
        this.commit();
        return { message: 'Commit complete.' };
      case 'rollback':
        this.rollback(stmt.savepoint);
        return { message: 'Rollback complete.' };
      case 'savepoint':
        this.savepoints.set(lc(stmt.name), this.snapshot());
        return { message: 'Savepoint created.' };
      case 'describe': return this.describe(stmt.table);
    }
  }

  // ───────────────────────── finding things ─────────────────────────
  /** Find a table for reading: a user table, DUAL, or a data dictionary view. */
  table(name: string): Table {
    const t = this.tables.get(lc(name)) ?? this.systemView(lc(name));
    if (!t) throw new SqlError(`ORA-00942: table or view does not exist: ${name.toUpperCase()}`);
    return t;
  }

  /** Find a table for changing: only user tables (DUAL and the dictionary views are read-only). */
  private userTable(name: string): Table {
    const t = this.tables.get(lc(name));
    if (t) return t;
    this.table(name); // throws ORA-00942 if the name does not exist at all
    throw new SqlError(`ORA-01031: insufficient privileges — ${name.toUpperCase()} is read-only`);
  }

  private column(t: Table, name: string): ColumnDef {
    const c = t.schema.columns.find((c) => lc(c.name) === lc(name));
    if (!c) throw new SqlError(`ORA-00904: "${name.toUpperCase()}": invalid identifier`);
    return c;
  }

  /** my_seq.NEXTVAL / my_seq.CURRVAL. Like Oracle, ROLLBACK does not give sequence numbers back. */
  sequence(name: string, op: 'NEXTVAL' | 'CURRVAL'): number {
    const seq = this.sequences.get(lc(name));
    if (!seq) throw new SqlError(`ORA-02289: sequence does not exist: ${name.toUpperCase()}`);
    if (op === 'NEXTVAL') {
      seq.current = seq.next;
      seq.next += seq.step;
    }
    if (seq.current === null) throw new SqlError(`ORA-08002: sequence ${name.toUpperCase()}.CURRVAL is not yet defined in this session`);
    return seq.current;
  }

  /** CHECK conditions and DEFAULT values are stored as SQL text; parse each one only once. */
  private parsed(sql: string): Expr {
    let e = this.parsedChecks.get(sql);
    if (!e) {
      e = parseExpression(sql);
      this.parsedChecks.set(sql, e);
    }
    return e;
  }

  /** A context with no row: for INSERT ... VALUES and DEFAULT values. */
  private emptyContext(): Context {
    return { db: this, sources: [], row: {}, group: null, outer: null };
  }

  /** A context with one row of one table: for WHERE in UPDATE/DELETE and for CHECK constraints. */
  private rowContext(t: Table, row: Row): Context {
    const alias = lc(t.schema.name);
    return { db: this, sources: [{ alias, table: t }], row: qualify(alias, row), group: null, outer: null };
  }

  // ───────────────────────── DDL: CREATE / DROP / TRUNCATE / DESC ─────────────────────────
  private createTable(s: CreateTableStmt): Output {
    if (this.tables.has(lc(s.name)) || this.systemView(lc(s.name))) throw new SqlError('ORA-00955: name is already used by an existing object');
    const t: Table = { schema: s, rows: [], nextId: null };

    // Columns
    const seen = new Set<string>();
    for (const c of s.columns) {
      if (seen.has(lc(c.name))) throw new SqlError('ORA-00957: duplicate column name');
      seen.add(lc(c.name));
      if (typeKind(c.type) === 'text' && c.size === null) {
        if (c.type === 'CHAR' || c.type === 'NCHAR') c.size = 1; // CHAR without a size means CHAR(1)
        else if (c.type !== 'CLOB') throw new SqlError(`ORA-00906: missing left parenthesis (${c.type} needs a size)`);
      }
      if (c.identity) {
        if (typeKind(c.type) !== 'number') throw new SqlError('ORA-30675: identity column must be a numeric type');
        if (t.nextId !== null) throw new SqlError('ORA-30669: table can have only one identity column');
        t.nextId = c.identity.start;
        c.notNull = true;
      }
    }

    // Constraints
    if (s.constraints.filter((k) => k.kind === 'primaryKey').length > 1) throw new SqlError('ORA-02260: table can have only one primary key');
    for (const k of s.constraints) {
      if (!k.name) k.name = `SYS_C${String(this.nextConstraintId++).padStart(6, '0')}`;
      switch (k.kind) {
        case 'primaryKey':
          for (const c of k.columns) this.column(t, c).notNull = true; // a primary key is never NULL
          break;
        case 'unique':
          for (const c of k.columns) this.column(t, c); // just checks that the columns exist
          break;
        case 'check':
          evaluate(this.parsed(k.check), this.rowContext(t, {})); // fails now if the condition names an unknown column
          break;
        case 'foreignKey': {
          for (const c of k.columns) this.column(t, c);
          const parent = lc(k.table) === lc(s.name) ? t : this.userTable(k.table);
          if (k.refColumns.length === 0) k.refColumns = primaryKey(parent); // REFERENCES t  means  t's primary key
          for (const c of k.refColumns) this.column(parent, c);
          if (k.refColumns.length !== k.columns.length || !isKey(parent, k.refColumns))
            throw new SqlError(`ORA-02270: no matching unique or primary key for this column-list in ${k.table.toUpperCase()}`);
          break;
        }
      }
    }
    this.tables.set(lc(s.name), t);
    return { message: 'Table created.' };
  }

  private dropTable(name: string, ifExists: boolean, cascade: boolean): Output {
    const t = this.tables.get(lc(name));
    if (!t) {
      if (ifExists) return { message: 'Table dropped.' };
      this.userTable(name); // throws the right error
    }
    for (const { child, fk } of this.referencing(t!)) {
      if (child === t) continue; // a table that points at itself is fine
      if (!cascade) throw new SqlError(`ORA-02449: unique/primary keys in table referenced by foreign keys (${fk.name} on ${child.schema.name.toUpperCase()})`);
      child.schema.constraints = child.schema.constraints.filter((k) => k !== fk); // CASCADE CONSTRAINTS removes them
    }
    this.tables.delete(lc(name));
    return { message: 'Table dropped.' };
  }

  private truncate(name: string): Output {
    const t = this.userTable(name);
    const child = this.referencing(t).find((r) => r.child !== t);
    if (child) throw new SqlError(`ORA-02266: unique/primary keys in table referenced by enabled foreign keys (${child.fk.name})`);
    t.rows = [];
    return { message: 'Table truncated.' };
  }

  /** SQL*Plus style DESCRIBE, plus a column listing the constraints. */
  private describe(name: string): Output {
    const t = this.table(name);
    const rows: Value[][] = t.schema.columns.map((c) => {
      const notes: string[] = [];
      for (const k of t.schema.constraints) {
        if (k.kind === 'check' || !hasName(k.columns, c.name)) continue;
        if (k.kind === 'primaryKey') notes.push('PRIMARY KEY');
        if (k.kind === 'unique') notes.push('UNIQUE');
        if (k.kind === 'foreignKey') notes.push(`FK -> ${k.table.toUpperCase()}`);
      }
      if (c.identity) notes.push(`IDENTITY (START WITH ${c.identity.start} INCREMENT BY ${c.identity.step})`);
      if (c.default) notes.push(`DEFAULT ${c.default}`);
      return [c.name.toUpperCase(), c.notNull ? 'NOT NULL' : '', typeText(c), notes.join(', ')];
    });
    for (const k of t.schema.constraints) if (k.kind === 'check') rows.push(['', '', '', `CHECK ${k.name}: ${k.check}`]);
    return { columns: ['Name', 'Null?', 'Type', 'Constraints'], rows, message: `${t.rows.length} rows in ${name.toUpperCase()}.` };
  }

  // ───────────────────────── DML: INSERT / UPDATE / DELETE ─────────────────────────
  private insert(s: InsertStmt): Output {
    const t = this.userTable(s.table);
    const targetColumns = s.columns ? s.columns.map((n) => this.column(t, n)) : t.schema.columns;
    const valueRows: Value[][] = s.query
      ? runSelect(s.query, this).rows
      : s.rows!.map((exprs) => exprs.map((e) => evaluate(e, this.emptyContext())));

    for (const values of valueRows) {
      if (values.length < targetColumns.length) throw new SqlError('ORA-00947: not enough values');
      if (values.length > targetColumns.length) throw new SqlError('ORA-00913: too many values');
      const row: Row = {};
      for (const c of t.schema.columns) {
        const i = targetColumns.indexOf(c);
        let value: Value;
        if (i >= 0) {
          value = values[i];
          if (c.identity?.always && value !== null)
            throw new SqlError(`ORA-32795: cannot insert into a generated always identity column (${c.name.toUpperCase()})`);
        } else value = c.default ? evaluate(this.parsed(c.default), this.emptyContext()) : null; // column not given
        if (c.identity && value === null) { // generate the next identity value
          value = t.nextId;
          t.nextId! += c.identity.step;
        }
        row[lc(c.name)] = value;
      }
      t.rows.push(this.checkRow(t, row));
    }
    this.checkKeys(t);
    return { message: `${plural(valueRows.length, 'row')} created.` };
  }

  private update(s: UpdateStmt): Output {
    const t = this.userTable(s.table);
    const changes = s.set.map((x) => ({ column: this.column(t, x.column), value: x.value }));
    let count = 0;
    t.rows = t.rows.map((row) => {
      const context = this.rowContext(t, row);
      if (s.where && truth(evaluate(s.where, context)) !== true) return row; // not matched: unchanged
      count++;
      const updated = { ...row };
      for (const { column, value } of changes) {
        if (column.identity?.always) throw new SqlError(`ORA-32796: cannot update a generated always identity column (${column.name.toUpperCase()})`);
        updated[lc(column.name)] = evaluate(value, context); // every SET sees the *old* values of the row
      }
      return this.checkRow(t, updated);
    });
    this.checkKeys(t);
    return { message: `${plural(count, 'row')} updated.` };
  }

  private delete(s: DeleteStmt): Output {
    const t = this.userTable(s.table);
    const before = t.rows.length;
    const where = s.where;
    t.rows = where ? t.rows.filter((row) => truth(evaluate(where, this.rowContext(t, row))) !== true) : [];
    this.applyDeleteRules(t);
    this.checkKeys(t);
    return { message: `${plural(before - t.rows.length, 'row')} deleted.` };
  }

  /** After parent rows are deleted: ON DELETE CASCADE deletes their child rows, ON DELETE SET NULL clears the link. */
  private applyDeleteRules(parent: Table): void {
    for (const { child, fk } of this.referencing(parent)) {
      if (fk.onDelete === 'NO ACTION') continue; // checkKeys will report ORA-02292 if a child is left behind
      const isOrphan = orphanTest(fk, parent);
      if (fk.onDelete === 'CASCADE') {
        const before = child.rows.length;
        child.rows = child.rows.filter((r) => !isOrphan(r));
        if (child.rows.length !== before) this.applyDeleteRules(child); // their children too (grandchildren)
      } else {
        const cleared = Object.fromEntries(fk.columns.map((c) => [lc(c), null]));
        child.rows = child.rows.map((r) => (isOrphan(r) ? this.checkRow(child, { ...r, ...cleared }) : r));
      }
    }
  }

  // ───────────────────────── constraints ─────────────────────────
  /** Rules for one row: data type and size, NOT NULL, CHECK. Returns the row with converted values. */
  private checkRow(t: Table, row: Row): Row {
    const tableName = t.schema.name.toUpperCase();
    for (const c of t.schema.columns) {
      const key = lc(c.name);
      row[key] = convertForColumn(row[key] ?? null, c, tableName); // e.g. '12' -> 12, rounds NUMBER(6,2), checks VARCHAR2 length
      if (row[key] === null && c.notNull) throw new SqlError(`ORA-01400: cannot insert NULL into (${tableName}.${c.name.toUpperCase()})`);
    }
    for (const k of t.schema.constraints) {
      // A CHECK fails only when it is definitely FALSE. NULL (unknown) passes, as in Oracle.
      if (k.kind === 'check' && truth(evaluate(this.parsed(k.check), this.rowContext(t, row))) === false)
        throw new SqlError(`ORA-02290: check constraint (${k.name}) violated — ${k.check}`);
    }
    return row;
  }

  /** Rules across the whole table after a change: PRIMARY KEY / UNIQUE, and FOREIGN KEYs in both directions. */
  private checkKeys(t: Table): void {
    // No two rows may have the same primary key / unique value
    for (const k of t.schema.constraints) {
      if (k.kind !== 'primaryKey' && k.kind !== 'unique') continue;
      const seen = new Set<string>();
      for (const row of t.rows) {
        const key = keyOf(row, k.columns);
        if (key === null) continue;
        if (seen.has(key)) throw new SqlError(`ORA-00001: unique constraint (${k.name}) violated — duplicate ${describeKey(row, k.columns)}`);
        seen.add(key);
      }
    }
    // As a child: every foreign key value must exist in the parent table
    for (const fk of foreignKeys(t)) {
      const bad = t.rows.find(orphanTest(fk, this.table(fk.table)));
      if (bad) throw new SqlError(`ORA-02291: integrity constraint (${fk.name}) violated - parent key not found: ${describeKey(bad, fk.columns)}`);
    }
    // As a parent: no row in another table may still point at a row that is gone
    for (const { child, fk } of this.referencing(t)) {
      if (child === t) continue;
      if (child.rows.some(orphanTest(fk, t)))
        throw new SqlError(`ORA-02292: integrity constraint (${fk.name}) violated - child record found in ${child.schema.name.toUpperCase()}`);
    }
  }

  /** Every foreign key, in any table, that points at this table. */
  private referencing(parent: Table): { child: Table; fk: ForeignKey }[] {
    const result: { child: Table; fk: ForeignKey }[] = [];
    for (const child of this.tables.values())
      for (const fk of foreignKeys(child)) if (lc(fk.table) === lc(parent.schema.name)) result.push({ child, fk });
    return result;
  }

  // ───────────────────────── DUAL and the data dictionary ─────────────────────────
  /** Read-only tables built on the fly from the current schema. */
  private systemView(name: string): Table | null {
    const user = [...this.tables.values()];
    const up = (s: string) => s.toUpperCase();
    switch (name) {
      case 'dual':
        return view(name, ['DUMMY'], [['X']]);
      case 'user_tables':
        return view(name, ['TABLE_NAME', 'NUM_ROWS'], user.map((t) => [up(t.schema.name), t.rows.length]));
      case 'user_tab_columns':
        return view(name, ['TABLE_NAME', 'COLUMN_ID', 'COLUMN_NAME', 'DATA_TYPE', 'DATA_LENGTH', 'NULLABLE'],
          user.flatMap((t) => t.schema.columns.map((c, i) => [up(t.schema.name), i + 1, up(c.name), c.type, c.size, c.notNull ? 'N' : 'Y'])));
      case 'user_constraints':
        return view(name, ['CONSTRAINT_NAME', 'CONSTRAINT_TYPE', 'TABLE_NAME', 'SEARCH_CONDITION', 'R_TABLE_NAME', 'DELETE_RULE'],
          user.flatMap((t) => t.schema.constraints.map((k) => [
            up(k.name),
            ORACLE_CONSTRAINT_TYPE[k.kind],
            up(t.schema.name),
            k.kind === 'check' ? k.check : null,
            k.kind === 'foreignKey' ? up(k.table) : null,
            k.kind === 'foreignKey' ? k.onDelete : null,
          ])));
      case 'user_cons_columns':
        return view(name, ['CONSTRAINT_NAME', 'TABLE_NAME', 'COLUMN_NAME', 'POSITION'],
          user.flatMap((t) => t.schema.constraints.flatMap((k) =>
            k.kind === 'check' ? [] : k.columns.map((c, i) => [up(k.name), up(t.schema.name), up(c), i + 1]))));
      case 'user_sequences':
        return view(name, ['SEQUENCE_NAME', 'INCREMENT_BY', 'LAST_NUMBER'],
          [...this.sequences.values()].map((s) => [up(s.name), s.step, s.next]));
      default:
        return null;
    }
  }
}

// ───────────────────────── helpers ─────────────────────────
/** The one-letter codes Oracle shows in USER_CONSTRAINTS.CONSTRAINT_TYPE. */
const ORACLE_CONSTRAINT_TYPE = { primaryKey: 'P', unique: 'U', check: 'C', foreignKey: 'R' } as const;

/** Build a read-only table from column names and rows of values. */
function view(name: string, columns: string[], rows: Value[][]): Table {
  return {
    schema: {
      kind: 'createTable', name, constraints: [],
      columns: columns.map((c) => ({ name: c, type: 'VARCHAR2', size: null, scale: null, notNull: false, identity: null, default: null })),
    },
    rows: rows.map((values) => Object.fromEntries(columns.map((c, i) => [lc(c), values[i]]))),
    nextId: null,
  };
}

function errorText(e: unknown): string {
  if (e instanceof SqlError) return e.message;
  if (e instanceof Error) return `Internal error: ${e.message}`;
  return String(e);
}

/** 1 -> "1 row", 3 -> "3 rows" */
function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** NUMBER(6,2), VARCHAR2(50), DATE */
function typeText(c: ColumnDef): string {
  if (c.size === null) return c.type;
  return c.scale !== null ? `${c.type}(${c.size},${c.scale})` : `${c.type}(${c.size})`;
}

/** Rebuild the definition from the live catalog, including changes made by CASCADE CONSTRAINTS. */
function createTableSql(table: CreateTableStmt): string {
  const definitions = table.columns.map(c => {
    let sql = `${sqlName(c.name)} ${typeText(c)}`;
    if (c.identity) {
      const { always, start, step } = c.identity;
      sql += ` GENERATED ${always ? 'ALWAYS' : 'BY DEFAULT'} AS IDENTITY (START WITH ${start} INCREMENT BY ${step})`;
    }
    if (c.default !== null) sql += ` DEFAULT ${c.default}`;
    if (c.notNullName) sql += ` CONSTRAINT ${sqlName(c.notNullName)}`;
    if (c.notNull && (!c.identity || c.notNullName)) sql += ' NOT NULL';
    return sql;
  });
  const names = (columns: string[]) => '(' + columns.map(sqlName).join(', ') + ')';
  for (const key of table.constraints) {
    let sql = `CONSTRAINT ${sqlName(key.name)} `;
    switch (key.kind) {
      case 'primaryKey': sql += 'PRIMARY KEY ' + names(key.columns); break;
      case 'unique': sql += 'UNIQUE ' + names(key.columns); break;
      case 'check': sql += `CHECK (${key.check})`; break;
      case 'foreignKey':
        sql += `FOREIGN KEY ${names(key.columns)} REFERENCES ${sqlName(key.table)} ${names(key.refColumns)}`;
        if (key.onDelete !== 'NO ACTION') sql += ' ON DELETE ' + key.onDelete;
        break;
    }
    definitions.push(sql);
  }
  return `CREATE TABLE ${sqlName(table.name)} (\n  ${definitions.join(',\n  ')}\n);`;
}

/** Does this list of column names contain this name (ignoring case)? */
function hasName(names: string[], name: string): boolean {
  return names.some((n) => lc(n) === lc(name));
}

function foreignKeys(t: Table): ForeignKey[] {
  return t.schema.constraints.filter((k) => k.kind === 'foreignKey');
}

function primaryKey(t: Table): string[] {
  for (const k of t.schema.constraints) if (k.kind === 'primaryKey') return k.columns;
  throw new SqlError(`ORA-02268: referenced table ${t.schema.name.toUpperCase()} does not have a primary key`);
}

/** Are these columns exactly the primary key or a UNIQUE key of the table? (A foreign key must point at one.) */
function isKey(t: Table, columns: string[]): boolean {
  return t.schema.constraints.some((k) =>
    (k.kind === 'primaryKey' || k.kind === 'unique') && k.columns.length === columns.length && k.columns.every((c) => hasName(columns, c)));
}

/**
 * The key of a row as one string, so keys can be compared and put in a Set: {catid: 210} -> '[210]'.
 * Null if any part is NULL: NULLs never count as duplicates and never need a parent.
 */
function keyOf(row: Row, columns: string[]): string | null {
  const parts = columns.map((c) => row[lc(c)] ?? null);
  return parts.includes(null) ? null : JSON.stringify(parts);
}

/** Returns a test: "does this child row point at a parent row that does not exist?" */
function orphanTest(fk: ForeignKey, parent: Table): (child: Row) => boolean {
  const parentKeys = new Set(parent.rows.map((r) => keyOf(r, fk.refColumns)));
  return (child) => {
    const key = keyOf(child, fk.columns);
    return key !== null && !parentKeys.has(key);
  };
}

function describeKey(row: Row, columns: string[]): string {
  return columns.map((c) => `${c.toUpperCase()}=${JSON.stringify(row[lc(c)])}`).join(', ');
}
