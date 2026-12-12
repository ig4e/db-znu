# MiniDB, explained piece by piece

This guide follows **one query** through the whole engine, file by file. Read it with the code open beside it.

Run `npm start` and open [MiniDB Studio](http://localhost:3000). Paste this query into the editor, then press **Ctrl+Enter** or **Cmd+Enter**.

```sql
SELECT c.CatName, COUNT(*) AS Books
FROM BOOK b JOIN CATEGORY c ON b.CatId = c.CatId
WHERE b.Price > 100
GROUP BY c.CatName
ORDER BY Books DESC;
```

## 0. The big picture

```
 SQL text ──► Lexer ──► tokens ──► Parser ──► AST (a tree) ──► Executor / Database ──► result rows
            lexer.ts             parser.ts    ast.ts           executor.ts, database.ts
```

| File | Its one job |
|---|---|
| [src/engine/lexer.ts](src/engine/lexer.ts) | Cut the text into words, numbers, strings and symbols. |
| [src/engine/ast.ts](src/engine/ast.ts) | Only **types**: what the tree looks like. No logic. |
| [src/engine/parser.ts](src/engine/parser.ts) | Check the grammar and build the tree. |
| [src/engine/executor.ts](src/engine/executor.ts) | Run a `SELECT` and compute expressions (`Price * 2`, `UPPER(x)`, `a AND b`). |
| [src/engine/database.ts](src/engine/database.ts) | Everything else: tables, `CREATE`/`INSERT`/`UPDATE`/`DELETE`, constraints, `COMMIT`/`ROLLBACK`, saving to disk. |
| [src/engine/values.ts](src/engine/values.ts) | Rules for values: NULL, comparing, numbers, text, dates, data types. |
| [src/engine/functions.ts](src/engine/functions.ts) | Oracle's built-in functions (`UPPER`, `NVL`, `MONTHS_BETWEEN`, ...). |
| [src/engine/errors.ts](src/engine/errors.ts) | `SqlError`, the error type for "your SQL is wrong" (as opposed to a bug in our code). |
| [src/api/server.ts](src/api/server.ts) | Receive SQL from Studio and return the engine's results as JSON. |
| [web/studio.js](web/studio.js) | Display the editor, schema browser, query results and engine views. |

Start with **`Database.execute(sql)`** in [src/engine/database.ts](src/engine/database.ts). The API calls it with tracing enabled so Studio can display each step. The tests call the same engine directly.

---

## 1. The lexer: text into tokens

File: [src/engine/lexer.ts](src/engine/lexer.ts)

A computer can't understand `SELECT c.CatName` as one long string. First we cut it into pieces called **tokens**:

```
SELECT   c   .   CatName   ,   COUNT   (   *   )   AS   Books   FROM ...
 word  word sym   word    sym  word   sym sym sym word  word   word
```

How it works:

1. `RULES` is a list of patterns, one per kind of token: whitespace/comments (skipped), numbers, `'strings'`, words, symbols.
2. `tokenize()` stands at position 0, tries each rule in order, and takes the **first one that matches**.
3. It records a token (`kind`, `value`, and `start`/`end` positions in the text), moves past the matched text and repeats.
4. If no rule matches (for example `@`), that's `ORA-00911: invalid character`.
5. At the end it adds an `eof` ("end of file") token, so the parser can always ask "what's next?" without running off the end.

Small details worth knowing:
- A string token's value has the quotes removed, and `''` inside a string becomes a single `'` (`'it''s'` → `it's`).
- `"Full Name"` (double quotes) is a **word** with `quoted: true`. A quoted word is never treated as a keyword.
- Two-character symbols (`<=`, `<>`, `||`) are listed before one-character ones, so `<=` isn't read as `<` then `=`.
- The lexer doesn't know what `SELECT` means. To it, `SELECT` is just a word. Meaning is the parser's job.

---

## 2. The AST: what the parser produces

File: [src/engine/ast.ts](src/engine/ast.ts)

**AST** means *Abstract Syntax Tree*: the query as nested JavaScript objects. This file only contains type definitions.

`Price * 2 > 100` becomes:

```js
{ type: 'binary', op: '>',
  left:  { type: 'binary', op: '*',
           left:  { type: 'column', name: 'price' },
           right: { type: 'literal', value: 2 } },
  right: { type: 'literal', value: 100 } }
```

The main types:
- **`Value`**: a single cell: a number, a string, a boolean or `null`. Dates are stored as text like `'2025-03-14'`, which sorts correctly as text.
- **`Expr`**: anything that produces a value: a literal, a column, `a + b`, `x BETWEEN 1 AND 5`, `UPPER(x)`, `COUNT(*)`, a subquery, and so on. The `type` field says which one.
- **`SelectStmt`**: a whole query: the select list, `from` (the tables and joins), `where`, `groupBy`, `having`, `orderBy`, `fetchFirst`, plus `compounds` for `UNION`/`MINUS`.
- **`CreateTableStmt`**: the columns (`ColumnDef`) and the `constraints` list: `primaryKey`, `unique`, `check` or `foreignKey`.
- **`Statement`**: one of the kinds above (`select`, `insert`, `createTable`, `commit`, ...).

Open **Lexer** to see the tokens. Switch to **Parser** and expand `where` to find the comparison between `b.Price` and `100`. Toggle **JSON** to see the same tree as formatted text. The expand icon gives the tree the whole workspace. Press Escape to restore the editor.

---

## 3. The parser: tokens into a tree

File: [src/engine/parser.ts](src/engine/parser.ts)

This is a **recursive-descent parser**: there's one method per grammar rule, and the methods call each other. Reading the method names is like reading the SQL grammar.

### 3.1 The small helpers (top of the class)

Everything else is built from these:

| Helper | What it does |
|---|---|
| `peek()` | Look at the next token without taking it. |
| `next()` | Take the next token. |
| `acceptWord('ORDER', 'BY')` | If the next tokens are exactly `ORDER BY`, take them and return `true`; otherwise take nothing and return `false`. |
| `acceptSymbol(',')` | The same for a symbol. Returns the symbol it found, or `null`. |
| `expect(')')` / `expectWord('FROM')` | Like accept, but it's an **error** if it's not there. |
| `ident()` | Read a name (a table, column or alias). Reserved keywords like `FROM` are not names. |
| `fail(msg)` | Throw an error that says where it happened: `... near 'FORM'`. |

The pattern "**accept** if optional, **expect** if required" is the whole trick. For example, `WHERE` is optional:

```ts
if (this.acceptWord('WHERE')) core.where = this.expr();
```

### 3.2 Statements

`statement()` looks at the first word and hands off to the right method: `SELECT` → `select()`, `INSERT` → `insert()`, `CREATE TABLE` → `createTable()`, and so on.

For our query, `select()` calls `selectCore()`, which reads, in order:

1. `SELECT`, then a comma-separated list of `selectItem()`. Each one is `*`, `b.*`, or an expression with an optional alias (`COUNT(*) AS Books`).
2. `FROM` and a `tableRef()` (`BOOK b` → table `BOOK`, alias `b`).
3. Joins: `joinKind()` reads `JOIN` / `LEFT JOIN` / ..., then another `tableRef()` (`CATEGORY c`), then `ON` and an expression.
4. Optional `WHERE`, `GROUP BY`, `HAVING`.

Back in `select()`: optional `UNION`/`MINUS` blocks, `ORDER BY` (with `ASC`/`DESC` and `NULLS FIRST`/`LAST`), and `FETCH FIRST n ROWS ONLY`.

`createTable()` works the same way: after `(` it reads either a table constraint (`CONSTRAINT PK_BOOK PRIMARY KEY (BookId)`) or a column (`columnDef()`), separated by commas. A column can carry options such as `NOT NULL`, `DEFAULT SYSDATE`, `PRIMARY KEY` or `GENERATED AS IDENTITY`.

**Why CHECK conditions are stored as text:** `CHECK (Price BETWEEN 50 AND 500)` is saved as the string `'Price BETWEEN 50 AND 500'`. The parser still parses it right away (via `expressionText()`) so a typo fails at `CREATE TABLE` time. Text is easy to save in the JSON file and to show in `USER_CONSTRAINTS`. The database parses it again when it checks a row.

### 3.3 Expressions and precedence (the most important idea in the parser)

How do we know `1 + 2 * 3` means `1 + (2 * 3)`? With a **ladder of methods**, from weakest to strongest:

```
expr → or → and → not → comparison → additive (+ - ||) → multiplicative (* /) → unary (-x) → primary
```

Each method first calls the **next, stronger** one to get its left side. Then, while it sees its own operator, it reads another right side. For `1 + 2 * 3`:

1. `additive()` asks `multiplicative()` for a left side. That gives `1`, since there's no `*` after it.
2. `additive()` sees `+` and asks `multiplicative()` for the right side.
3. `multiplicative()` reads `2`, sees `*`, reads `3`, and returns `2 * 3` as a **single** node.
4. Result: `1 + (2 * 3)`.

Because `*` sits lower on the ladder, it grabs its operands first. That's all precedence is.

`primary()` handles the smallest pieces: numbers, strings, `NULL`, `( ... )`, a `(SELECT ...)` subquery, `DATE '2025-01-14'`, `CASE`, `EXISTS`, `CAST`, `EXTRACT`, aggregates (`COUNT(*)`), function calls (`UPPER(x)`), and finally plain column names (`b.Price`) or `seq.NEXTVAL`.

Some syntax is rewritten into simpler forms, so the executor needs fewer cases:
- `DATE '2025-01-14'` becomes `TO_DATE('2025-01-14')`.
- `CASE x WHEN 1 THEN ...` becomes `CASE WHEN x = 1 THEN ...`.
- `EXTRACT(YEAR FROM d)` becomes `EXTRACT('YEAR', d)`.

---

## 4. The executor: running a SELECT

File: [src/engine/executor.ts](src/engine/executor.ts)

### 4.1 `runCore()`: the whole SELECT on one screen

Read `runCore()` first. Each line is one SQL clause, in the textbook order:

```ts
let rows = joinTables(...)       // 1. FROM + JOIN
rows = filterWhere(...)          // 2. WHERE
contexts = groupRows(...)        // 3. GROUP BY + 4. HAVING (only for grouped queries)
selectList(...)                  // 5. SELECT list
removeDuplicates(...)            // 6. DISTINCT
```

`runSelect()` wraps it and adds what comes after: `UNION`/`MINUS` (`combine()`), `ORDER BY` (`sortRows()`), and `FETCH FIRST` (just `slice`).

### 4.2 How rows look while a query runs

A stored row is a plain object: `{ bookid: 1, title: 'Dune', price: 120, catid: 210 }`.

Inside a query, `qualify()` prefixes every column with its table alias, so two tables can't collide:

```js
{ 'b.bookid': 1, 'b.title': 'Dune', 'b.price': 120, 'b.catid': 210,
  'c.catid': 210, 'c.catname': 'Novel' }
```

### 4.3 Step by step with our query

Open **Executor** after running the query at the top of this guide. With the original bookstore data you should see these counts.

| Stage | Output | What happened |
|---|---:|---|
| `FROM` | 14 rows | Read the books. |
| `INNER JOIN` | 14 rows | Every book matched one category. |
| `WHERE` | 11 rows | Three books cost 100 or less. |
| `GROUP BY` | 6 groups | The remaining books belong to six categories. |
| `SELECT` | 6 rows | Count the books in each category. |
| `ORDER BY` | 6 rows | Sort by count, with Data Science first at 3 books. |

Each step records the size of an intermediate result. Opening **Executor** reads those recorded counts without rerunning the query.

**1. `joinTables()`: FROM BOOK b JOIN CATEGORY c ON b.CatId = c.CatId**

This uses *nested loops*. Start with one empty row `{}`. For each table, glue every row we have so far to every row of that table, and keep a pair only if `ON` is true:

```
for each left row (BOOK rows)
  for each right row (CATEGORY rows)
    combined = left + right
    keep it if ON is TRUE
```

- **LEFT JOIN:** a left row that matched nothing is kept anyway, and its right-side columns read as NULL.
- **RIGHT JOIN** does the same for unmatched right rows. **FULL JOIN** does both.
- **CROSS JOIN** (or `FROM a, b`) has no `ON`, so every pair is kept.

**2. `filterWhere()`: WHERE b.Price > 100**

Keep a row only if the condition is **TRUE**. FALSE and NULL (unknown) both drop it. While filtering, each surviving row gets a number, which is what `ROWNUM` reads. That's why `WHERE ROWNUM <= 3` works as in Oracle.

**3. `groupRows()`: GROUP BY c.CatName**

Put rows into buckets. The bucket's key is the GROUP BY values turned into text (`JSON.stringify(['Novel'])` → `'["Novel"]'`), and the buckets live in a `Map`. Each bucket becomes one output row.

- Without GROUP BY, `SELECT COUNT(*) FROM t` is still grouped: the whole table is one bucket, even if it's empty (so you get `0`, not nothing).
- `checkGrouped()` raises **ORA-00979** if you select a column that's neither in GROUP BY nor inside an aggregate.
- **HAVING** then drops whole buckets.

**5. `selectList()`: SELECT c.CatName, COUNT(*) AS Books**

For each item it produces a column header and a small function (a "getter") that computes the value. `*` expands to every column of every table.

**ORDER BY Books DESC**

`orderByValue()` decides what to sort by: a position (`ORDER BY 2`), an alias (`Books`), or any expression. `compareForSort()` applies Oracle's rule: NULLs count as the largest value, so they come last in ascending order and first in descending order, unless `NULLS FIRST` or `NULLS LAST` says otherwise.

### 4.4 `Context`: what an expression can see

To compute `b.Price > 100` we need to know which row we're on. A **`Context`** holds:
- `row`: the current joined row.
- `sources`: which tables are in FROM, used to find columns.
- `group`: all the rows of the current bucket, for `COUNT`/`SUM`/`AVG`/`MIN`/`MAX`.
- `outer`: the outer query's context. A **correlated subquery** like `WHERE EXISTS (SELECT ... WHERE o.CustId = c.CustId)` uses it to reach `c` from inside the subquery.

### 4.5 `evaluate()`: computing any expression

`evaluate(expr, context)` is one `switch` on `expr.type`. It is **recursive**: to compute `a + b` it computes `a`, computes `b`, then adds them. It walks the tree from section 2.

Cases worth knowing:
- **`lookup()`** finds a column. A plain `price` must belong to exactly one table, otherwise it's **ORA-00918** (ambiguous). If the column isn't found here, it tries the `outer` query. If it's found nowhere, that's **ORA-00904**.
- **`andOr()`** implements SQL's three-valued logic: `FALSE AND anything` is FALSE, `TRUE OR anything` is TRUE, and otherwise a NULL makes the answer NULL.
- **`binary()`**: any comparison or arithmetic with a NULL gives NULL. The exception is `||`: Oracle treats NULL as `''` when concatenating.
- **`aggregate()`** runs the inner expression on every row of `context.group` and skips NULLs. `COUNT(*)` counts every row.
- `IN (SELECT ...)`, `EXISTS (...)` and `(SELECT ...)` simply call `runSelect()` again. A subquery is just another query.

---

## 5. The database: everything that changes data

File: [src/engine/database.ts](src/engine/database.ts)

### 5.1 `execute()` and `executeOne()`

`execute(sql)` parses the whole script, then runs each statement with `executeOne()`, which:

1. Starts a timer.
2. For **DDL** (CREATE/DROP/TRUNCATE): commits first. Oracle does this too.
3. For DDL and **DML** (INSERT/UPDATE/DELETE): takes a **snapshot** (a full copy of the tables).
4. Runs the statement through `run()`, a `switch` on the statement kind.
5. **If it fails**, it puts the snapshot back. So a statement either fully happens or doesn't happen at all, even if it fails on the 5th of 10 rows.
6. Returns a `Result`: the rows (or a message), an error if there was one, and the time taken.

A syntax error stops the script before execution starts. Once the script has parsed, a runtime error affects only the failing statement. This lets the bonus script demonstrate several constraint violations in one run.

### 5.2 Transactions: COMMIT, ROLLBACK, SAVEPOINT

The tables are plain objects in memory, and a **snapshot** is `JSON.stringify` of all of them:

| Command | What the code does |
|---|---|
| `COMMIT` | `committed = snapshot()`, then save it to the file. |
| `ROLLBACK` | `restore(committed)`: put the last committed copy back. |
| `SAVEPOINT x` | `savepoints.set('x', snapshot())`. |
| `ROLLBACK TO x` | `restore(savepoints.get('x'))`. |

`pending` is `true` after any INSERT/UPDATE/DELETE that hasn't been committed yet. Studio then shows **Uncommitted changes** with **Commit** and **Rollback** controls.

The file is only written on COMMIT, and only the **committed** copy is written. Uncommitted changes never reach the disk, just as in Oracle. `save()` writes to a temporary file first and then renames it, so a crash can't leave a half-written file.

### 5.3 DDL

- **`createTable()`** checks the columns (no duplicates; `VARCHAR2` needs a size; at most one identity column) and then each constraint:
  - Gives unnamed constraints Oracle-style names (`SYS_C000001`).
  - Marks primary key columns NOT NULL.
  - Test-runs CHECK conditions once.
  - For a foreign key, checks that it points at the parent's primary key or a UNIQUE key (**ORA-02270**). `REFERENCES CATEGORY` with no columns means "its primary key", and the columns are filled in here.
- **`dropTable()`** refuses if another table's foreign key points at the table (**ORA-02449**), unless `CASCADE CONSTRAINTS` is given.
- **`describe()`** builds the `DESC BOOK` output.

### 5.4 DML

- **`insert()`** works out the value of every column:
  - The value given, or else the `DEFAULT`, or else NULL.
  - If the column is an identity column and the value is NULL, it takes `nextId` and increases it. That's how `CatId` goes 200, 201, 202 ...
  - Each new row goes through `checkRow()`. When all rows are in, the table goes through `checkKeys()`.
- **`update()`** computes the new values for matching rows. Every `SET` reads the **old** values, so `SET a = b, b = a` swaps them, as in Oracle. Then the same two checks run.
- **`delete()`** removes matching rows, then calls `applyDeleteRules()`:
  - `ON DELETE CASCADE` deletes the child rows that lost their parent, and repeats for their own children.
  - `ON DELETE SET NULL` clears the link instead.

### 5.5 Constraints: two checkers

| Checker | When | What it checks | Errors |
|---|---|---|---|
| `checkRow(table, row)` | for each new/changed row | converts each value to its column type (via `convertForColumn` in values.ts), NOT NULL, CHECK | ORA-01438, ORA-12899, ORA-01400, ORA-02290 |
| `checkKeys(table)` | after the statement | no duplicate PRIMARY KEY/UNIQUE values; every foreign key has a parent; no child is left without a parent | ORA-00001, ORA-02291, ORA-02292 |

Two helpers make the key checks short:
- **`keyOf(row, columns)`** turns the key into one string (`[210]`), so keys can go in a `Set`. If any part is NULL it returns `null`, because NULLs never count as duplicates and never need a parent.
- **`orphanTest(fk, parent)`** collects all parent keys once, then answers "does this child row point at a parent that doesn't exist?" It's used in three places: ORA-02291, ORA-02292 and ON DELETE CASCADE.

A CHECK fails only when it is definitely **FALSE**. If it's NULL (unknown), it passes. That's Oracle's rule, and it's why `Gender CHAR(1)` with a NULL gender is allowed.

### 5.6 DUAL and the data dictionary

`table(name)` first looks in the user tables, then in `systemView()`. `systemView()` **builds a read-only table on the fly** from the current schema: `DUAL` (one row), `USER_TABLES`, `USER_TAB_COLUMNS`, `USER_CONSTRAINTS`, `USER_CONS_COLUMNS` and `USER_SEQUENCES`. Because they're ordinary `Table` objects, you can filter, join and sort them like any table.

`USER_CONSTRAINTS` shows Oracle's one-letter types: P = primary key, U = unique, C = check, R = foreign key ("referential").

---

## 6. Values and functions

### [src/engine/values.ts](src/engine/values.ts): the rules for single values

- **`truth(v)`** gives SQL's three answers: `true`, `false` or `null` (unknown).
- **`compare(a, b)`**: if either side is a number, compare as numbers; otherwise compare as text. Text comparison is case-sensitive, as in Oracle.
- **`mustNumber(v)`**: `'abc' + 1` raises **ORA-01722 invalid number**.
- **`parseDate()`** accepts `2025-03-14` and Oracle's `14-MAR-25`. Two-digit years follow Oracle's RR rule (`twoDigitYear()`).
- **`convert()`** fits a value to a column type:
  - `NUMBER(6,2)` rounds to 2 decimals and rejects numbers that are too big (**ORA-01438**).
  - `VARCHAR2(30)` rejects text that is too long (**ORA-12899**).
  - `DATE` rejects impossible dates like February 30.

### [src/engine/functions.ts](src/engine/functions.ts): the built-in functions

`FUNCTIONS` is a table from name to a small function. Adding a new SQL function means adding one line. `callFunction()`:

1. Looks the name up. An unknown name is **ORA-00904**.
2. If any argument is NULL, returns NULL without calling the function. This is Oracle's rule, and it's why most entries don't need to think about NULL.
3. Skips step 2 for functions in `NULL_SAFE` (`NVL`, `COALESCE`, `DECODE`, ...), because handling NULL is their whole purpose.

---

## 7. How Studio talks to the engine

The code is split into three parts. [web/](web/) runs in the browser. [src/api/](src/api/) handles HTTP requests. [src/engine/](src/engine/) understands SQL and manages the data. The engine has no dependency on the browser or the HTTP server.

Follow the **Run** button in [web/studio.js](web/studio.js). The `run()` function sends the editor text to [src/api/server.ts](src/api/server.ts). The server calls `db.execute(sql, true)`, where `true` asks for the execution trace. When the response arrives, Studio displays the rows, elapsed time and recorded steps.

| Request | What Studio uses it for |
|---|---|
| `POST /api/query` | Run the SQL and return each statement's result and trace. |
| `POST /api/explain` | Tokenize and parse the editor text without running it. If the grammar is invalid, Lexer can still display the tokens. |
| `GET /api/schema` | Refresh the tables, column types, keys and row counts. Click a table name to see its current `CREATE TABLE` statement. |
| `GET /api/examples` | Populate the query library from the files in [sql/](sql/). |

Run `npm test` to exercise [test/engine.test.ts](test/engine.test.ts) without starting the server. The tests cover the assignment queries, transactions, constraints, persistence, trace counts and the SQL generated for each table.

---

## 8. Check yourself

If you can answer these, you understand the engine:

1. Why does the lexer add an `eof` token at the end?
2. In the parser, what's the difference between `acceptWord` and `expectWord`?
3. Why is `1 + 2 * 3` read as `1 + (2 * 3)`? Which two methods make that happen?
4. In `runCore()`, why must WHERE run before GROUP BY, and HAVING after it?
5. How does a LEFT JOIN keep a book that has no category?
6. What does ROLLBACK actually do to the tables in memory?
7. Why does a failed INSERT of 3 rows leave **zero** of them in the table?
8. Why is a CHECK with a NULL value allowed to pass?
9. Where would you add a new function, say `SQUARE(x)`?

<details>
<summary>Answers</summary>

1. So the parser can always look at "the next token" without checking whether it ran off the end.
2. `accept` is for optional parts: it returns false if the keyword isn't there. `expect` is for required parts: it throws an error.
3. `additive()` (+) asks `multiplicative()` (*) for each of its operands, so `2 * 3` is built into one node first.
4. WHERE filters single rows, which must exist before they are grouped. HAVING filters whole groups, which only exist after grouping.
5. In `joinTables()`, a left row with `matched === false` is still pushed into the result, without any right-side columns, so they read as NULL.
6. It replaces the tables with the copy saved at the last COMMIT (`restore(this.committed)`).
7. `executeOne()` took a snapshot before the statement and restores it when any row fails.
8. Oracle rejects a row only when the CHECK is definitely FALSE. NULL means unknown, so it passes (`checkRow()`).
9. One line in `FUNCTIONS` in functions.ts: `SQUARE: ([x]) => num(x) * num(x),`

</details>
