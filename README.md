# MiniDB Studio

A web SQL editor backed by an Oracle-style database engine written in TypeScript. The engine runs locally and uses no database library.

## Run

With Node.js 23.6 or newer and pnpm, run `pnpm start` and open [localhost:3000](http://localhost:3000). The compiled CSS is included. You can also run `node src/api/server.ts` directly without installing dependencies.

## Use Studio

- **Queries** contains the bookstore assignment (Q1–Q44) and bonus examples. Selecting an example runs it. **Setup → Rebuild database** replaces the bookstore tables with the sample data.
- **Schema** shows the tables. Click a name to see its `CREATE TABLE` SQL, or the arrow to inspect columns and keys.
- Press **Ctrl+Enter** or **Cmd+Enter** to run the editor. **Lexer** shows tokens, **Parser** shows the syntax tree or JSON, and **Executor** shows the steps and row counts from the last run.

Studio loads the bookstore on first use. Changes stay pending until `COMMIT` or `ROLLBACK`. Schema changes commit automatically. Committed data lives in `data/bookstore.json`.

## Project layout

```text
src/
├── api/server.ts       HTTP routes and Studio assets
└── engine/
    ├── database.ts     Script execution and statement dispatch
    ├── ast.ts          SQL statement and expression types
    ├── parser/         Tokens and grammar for statements, queries and expressions
    ├── query/          Joins, filters, grouping, projection and ordering
    ├── functions/      Built-in SQL functions and date handling
    ├── storage/        Catalog, schema, constraints, writes and transactions
    └── values.ts       SQL type conversion, comparison and NULL handling
web/
├── studio.js           Connects the editor, requests and result tabs
├── studio/             Editor, examples, schema browser and result views
└── styles.css          Tailwind source for studio.css
sql/                    Bookstore setup and sample queries
test/                   Tests by feature and shared database helpers
```

### Follow a query

1. [Studio](web/studio.js) sends the editor text to [`/api/query`](src/api/server.ts).
2. [`Database.execute`](src/engine/database.ts) calls [`parseScript`](src/engine/parser/statements.ts) to turn SQL into statements.
3. For a `SELECT`, [`runQueryBlock`](src/engine/query/select.ts) joins and filters rows, forms groups and computes the output columns. `runSelect` combines query blocks, sorts the rows and applies the limit.
4. For a write, follow [row changes](src/engine/storage/row-changes.ts) or [schema changes](src/engine/storage/schema-changes.ts). The [transaction manager](src/engine/storage/transactions.ts) handles snapshots, rollback and saving to disk.

## Development

Run `pnpm install --frozen-lockfile` to install TypeScript and Tailwind CSS. Use `pnpm test` and `pnpm typecheck` to check the engine. Run `pnpm css` after changing Tailwind classes or `web/styles.css`.
