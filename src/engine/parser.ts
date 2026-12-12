/**
 * STEP 2 — PARSER
 * A hand-written "recursive-descent" parser: one method per grammar rule.
 * It reads the tokens from the lexer from left to right and builds the AST described in ast.ts.
 *
 * Example: statement() sees the word SELECT and calls select(), which calls selectCore(),
 * which calls expr() for every column, and so on.
 *
 * Expression precedence, from lowest to highest (each level calls the next one):
 *   OR -> AND -> NOT -> comparison (= < > IN BETWEEN LIKE IS) -> + - || -> * / -> unary minus -> primary
 * That is why  1 + 2 * 3  is read as  1 + (2 * 3).
 */
import type {
  AggregateName, ColumnDef, Constraint, CreateTableStmt, Expr, ForeignKey, JoinClause, SelectCore, SelectItem,
  SelectStmt, SetOperator, Statement,
} from './ast.ts';
import { SqlError } from './errors.ts';
import { tokenize, type Token } from './lexer.ts';

/** Keywords that can never be an alias. (In "SELECT Price p FROM", p is an alias; in "SELECT Price FROM", FROM is not.) */
const RESERVED = new Set(
  ('SELECT FROM WHERE GROUP BY HAVING ORDER FETCH JOIN INNER LEFT RIGHT FULL OUTER CROSS ON AND OR NOT AS IN IS ' +
    'NULL LIKE BETWEEN UNION INTERSECT MINUS ASC DESC NULLS CASE WHEN THEN ELSE END DISTINCT EXISTS VALUES SET INTO ' +
    'INSERT UPDATE DELETE CREATE DROP TABLE PRIMARY FOREIGN KEY REFERENCES UNIQUE CHECK DEFAULT CONSTRAINT').split(' '),
);

/** Write a stored name back into SQL, quoting names like "Order Details" or "SELECT". */
export function sqlName(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_$#]*$/.test(name) && !RESERVED.has(name.toUpperCase()) ? name : `"${name}"`;
}

const AGGREGATES = new Set(['COUNT', 'SUM', 'AVG', 'MIN', 'MAX']);
/** Oracle functions that are written without parentheses. */
const NO_PAREN_FUNCTIONS = new Set(['SYSDATE', 'SYSTIMESTAMP', 'CURRENT_DATE', 'CURRENT_TIMESTAMP']);

/** Parse a script: statements separated by ';' (or a line with just '/', as in SQL*Plus). */
export function parseScript(sql: string, tokens?: Token[]): { stmt: Statement; text: string }[] {
  const p = new Parser(sql, tokens);
  const out: { stmt: Statement; text: string }[] = [];
  for (;;) {
    while (p.acceptSymbol(';', '/')); // skip empty statements
    if (p.atEnd()) return out;
    const start = p.peek().start;
    const stmt = p.statement();
    out.push({ stmt, text: sql.slice(start, p.previousEnd()).trim() });
    if (!p.atEnd() && !p.isSymbol(';') && !p.isSymbol('/')) p.fail('ORA-00933: SQL command not properly ended');
  }
}

/** Parse one standalone expression (used for stored CHECK conditions and DEFAULT values). */
export function parseExpression(sql: string): Expr {
  const p = new Parser(sql);
  const e = p.expr();
  if (!p.atEnd()) p.fail('Unexpected text after expression');
  return e;
}

class Parser {
  private sql: string;
  private tokens: Token[];
  private pos = 0; // index of the next token to read

  constructor(sql: string, tokens = tokenize(sql)) {
    this.sql = sql;
    this.tokens = tokens;
  }

  // ───────────── token helpers ─────────────
  /** Look at a token without consuming it (offset 1 = the one after next). */
  peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }
  atEnd(): boolean {
    return this.peek().kind === 'eof';
  }
  /** Character position where the last consumed token ended (used to cut out SQL text). */
  previousEnd(): number {
    return this.tokens[this.pos - 1]?.end ?? 0;
  }
  private next(): Token {
    return this.tokens[this.pos++];
  }
  isSymbol(symbol: string, offset = 0): boolean {
    const t = this.peek(offset);
    return t.kind === 'symbol' && t.value === symbol;
  }
  /** True if the token is this keyword (case-insensitive, and not a "quoted" name). */
  private isWord(word: string, offset = 0): boolean {
    const t = this.peek(offset);
    return t.kind === 'word' && !t.quoted && String(t.value).toUpperCase() === word;
  }
  /** If the next token is one of these symbols, consume it and return it; otherwise return null. */
  acceptSymbol(...symbols: string[]): string | null {
    const found = symbols.find((s) => this.isSymbol(s));
    if (found) this.pos++;
    return found ?? null;
  }
  /** If the next tokens are exactly these keywords, consume them all. acceptWord('PRIMARY', 'KEY') */
  private acceptWord(...words: string[]): boolean {
    if (!words.every((w, k) => this.isWord(w, k))) return false;
    this.pos += words.length;
    return true;
  }
  private expect(symbol: string): void {
    if (!this.acceptSymbol(symbol)) this.fail(symbol === ')' ? 'ORA-00907: missing right parenthesis' : `Expected '${symbol}'`);
  }
  private expectWord(...words: string[]): void {
    if (!this.acceptWord(...words)) this.fail(`Expected ${words.join(' ')}`);
  }
  fail(message: string): never {
    const t = this.peek();
    const near = t.kind === 'eof' ? 'end of input' : `'${this.sql.slice(t.start, t.end)}'`;
    throw new SqlError(`${message} near ${near}`);
  }
  /** A word that can be a name: any "quoted" word, or a word that is not a reserved keyword. */
  private isName(): boolean {
    const t = this.peek();
    return t.kind === 'word' && (t.quoted || !RESERVED.has(String(t.value).toUpperCase()));
  }
  /** Read a table / column / alias name, in its original spelling. */
  private ident(what = 'a name'): string {
    if (!this.isName()) this.fail(`ORA-00904: expected ${what}`);
    return String(this.next().value);
  }
  private number(): number {
    const negative = this.acceptSymbol('-') !== null;
    if (this.peek().kind !== 'number') this.fail('Expected a number');
    const n = this.next().value as number;
    return negative ? -n : n;
  }
  /** ( a, b, c ) */
  private nameList(): string[] {
    this.expect('(');
    const names = [this.ident('a column name')];
    while (this.acceptSymbol(',')) names.push(this.ident('a column name'));
    this.expect(')');
    return names;
  }
  /** Parse an expression but return its SQL text instead of the tree (CHECK and DEFAULT are stored as text). */
  private expressionText(parse: () => Expr): string {
    const start = this.peek().start;
    parse(); // checks the syntax now, so a typo is reported at CREATE TABLE time
    return this.sql.slice(start, this.previousEnd());
  }

  // ───────────── statements ─────────────
  statement(): Statement {
    if (this.isWord('SELECT') || this.isSymbol('(')) return this.select();
    if (this.acceptWord('INSERT')) return this.insert();
    if (this.acceptWord('UPDATE')) return this.update();
    if (this.acceptWord('DELETE')) return this.delete();
    if (this.acceptWord('CREATE', 'TABLE')) return this.createTable();
    if (this.acceptWord('CREATE', 'SEQUENCE')) return this.createSequence();
    if (this.acceptWord('DROP', 'TABLE')) {
      const ifExists = this.acceptWord('IF', 'EXISTS');
      const name = this.ident('a table name');
      const cascade = this.acceptWord('CASCADE', 'CONSTRAINTS');
      this.acceptWord('PURGE'); // allowed, no effect
      return { kind: 'dropTable', name, ifExists, cascade };
    }
    if (this.acceptWord('DROP', 'SEQUENCE')) {
      const ifExists = this.acceptWord('IF', 'EXISTS');
      return { kind: 'dropSequence', name: this.ident('a sequence name'), ifExists };
    }
    if (this.acceptWord('TRUNCATE', 'TABLE')) return { kind: 'truncate', table: this.ident('a table name') };
    if (this.acceptWord('COMMIT')) {
      this.acceptWord('WORK');
      return { kind: 'commit' };
    }
    if (this.acceptWord('ROLLBACK')) {
      this.acceptWord('WORK');
      if (!this.acceptWord('TO')) return { kind: 'rollback', savepoint: null };
      this.acceptWord('SAVEPOINT');
      return { kind: 'rollback', savepoint: this.ident('a savepoint name') };
    }
    if (this.acceptWord('SAVEPOINT')) return { kind: 'savepoint', name: this.ident('a savepoint name') };
    if (this.acceptWord('DESCRIBE') || this.acceptWord('DESC')) return { kind: 'describe', table: this.ident('a table name') };
    this.fail('ORA-00900: invalid SQL statement');
  }

  /** CREATE TABLE name ( column definitions and table constraints, separated by commas ) */
  private createTable(): CreateTableStmt {
    const stmt: CreateTableStmt = { kind: 'createTable', name: this.ident('a table name'), columns: [], constraints: [] };
    this.expect('(');
    do {
      const name = this.acceptWord('CONSTRAINT') ? this.ident('a constraint name') : '';
      const constraint = this.tableConstraint(name);
      if (constraint) stmt.constraints.push(constraint);
      else if (name) this.fail('Expected PRIMARY KEY, UNIQUE, CHECK or FOREIGN KEY');
      else stmt.columns.push(this.columnDef(stmt));
    } while (this.acceptSymbol(','));
    this.expect(')');
    return stmt;
  }

  /** PRIMARY KEY (a, b) | UNIQUE (a) | CHECK (condition) | FOREIGN KEY (a) REFERENCES t (b). Null if none of these. */
  private tableConstraint(name: string): Constraint | null {
    if (this.acceptWord('PRIMARY', 'KEY')) return { kind: 'primaryKey', name, columns: this.nameList() };
    if (this.acceptWord('UNIQUE')) return { kind: 'unique', name, columns: this.nameList() };
    if (this.acceptWord('CHECK')) return { kind: 'check', name, check: this.checkCondition() };
    if (this.acceptWord('FOREIGN', 'KEY')) {
      const columns = this.nameList();
      this.expectWord('REFERENCES');
      return this.references(name, columns);
    }
    return null;
  }

  /** ( condition ) of a CHECK constraint, returned as SQL text. */
  private checkCondition(): string {
    this.expect('(');
    const text = this.expressionText(() => this.expr());
    this.expect(')');
    return text;
  }

  /** The part after REFERENCES:  table [(columns)] [ON DELETE CASCADE | ON DELETE SET NULL] */
  private references(name: string, columns: string[]): ForeignKey {
    const table = this.ident('a table name');
    const refColumns = this.isSymbol('(') ? this.nameList() : []; // empty = the parent's primary key
    let onDelete: ForeignKey['onDelete'] = 'NO ACTION';
    if (this.acceptWord('ON', 'DELETE', 'CASCADE')) onDelete = 'CASCADE';
    else if (this.acceptWord('ON', 'DELETE', 'SET', 'NULL')) onDelete = 'SET NULL';
    return { kind: 'foreignKey', name, columns, table, refColumns, onDelete };
  }

  /** name TYPE[(size[, scale])] followed by any number of column options (NOT NULL, PRIMARY KEY, DEFAULT ...). */
  private columnDef(table: CreateTableStmt): ColumnDef {
    const col: ColumnDef = {
      name: this.ident('a column name'), type: '', size: null, scale: null, notNull: false, identity: null, default: null,
    };
    col.type = this.ident('a data type').toUpperCase();
    if (this.acceptSymbol('(')) { // VARCHAR2(50)  NUMBER(6, 2)  VARCHAR2(50 CHAR)
      col.size = this.number();
      if (!this.acceptWord('BYTE')) this.acceptWord('CHAR');
      if (this.acceptSymbol(',')) col.scale = this.number();
      this.expect(')');
    }
    // Column options, in any order, until we reach something that is not an option
    for (;;) {
      const name = this.acceptWord('CONSTRAINT') ? this.ident('a constraint name') : '';
      if (this.acceptWord('PRIMARY', 'KEY')) table.constraints.push({ kind: 'primaryKey', name, columns: [col.name] });
      else if (this.acceptWord('UNIQUE')) table.constraints.push({ kind: 'unique', name, columns: [col.name] });
      else if (this.acceptWord('CHECK')) table.constraints.push({ kind: 'check', name, check: this.checkCondition() });
      else if (this.acceptWord('REFERENCES')) table.constraints.push(this.references(name, [col.name]));
      else if (this.acceptWord('NOT', 'NULL')) {
        col.notNull = true;
        if (name) col.notNullName = name;
      }
      else if (this.acceptWord('NULL')) col.notNull = false;
      else if (this.acceptWord('DEFAULT')) col.default = this.expressionText(() => this.additive());
      else if (this.acceptWord('GENERATED')) col.identity = this.identity();
      else if (name) this.fail('Expected a constraint after CONSTRAINT name');
      else return col;
    }
  }

  /** The part after GENERATED:  [ALWAYS | BY DEFAULT [ON NULL]] AS IDENTITY [(START WITH n INCREMENT BY m)] */
  private identity(): NonNullable<ColumnDef['identity']> {
    const byDefault = this.acceptWord('BY', 'DEFAULT');
    if (!byDefault) this.acceptWord('ALWAYS');
    this.acceptWord('ON', 'NULL');
    this.expectWord('AS', 'IDENTITY');
    const identity = { start: 1, step: 1, always: !byDefault };
    if (this.acceptSymbol('(')) {
      while (!this.acceptSymbol(')')) {
        if (this.acceptWord('START', 'WITH')) identity.start = this.number();
        else if (this.acceptWord('INCREMENT', 'BY')) identity.step = this.number();
        else this.fail('Expected START WITH or INCREMENT BY');
      }
    }
    return identity;
  }

  private createSequence(): Statement {
    const stmt = { kind: 'createSequence' as const, name: this.ident('a sequence name'), start: 1, step: 1 };
    for (;;) {
      if (this.acceptWord('START', 'WITH')) stmt.start = this.number();
      else if (this.acceptWord('INCREMENT', 'BY')) stmt.step = this.number();
      // Accepted for compatibility, but they change nothing here:
      else if (this.acceptWord('NOCACHE') || this.acceptWord('NOCYCLE') || this.acceptWord('NOORDER')) continue;
      else if (this.acceptWord('CACHE') || this.acceptWord('MINVALUE') || this.acceptWord('MAXVALUE')) this.number();
      else return stmt;
    }
  }

  /** INSERT INTO t [(cols)] VALUES (...), (...)   or   INSERT INTO t [(cols)] SELECT ... */
  private insert(): Statement {
    this.expectWord('INTO');
    const table = this.ident('a table name');
    const columns = this.isSymbol('(') ? this.nameList() : null;
    if (this.isWord('SELECT')) return { kind: 'insert', table, columns, rows: null, query: this.select() };
    this.expectWord('VALUES');
    const rows: Expr[][] = [];
    do rows.push(this.exprList());
    while (this.acceptSymbol(',')); // several rows at once (allowed since Oracle 23ai)
    return { kind: 'insert', table, columns, rows, query: null };
  }

  /** ( expr, expr, ... ) */
  private exprList(): Expr[] {
    this.expect('(');
    const list = [this.expr()];
    while (this.acceptSymbol(',')) list.push(this.expr());
    this.expect(')');
    return list;
  }

  private update(): Statement {
    const table = this.ident('a table name');
    this.expectWord('SET');
    const set: { column: string; value: Expr }[] = [];
    do {
      const column = this.ident('a column name');
      this.expect('=');
      set.push({ column, value: this.expr() });
    } while (this.acceptSymbol(','));
    const where = this.acceptWord('WHERE') ? this.expr() : null;
    return { kind: 'update', table, set, where };
  }

  private delete(): Statement {
    this.acceptWord('FROM');
    const table = this.ident('a table name');
    const where = this.acceptWord('WHERE') ? this.expr() : null;
    return { kind: 'delete', table, where };
  }

  // ───────────── SELECT ─────────────
  /** A full query: blocks joined by UNION/INTERSECT/MINUS, then ORDER BY, then FETCH FIRST. */
  select(): SelectStmt {
    const stmt: SelectStmt = { kind: 'select', ...this.selectCore(), compounds: [], orderBy: [], fetchFirst: null };

    for (;;) {
      let op: SetOperator | null = null;
      if (this.acceptWord('UNION', 'ALL')) op = 'UNION ALL';
      else if (this.acceptWord('UNION')) op = 'UNION';
      else if (this.acceptWord('INTERSECT')) op = 'INTERSECT';
      else if (this.acceptWord('MINUS') || this.acceptWord('EXCEPT')) op = 'MINUS';
      if (!op) break;
      stmt.compounds.push({ op, core: this.selectCore() });
    }

    if (this.acceptWord('ORDER', 'BY')) {
      do {
        const expr = this.expr();
        const desc = this.acceptWord('DESC');
        if (!desc) this.acceptWord('ASC');
        // Oracle treats NULL as the largest value: last when ascending, first when descending
        let nullsFirst = desc;
        if (this.acceptWord('NULLS', 'FIRST')) nullsFirst = true;
        else if (this.acceptWord('NULLS', 'LAST')) nullsFirst = false;
        stmt.orderBy.push({ expr, desc, nullsFirst });
      } while (this.acceptSymbol(','));
    }

    // FETCH FIRST 5 ROWS ONLY  (Oracle 12c+ row limiting)
    if (this.acceptWord('FETCH')) {
      if (!this.acceptWord('FIRST')) this.expectWord('NEXT');
      stmt.fetchFirst = this.number();
      if (!this.acceptWord('ROWS')) this.expectWord('ROW');
      this.expectWord('ONLY');
    }
    return stmt;
  }

  /** SELECT [DISTINCT] items FROM tables [joins] [WHERE ...] [GROUP BY ...] [HAVING ...] */
  private selectCore(): SelectCore {
    if (this.acceptSymbol('(')) { // ( SELECT ... ) UNION ( SELECT ... )
      const inner = this.selectCore();
      this.expect(')');
      return inner;
    }
    this.expectWord('SELECT');
    const core: SelectCore = { distinct: false, columns: [], from: [], where: null, groupBy: [], having: null };
    core.distinct = this.acceptWord('DISTINCT') || this.acceptWord('UNIQUE');
    if (!core.distinct) this.acceptWord('ALL');
    do core.columns.push(this.selectItem());
    while (this.acceptSymbol(','));

    this.expectWord('FROM'); // Oracle always needs FROM; use the DUAL table for SELECT 1+1 FROM DUAL
    core.from.push({ kind: 'from', ...this.tableRef(), on: null });
    for (;;) {
      const kind = this.joinKind();
      if (!kind) break;
      const ref = this.tableRef();
      let on: Expr | null = null;
      if (kind !== 'cross') {
        this.expectWord('ON');
        on = this.expr();
      }
      core.from.push({ kind, ...ref, on });
    }

    if (this.acceptWord('WHERE')) core.where = this.expr();
    if (this.acceptWord('GROUP', 'BY')) {
      do core.groupBy.push(this.expr());
      while (this.acceptSymbol(','));
    }
    if (this.acceptWord('HAVING')) core.having = this.expr();
    return core;
  }

  /** Read a join keyword (or a comma, which means CROSS JOIN). Null if there is no more join. */
  private joinKind(): JoinClause['kind'] | null {
    if (this.acceptSymbol(',')) return 'cross'; // FROM a, b
    if (this.acceptWord('JOIN') || this.acceptWord('INNER', 'JOIN')) return 'inner';
    if (this.acceptWord('LEFT', 'JOIN') || this.acceptWord('LEFT', 'OUTER', 'JOIN')) return 'left';
    if (this.acceptWord('RIGHT', 'JOIN') || this.acceptWord('RIGHT', 'OUTER', 'JOIN')) return 'right';
    if (this.acceptWord('FULL', 'JOIN') || this.acceptWord('FULL', 'OUTER', 'JOIN')) return 'full';
    if (this.acceptWord('CROSS', 'JOIN')) return 'cross';
    return null;
  }

  /** *  |  b.*  |  expression [[AS] alias] */
  private selectItem(): SelectItem {
    if (this.acceptSymbol('*')) return { kind: 'star', table: null };
    if (this.peek().kind === 'word' && this.isSymbol('.', 1) && this.isSymbol('*', 2)) {
      const table = this.ident().toLowerCase();
      this.expect('.');
      this.expect('*');
      return { kind: 'star', table };
    }
    const start = this.peek().start;
    const expr = this.expr();
    const text = this.sql.slice(start, this.previousEnd());
    let alias: string | null = null;
    if (this.acceptWord('AS') || this.isName()) alias = this.ident('an alias'); // Price AS NewPrice | Price "New Price"
    // Column header: the alias, else the column's own name, else the expression's SQL text
    let name = text;
    if (expr.type === 'column') name = text.split('.').pop()!.replaceAll('"', '');
    if (alias) name = alias;
    return { kind: 'expr', expr, name, alias };
  }

  /** table [alias] */
  private tableRef(): { table: string; alias: string } {
    const table = this.ident('a table name');
    this.acceptWord('AS'); // not valid in Oracle, but harmless to accept
    const alias = this.isName() ? this.ident() : table;
    return { table, alias: alias.toLowerCase() };
  }

  // ───────────── expressions (lowest precedence first) ─────────────
  expr(): Expr {
    return this.or();
  }

  private or(): Expr {
    let left = this.and();
    while (this.acceptWord('OR')) left = { type: 'binary', op: 'OR', left, right: this.and() };
    return left;
  }

  private and(): Expr {
    let left = this.not();
    while (this.acceptWord('AND')) left = { type: 'binary', op: 'AND', left, right: this.not() };
    return left;
  }

  private not(): Expr {
    if (this.acceptWord('NOT')) return { type: 'unary', op: 'NOT', operand: this.not() };
    return this.comparison();
  }

  /** a = b,  a IS [NOT] NULL,  a [NOT] BETWEEN x AND y,  a [NOT] LIKE p,  a [NOT] IN (...) */
  private comparison(): Expr {
    const left = this.additive();

    const op = this.acceptSymbol('=', '<>', '!=', '<', '>', '<=', '>=');
    if (op) return { type: 'binary', op: op === '!=' ? '<>' : op, left, right: this.additive() };

    if (this.acceptWord('IS')) {
      const negated = this.acceptWord('NOT');
      this.expectWord('NULL');
      return { type: 'isNull', operand: left, negated };
    }

    const negated = this.acceptWord('NOT');
    if (this.acceptWord('BETWEEN')) {
      const low = this.additive();
      this.expectWord('AND');
      return { type: 'between', operand: left, low, high: this.additive(), negated };
    }
    if (this.acceptWord('LIKE')) return { type: 'like', operand: left, pattern: this.additive(), negated };
    if (this.acceptWord('IN')) {
      if (this.isSymbol('(') && this.isWord('SELECT', 1)) {
        this.expect('(');
        const query = this.select();
        this.expect(')');
        return { type: 'in', operand: left, list: null, query, negated };
      }
      return { type: 'in', operand: left, list: this.exprList(), query: null, negated };
    }
    if (negated) this.fail('Expected BETWEEN, LIKE or IN after NOT');
    return left;
  }

  /** a + b,  a - b,  a || b  (left to right) */
  private additive(): Expr {
    let left = this.multiplicative();
    for (;;) {
      const op = this.acceptSymbol('+', '-', '||');
      if (!op) return left;
      left = { type: 'binary', op, left, right: this.multiplicative() };
    }
  }

  /** a * b,  a / b */
  private multiplicative(): Expr {
    let left = this.unary();
    for (;;) {
      const op = this.acceptSymbol('*', '/');
      if (!op) return left;
      left = { type: 'binary', op, left, right: this.unary() };
    }
  }

  private unary(): Expr {
    if (this.acceptSymbol('-')) return { type: 'unary', op: '-', operand: this.unary() };
    if (this.acceptSymbol('+')) return this.unary();
    return this.primary();
  }

  /** The smallest pieces: literals, ( ... ), function calls, CASE, column names. */
  private primary(): Expr {
    const t = this.peek();
    if (t.kind === 'number' || t.kind === 'string') {
      this.next();
      return { type: 'literal', value: t.value };
    }
    if (this.acceptSymbol('(')) {
      if (this.isWord('SELECT')) {
        const query = this.select();
        this.expect(')');
        return { type: 'subquery', query };
      }
      const inner = this.expr();
      this.expect(')');
      return inner;
    }
    if (t.kind !== 'word') this.fail('ORA-00936: missing expression');
    if (t.quoted) return this.columnOrSequence();

    const word = String(t.value).toUpperCase();
    const callFollows = this.isSymbol('(', 1);
    if (word === 'NULL') { this.next(); return { type: 'literal', value: null }; }
    if (word === 'TRUE') { this.next(); return { type: 'literal', value: true }; }
    if (word === 'FALSE') { this.next(); return { type: 'literal', value: false }; }
    if ((word === 'DATE' || word === 'TIMESTAMP') && this.peek(1).kind === 'string') return this.dateLiteral();
    if (NO_PAREN_FUNCTIONS.has(word) && !callFollows) { this.next(); return { type: 'call', name: word, args: [] }; }
    if (word === 'CASE') return this.caseExpr();
    if (word === 'EXISTS') return this.exists();
    if (word === 'CAST' && callFollows) return this.cast();
    if (word === 'EXTRACT' && callFollows) return this.extract();
    if (AGGREGATES.has(word) && callFollows) return this.aggregate();
    if (callFollows) return this.functionCall();
    return this.columnOrSequence();
  }

  /** DATE '2025-01-14'  ->  TO_DATE('2025-01-14') */
  private dateLiteral(): Expr {
    this.next(); // DATE or TIMESTAMP
    return { type: 'call', name: 'TO_DATE', args: [{ type: 'literal', value: this.next().value }] };
  }

  /** EXISTS ( SELECT ... ) */
  private exists(): Expr {
    this.next(); // EXISTS
    this.expect('(');
    const query = this.select();
    this.expect(')');
    return { type: 'exists', query };
  }

  /** CAST(value AS type)  ->  CAST(value, 'type') */
  private cast(): Expr {
    this.next(); // CAST
    this.expect('(');
    const value = this.expr();
    this.expectWord('AS');
    const type = this.ident('a data type').toUpperCase();
    if (this.acceptSymbol('(')) { // the size, e.g. VARCHAR2(20), is read but not used
      this.number();
      if (this.acceptSymbol(',')) this.number();
      this.expect(')');
    }
    this.expect(')');
    return { type: 'call', name: 'CAST', args: [value, { type: 'literal', value: type }] };
  }

  /** EXTRACT(YEAR FROM OrderDate)  ->  EXTRACT('YEAR', OrderDate) */
  private extract(): Expr {
    this.next(); // EXTRACT
    this.expect('(');
    const part = this.ident('YEAR, MONTH or DAY').toUpperCase();
    this.expectWord('FROM');
    const value = this.expr();
    this.expect(')');
    return { type: 'call', name: 'EXTRACT', args: [{ type: 'literal', value: part }, value] };
  }

  /** COUNT(*)  COUNT(DISTINCT x)  SUM(x)  AVG(x)  MIN(x)  MAX(x) */
  private aggregate(): Expr {
    const name = String(this.next().value).toUpperCase() as AggregateName;
    this.expect('(');
    const distinct = this.acceptWord('DISTINCT');
    if (!distinct) this.acceptWord('ALL');
    const arg = name === 'COUNT' && this.acceptSymbol('*') ? null : this.expr();
    this.expect(')');
    return { type: 'aggregate', name, arg, distinct };
  }

  /** NAME ( arg, arg, ... ) */
  private functionCall(): Expr {
    const name = String(this.next().value).toUpperCase();
    this.expect('(');
    const args: Expr[] = [];
    if (!this.isSymbol(')')) {
      do args.push(this.expr());
      while (this.acceptSymbol(','));
    }
    this.expect(')');
    return { type: 'call', name, args };
  }

  /** Price  |  b.Price  |  my_seq.NEXTVAL  |  my_seq.CURRVAL */
  private columnOrSequence(): Expr {
    let name = this.ident('a column name');
    if (this.acceptSymbol('.')) {
      if (this.acceptWord('NEXTVAL')) return { type: 'sequence', sequence: name, op: 'NEXTVAL' };
      if (this.acceptWord('CURRVAL')) return { type: 'sequence', sequence: name, op: 'CURRVAL' };
      name += '.' + this.ident('a column name');
    }
    return { type: 'column', name: name.toLowerCase() };
  }

  /** CASE WHEN c THEN x ... [ELSE y] END   and   CASE v WHEN 1 THEN x ... END */
  private caseExpr(): Expr {
    this.expectWord('CASE');
    // The short form "CASE x WHEN 1 THEN ..." is rewritten to "CASE WHEN x = 1 THEN ..."
    const subject = this.isWord('WHEN') ? null : this.expr();
    const whens: { when: Expr; then: Expr }[] = [];
    while (this.acceptWord('WHEN')) {
      let when = this.expr();
      if (subject) when = { type: 'binary', op: '=', left: subject, right: when };
      this.expectWord('THEN');
      whens.push({ when, then: this.expr() });
    }
    if (whens.length === 0) this.fail('CASE needs at least one WHEN');
    const otherwise = this.acceptWord('ELSE') ? this.expr() : null;
    this.expectWord('END');
    return { type: 'case', whens, otherwise };
  }
}
