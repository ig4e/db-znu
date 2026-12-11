# Presenting MiniDB in 5 minutes

Before you start: run `npm run web` and open http://localhost:3000.

## 1. The idea (30 s)

> "We didn't use Oracle. We wrote our own database engine that understands Oracle SQL. It has three steps: a **lexer** cuts the SQL into tokens, a **parser** builds a tree, and an **executor** runs that tree against our tables."

Point at the pipeline strip in the header (`SQL text → Lexer → Parser → AST → Executor → Storage`). It lights up every time a query runs.

## 2. The schema and data (Q1, Q2) (1 min)

- The left sidebar shows the five tables with their **PK** and **FK** badges.
- Click **"Rebuild the whole database (Q1 + Q2)"**. It drops and recreates every table, inserts the data and commits.
- Click **B22**. This queries `USER_CONSTRAINTS`, our own data dictionary, and lists every constraint from Q1 by name: `PK_…`, `FK_…`, `CK_…`, `UQ_…`.

## 3. Answer some questions (1 min)

Click a few of the Q buttons, for example:

- **Q6** uses `MONTHS_BETWEEN(SYSDATE, BirthDate) > 180`.
- **Q30** is a join.
- **Q32** uses `LEFT JOIN … GROUP BY … HAVING`.
- **Q31** uses `NOT IN (subquery)`. **B18** answers the same question with `MINUS`.

## 4. Constraints really work (1 min)

Click **B1 … B9**. Every statement is rejected with Oracle's real error code and the name of the constraint, such as `ORA-02290: check constraint (CK_CUSTOMER_GENDER) violated` or `ORA-02292 … child record found`.

## 5. Transactions (1 min)

Type this and press **Ctrl+Enter**:

```sql
DELETE FROM BOOK_ORDER;
SELECT COUNT(*) FROM BOOK_ORDER;
```

The count is 0 and a yellow **"● Uncommitted changes"** badge appears. Click **ROLLBACK** in the badge, then run `SELECT COUNT(*) FROM BOOK_ORDER;` again: it shows 16. Every order is back, just as in Oracle.

## 6. Under the hood (30 s)

Put any query in the editor and click **Show tokens & AST**. You'll see:

1. The **tokens** the lexer produced.
2. The **tree** the parser built, which is exactly what the executor walks.

> "This is the part that makes it a real database and not just a wrapper."

## If you're asked "where is X in the code?"

| Question | File |
|---|---|
| How is SQL text split up? | `src/lexer.ts` (a table of rules, tried in order) |
| How is the grammar handled? | `src/parser.ts` (one method per rule: `select()`, `createTable()`, `expr()` …) |
| What order are the clauses run in? | `src/executor.ts` → `runCore()` (one line per clause) |
| How does a JOIN work? | `src/executor.ts` → `joinTables()` (nested loops) |
| How does GROUP BY work? | `src/executor.ts` → `groupRows()` (rows are put in a Map keyed by the group values) |
| How are constraints checked? | `src/database.ts` → `checkRow()` (types, NOT NULL, CHECK) and `checkKeys()` (PK, UNIQUE, FK) |
| How does ROLLBACK work? | `src/database.ts`: a snapshot is taken at COMMIT and restored on ROLLBACK |
| Where is the data saved? | `data/bookstore.json`, written on every COMMIT (write to a temp file, then rename) |
