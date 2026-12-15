import assert from "node:assert/strict";
import { test } from "node:test";
import { Database } from "../src/engine/database.ts";
import { createBookstore, queryRows } from "./helpers.ts";

test("Studio traces actual intermediate row counts and isolates statements", () => {
  const db = new Database();
  db.execute(
    "CREATE TABLE t (n NUMBER); INSERT INTO t VALUES (1); INSERT INTO t VALUES (2); INSERT INTO t VALUES (2);",
  );
  const [query, failed, undo] = db.execute(
    `
    SELECT a.n, COUNT(*) FROM t a JOIN t b ON a.n = b.n
    WHERE a.n > 1 GROUP BY a.n HAVING COUNT(*) > 1 ORDER BY a.n FETCH FIRST 1 ROW ONLY;
    SELECT 1 / 0 FROM t;
    ROLLBACK;
  `,
    true,
  );
  assert.deepEqual(query.rows, [[2, 4]]);
  assert.deepEqual(
    query.trace?.map((step) => [step.stage, step.count]),
    [
      ["FROM", 3],
      ["INNER JOIN", 5],
      ["WHERE", 4],
      ["GROUP BY", 1],
      ["HAVING", 1],
      ["SELECT", 1],
      ["ORDER BY", 1],
      ["FETCH FIRST", 1],
    ],
  );
  assert.ok(failed.error);
  assert.deepEqual(
    failed.trace?.map((step) => step.stage),
    ["FROM"],
  );
  assert.equal(undo.trace?.[0].stage, "ROLLBACK");
  assert.equal(db.execute("SELECT * FROM t")[0].trace, undefined);
});

test("Studio table SQL recreates the live schema, including defaults, constraints and quoted names", () => {
  const db = createBookstore();
  queryRows(
    db,
    'CREATE TABLE "Order Notes" ("From" NUMBER PRIMARY KEY, note VARCHAR2(50) DEFAULT \'note\')',
  );
  const tables = db.schema();
  const sql = tables.map((table) => table.sql).join("\n");
  assert.match(sql, /START WITH 200 INCREMENT BY 1/);
  assert.match(sql, /CONSTRAINT NN_CATEGORY_NAME NOT NULL/);
  assert.match(sql, /ON DELETE CASCADE/);
  assert.match(sql, /DEFAULT SYSDATE/);
  const copy = new Database();
  queryRows(copy, sql);
  assert.deepEqual(
    copy.schema(),
    tables.map((table) => ({ ...table, rows: 0 })),
  );
  assert.deepEqual(queryRows(copy, tables.at(-1)!.selectSql), []);

  queryRows(db, "DROP TABLE CATEGORY CASCADE CONSTRAINTS");
  assert.doesNotMatch(
    db.schema().find((table) => table.name === "BOOK")!.sql,
    /FK_BOOK_CATEGORY/,
  );
});
