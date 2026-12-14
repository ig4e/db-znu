# MiniDB Studio

A web SQL editor backed by an Oracle-style database engine written in TypeScript. The engine runs locally and uses no database library.

- [Inside MiniDB](WALKTHROUGH.md) starts with programming and SQL basics and follows a query through the code.
- [MiniDB Internals](ENGINEERING.md) ([PDF](MiniDB-Internals.pdf)) assumes JavaScript and TypeScript experience and covers query execution, storage structures, planning and transactions.

## Run

With Node.js 23.6 or newer, run `npm start` and open [localhost:3000](http://localhost:3000). The compiled CSS is included. No install or build is needed to use Studio.

## Use Studio

- **Queries** contains the bookstore assignment (Q1–Q44) and bonus examples. Selecting an example runs it. **Setup → Rebuild database** replaces the bookstore tables with the sample data.
- **Schema** shows the tables. Click a name to see its `CREATE TABLE` SQL, or the arrow to inspect columns and keys.
- Press **Ctrl+Enter** or **Cmd+Enter** to run the editor. **Lexer** shows tokens, **Parser** shows the syntax tree or JSON, and **Executor** shows the steps and row counts from the last run.

Studio loads the bookstore on first use. Changes stay pending until `COMMIT` or `ROLLBACK`. Schema changes commit automatically. Committed data lives in `data/bookstore.json`.

## Project layout

```text
src/
├── api/       HTTP server and Studio endpoints
└── engine/    SQL parsing, execution, constraints and storage
web/           Browser interface and Tailwind styles
sql/           Bookstore schema, sample data and queries
test/          Engine tests
```

## Development

Run `npm ci` to install TypeScript and Tailwind CSS. Use `npm test` and `npm run typecheck` to check the engine. Run `npm run css` after changing Tailwind classes or `web/styles.css`.
