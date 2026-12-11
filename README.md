<img src="assets/icon.svg" width="64" height="64" alt="">

# MiniDB — an Oracle-style SQL database built from scratch

MiniDB is a relational database engine written in TypeScript. It doesn't use Oracle, SQLite or any database library. The tokenizer, parser, query executor, constraint checks, transactions and storage are all in `src/`, in about 2,200 lines. **[WALKTHROUGH.md](WALKTHROUGH.md)** explains every piece.

It speaks **Oracle SQL**: `VARCHAR2`, `NUMBER(p,s)`, identity columns, sequences, `||`, `NVL`, `DECODE`, `TO_DATE`, `MONTHS_BETWEEN`, `DUAL`, `ROWNUM`, `FETCH FIRST`, `MINUS`, `COMMIT`/`ROLLBACK`/`SAVEPOINT`, real `ORA-` error codes, and the `USER_TABLES` / `USER_CONSTRAINTS` data dictionary. It answers every question in the Bookstore assignment (Q1–Q44).

## Run it

Requires **Node.js 23.6 or newer**. Node runs the `.ts` files directly, so there is no build step.

```bash
npm install          # only installs TypeScript for type-checking; the engine has no dependencies
npm run web          # MiniDB Studio in the browser  ->  http://localhost:3000
npm run demo         # runs all three .sql scripts in the terminal and prints every result
npm start            # SQL*Plus-style shell:  SQL> ...   (type help)
npm test             # 14 automated tests
```

See **[DEMO.md](DEMO.md)** for a 5-minute presentation script.

## How it works

```
 SQL text ──► Lexer ──► Parser ──► AST ──► Executor ──► Storage
            lexer.ts   parser.ts  ast.ts  executor.ts   database.ts → data/bookstore.json
```

| File | What it does |
|---|---|
| `src/lexer.ts` | **Step 1.** Splits SQL text into tokens (words, numbers, `'strings'`, symbols) using a short table of rules. |
| `src/parser.ts` | **Step 2.** A recursive-descent parser with one method per grammar rule. Turns the tokens into a tree (the AST) and handles operator precedence (`OR` < `AND` < `NOT` < comparisons < `+ - \|\|` < `* /`). |
| `src/ast.ts` | Type definitions for that tree. |
| `src/executor.ts` | **Step 3a.** Runs a `SELECT`: joins, `WHERE`, `GROUP BY`, `HAVING`, set operators, `ORDER BY`, `FETCH FIRST`. Also evaluates expressions. |
| `src/database.ts` | **Step 3b.** Tables, `CREATE`/`DROP`, `INSERT`/`UPDATE`/`DELETE`, every constraint, transactions, the data dictionary, and saving to disk. |
| `src/values.ts` | Oracle's value rules: NULL three-valued logic, comparisons, data types, dates. |
| `src/functions.ts` | Oracle's built-in functions. Adding a new one takes one line. |
| `src/cli.ts`, `src/server.ts`, `web/index.html` | The SQL*Plus-style shell and the web studio. |

A `SELECT` runs in the textbook order:
`FROM/JOIN → WHERE → GROUP BY → HAVING → SELECT → DISTINCT → UNION/MINUS → ORDER BY → FETCH FIRST`.

## Supported Oracle SQL

- **DDL:** `CREATE TABLE` with `PRIMARY KEY`, `FOREIGN KEY … REFERENCES … [ON DELETE CASCADE | SET NULL]`, `UNIQUE`, `NOT NULL`, `CHECK`, `DEFAULT`, `GENERATED [ALWAYS | BY DEFAULT] AS IDENTITY (START WITH … INCREMENT BY …)`, and named `CONSTRAINT`s. Also `CREATE SEQUENCE`, `DROP TABLE … CASCADE CONSTRAINTS`, `DROP SEQUENCE` and `TRUNCATE TABLE`.
- **Types:** `NUMBER(p,s)` (rounds to the scale and enforces the precision), `INTEGER`, `VARCHAR2(n)`, `CHAR(n)`, `DATE`, `TIMESTAMP`, `CLOB`.
- **DML:** `INSERT … VALUES`, `INSERT … SELECT`, `UPDATE`, `DELETE`.
- **Queries:**
  - `SELECT [DISTINCT]` with `INNER`/`LEFT`/`RIGHT`/`FULL OUTER`/`CROSS JOIN`, `WHERE`, `GROUP BY`, `HAVING`.
  - `ORDER BY … [NULLS FIRST | NULLS LAST]`, `FETCH FIRST n ROWS ONLY`, `ROWNUM`.
  - `UNION [ALL]`, `INTERSECT`, `MINUS`.
  - `IN` / `EXISTS` / scalar subqueries, including correlated ones, plus `CASE` and `CAST`.
- **Functions:**
  - Text: `UPPER`, `LOWER`, `INITCAP`, `LENGTH`, `SUBSTR` (negative start works), `INSTR`, `CONCAT`, `LPAD`, `RPAD`, `TRIM`, `REPLACE`.
  - Numbers: `ROUND`, `TRUNC`, `MOD`, `CEIL`, `FLOOR`, `GREATEST`, `LEAST`.
  - Dates: `SYSDATE`, `MONTHS_BETWEEN`, `ADD_MONTHS`, `LAST_DAY`, `EXTRACT`.
  - Conversion: `TO_CHAR`, `TO_DATE`, `TO_NUMBER`.
  - NULL handling: `NVL`, `NVL2`, `NULLIF`, `COALESCE`, `DECODE`.
  - Aggregates: `COUNT`, `SUM`, `AVG`, `MIN`, `MAX`.
- **Transactions (Oracle's model):**
  - `INSERT`/`UPDATE`/`DELETE` stay pending until `COMMIT`. `ROLLBACK` undoes them, and `SAVEPOINT x` / `ROLLBACK TO x` undo only part.
  - DDL commits automatically.
  - Every statement is atomic on its own.
- **Data dictionary:** `DUAL`, `USER_TABLES`, `USER_TAB_COLUMNS`, `USER_CONSTRAINTS`, `USER_CONS_COLUMNS`, `USER_SEQUENCES`, and `DESC table`.

## Integrity rules, with Oracle's error codes

| Rule | Error |
|---|---|
| CHECK | `ORA-02290: check constraint (CK_CUSTOMER_GENDER) violated` |
| PRIMARY KEY / UNIQUE | `ORA-00001: unique constraint (UQ_CATEGORY_NAME) violated` |
| NOT NULL | `ORA-01400: cannot insert NULL into (AUTHOR.FNAME)` |
| FOREIGN KEY (insert a child) | `ORA-02291: integrity constraint (FK_BOOK_AUTHOR) violated - parent key not found` |
| FOREIGN KEY (delete a parent) | `ORA-02292: integrity constraint (FK_BOOK_CATEGORY) violated - child record found` |
| Text too long | `ORA-12899: value too large for column AUTHOR.Fname (actual: 38, maximum: 30)` |
| GROUP BY mistake | `ORA-00979: not a GROUP BY expression` |
| Others | `ORA-00942` (no such table), `ORA-00904` (no such column), `ORA-00918` (ambiguous column), `ORA-01476` (divide by zero), `ORA-01427` (subquery returned more than one row) … |

## The assignment

| Script | Contents |
|---|---|
| `sql/1-schema-and-data.sql` | Q1 (DDL meeting requirements A–H) and Q2 (11–16 rows per table, including NULL dates). |
| `sql/2-queries.sql` | Q3–Q44, each labelled with its question number. |
| `sql/3-oracle-features.sql` | Bonus B1–B23: breaks every constraint on purpose and demonstrates transactions, sequences, `DUAL`, `FETCH FIRST`, `ROWNUM`, `MINUS`, `DECODE`, outer joins and the data dictionary. |

Notes:

- **Q9:** the original schema has no `Country` on `CUSTOMER`, so we added a `Country VARCHAR2(30)` column to answer it.
- **Dates** are shown as `YYYY-MM-DD` to keep them readable. Oracle's default `DD-MON-YY` format is still available through `TO_CHAR(d, 'DD-MON-YY')`, and strings like `'14-JAN-2025'` are accepted as input.
