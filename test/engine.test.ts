import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Database } from "../src/engine/database.ts";

// Check the whole script and expose the final rows by column name for assertions.
function query(db: Database, sql: string) {
  const results = db.execute(sql);
  for (const result of results) assert.ifError(result.error);
  const { columns, rows } = results.at(-1)!;
  return rows.map((row) =>
    Object.fromEntries(columns.map((column, index) => [column, row[index]])),
  );
}

const bookstore = () => {
  const db = new Database();
  query(db, fs.readFileSync("sql/1-schema-and-data.sql", "utf8"));
  return db;
};
const errorOf = (db: Database, sql: string) =>
  db.execute(sql).at(-1)!.error ?? "";
const one = (db: Database, sql: string) => Object.values(query(db, sql)[0])[0];

test("every assignment query (Q3–Q44) runs without errors", () => {
  const db = bookstore();
  const results = db.execute(fs.readFileSync("sql/2-queries.sql", "utf8"));
  assert.equal(results.length, 43);
  assert.deepEqual(
    results
      .filter((result) => result.error)
      .map((result) => `${result.sql}: ${result.error}`),
    [],
  );
});

test("bonus script: exactly the 11 statements meant to fail do fail", () => {
  const db = bookstore();
  const failed = db
    .execute(fs.readFileSync("sql/3-oracle-features.sql", "utf8"))
    .filter((result) => result.error);
  assert.deepEqual(
    failed.map((result) => result.error!.slice(0, 9)),
    [
      "ORA-02290",
      "ORA-02290",
      "ORA-02290",
      "ORA-02290",
      "ORA-00001",
      "ORA-01400",
      "ORA-00001",
      "ORA-02291",
      "ORA-02292",
      "ORA-12899",
      "ORA-01858",
    ],
  );
});

test("identity column numbers categories from 200", () => {
  const db = bookstore();
  assert.deepEqual(
    query(
      db,
      "SELECT CatId FROM CATEGORY WHERE CatName IN ('Programming', 'Data Science') ORDER BY 1",
    ),
    [{ CatId: 200 }, { CatId: 210 }],
  );
});

test("constraints report Oracle error codes and constraint names", () => {
  const db = bookstore();
  assert.match(
    errorOf(
      db,
      "INSERT INTO CUSTOMER VALUES (99, 'A', 'B', 'X', NULL, NULL, NULL)",
    ),
    /ORA-02290.*CK_CUSTOMER_GENDER/,
  );
  assert.match(
    errorOf(db, "INSERT INTO BOOK VALUES (99, 'X', 501, 100, 2025, 200, 1)"),
    /CK_BOOK_PRICE/,
  );
  assert.match(
    errorOf(db, "INSERT INTO CATEGORY (CatName) VALUES ('Fiction')"),
    /ORA-00001.*UQ_CATEGORY_NAME/,
  );
  assert.equal(
    errorOf(db, "INSERT INTO CATEGORY (CatName) VALUES ('FICTION')"),
    "",
  ); // Oracle compares text case-sensitively
  assert.match(
    errorOf(db, "INSERT INTO AUTHOR VALUES (99, 'A', NULL, 'Egypt')"),
    /ORA-01400/,
  );
  assert.match(
    errorOf(db, "INSERT INTO BOOK VALUES (99, 'X', 100, 100, 2025, 999, 1)"),
    /ORA-02291.*FK_BOOK_CATEGORY/,
  );
  assert.match(
    errorOf(db, "DELETE FROM AUTHOR WHERE AuthId = 1"),
    /ORA-02292.*FK_BOOK_AUTHOR/,
  );
  assert.match(errorOf(db, "DROP TABLE AUTHOR"), /ORA-02449/);
  assert.match(errorOf(db, "TRUNCATE TABLE CATEGORY"), /ORA-02266/);
  assert.match(
    errorOf(db, "INSERT INTO AUTHOR VALUES (99, 'A', 'B')"),
    /ORA-00947/,
  );
  assert.match(errorOf(db, "SELECT * FROM NOPE"), /ORA-00942/);
  assert.match(errorOf(db, "SELECT Nope FROM BOOK"), /ORA-00904/);
  // NULL in a CHECKed column passes (unknown is not false)
  assert.equal(
    errorOf(
      db,
      "INSERT INTO CUSTOMER VALUES (99, 'A', 'B', NULL, NULL, NULL, NULL)",
    ),
    "",
  );
});

test("NUMBER(p,s) rounds to the scale and rejects values over the precision", () => {
  const db = new Database();
  db.execute("CREATE TABLE T (Amount NUMBER(5, 2), Qty NUMBER(3))");
  db.execute("INSERT INTO T VALUES (12.345, 7.6)");
  assert.deepEqual(query(db, "SELECT Amount, Qty FROM T"), [
    { Amount: 12.35, Qty: 8 },
  ]);
  assert.match(errorOf(db, "INSERT INTO T VALUES (1000, 1)"), /ORA-01438/);
});

test("transactions: DML is pending until COMMIT; ROLLBACK and SAVEPOINT undo it; DDL auto-commits", () => {
  const db = bookstore();
  db.execute("DELETE FROM BOOK_ORDER");
  assert.equal(db.pending, true);
  db.execute("ROLLBACK");
  assert.equal(one(db, "SELECT COUNT(*) FROM BOOK_ORDER"), 16);

  db.execute(
    "INSERT INTO AUTHOR VALUES (70, 'A', 'B', 'X'); SAVEPOINT s1; INSERT INTO AUTHOR VALUES (71, 'C', 'D', 'X'); ROLLBACK TO s1; COMMIT;",
  );
  assert.deepEqual(query(db, "SELECT AuthId FROM AUTHOR WHERE AuthId >= 70"), [
    { AuthId: 70 },
  ]);

  db.execute("DELETE FROM AUTHOR WHERE AuthId = 70");
  db.execute("CREATE TABLE X (A NUMBER)"); // DDL commits the pending delete
  db.execute("ROLLBACK");
  assert.equal(one(db, "SELECT COUNT(*) FROM AUTHOR WHERE AuthId = 70"), 0);
});

test("a failing statement changes nothing (statement-level atomicity)", () => {
  const db = bookstore();
  db.execute(
    "INSERT INTO AUTHOR VALUES (70, 'Ok', 'Row', 'Egypt'), (71, NULL, 'Bad', 'Egypt')",
  );
  assert.equal(one(db, "SELECT COUNT(*) FROM AUTHOR WHERE AuthId >= 70"), 0);
  assert.match(
    errorOf(db, "UPDATE BOOK SET Price = Price * 2"),
    /CK_BOOK_PRICE/,
  ); // some prices would pass 500
  assert.equal(one(db, "SELECT MAX(Price) FROM BOOK"), 450);
});

test("ON DELETE CASCADE removes child rows", () => {
  const db = bookstore();
  db.execute("DELETE FROM CUSTOMER WHERE CustId = 1");
  assert.equal(one(db, "SELECT COUNT(*) FROM BOOK_ORDER WHERE CustId = 1"), 0);
});

test("committed data is saved to disk; uncommitted data is not", () => {
  const file = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "minidb-")),
    "db.json",
  );
  const original = new Database(file);
  original.execute(
    "CREATE TABLE T (Id NUMBER GENERATED ALWAYS AS IDENTITY (START WITH 5 INCREMENT BY 5), Name VARCHAR2(10)); INSERT INTO T (Name) VALUES ('x'); COMMIT; INSERT INTO T (Name) VALUES ('lost');",
  );
  const reopened = new Database(file);
  reopened.execute("INSERT INTO T (Name) VALUES ('y')");
  assert.deepEqual(query(reopened, "SELECT Name FROM T"), [
    { Name: "x" },
    { Name: "y" },
  ]); // 'lost' was never committed
  assert.equal(one(reopened, "SELECT MIN(Id) FROM T"), 5);
  assert.match(errorOf(reopened, "INSERT INTO T VALUES (1, 'z')"), /ORA-32795/);
  assert.match(
    errorOf(reopened, "INSERT INTO T (Name) VALUES ('far too long')"),
    /ORA-12899/,
  );
});

test("sequences: NEXTVAL and CURRVAL", () => {
  const db = new Database();
  db.execute("CREATE SEQUENCE s START WITH 200 INCREMENT BY 1");
  assert.match(errorOf(db, "SELECT s.CURRVAL FROM DUAL"), /ORA-08002/);
  assert.equal(one(db, "SELECT s.NEXTVAL FROM DUAL"), 200);
  assert.equal(one(db, "SELECT s.NEXTVAL FROM DUAL"), 201);
  assert.equal(one(db, "SELECT s.CURRVAL FROM DUAL"), 201);
});

test("Oracle expressions and functions", () => {
  const db = new Database();
  const evaluateExpression = (expr: string) =>
    one(db, `SELECT ${expr} FROM DUAL`);
  assert.equal(evaluateExpression("2 + 3 * 4"), 14);
  assert.equal(evaluateExpression("'Ahmed' || ' ' || 'Ali'"), "Ahmed Ali");
  assert.equal(evaluateExpression("'A' || NULL"), "A"); // NULL acts as '' in ||
  assert.equal(evaluateExpression("NULL + 1"), null);
  assert.equal(evaluateExpression("NVL(NULL, 5)"), 5);
  assert.equal(evaluateExpression("NVL2(NULL, 'a', 'b')"), "b");
  assert.equal(
    evaluateExpression("DECODE(2, 1, 'one', 2, 'two', 'other')"),
    "two",
  );
  assert.equal(evaluateExpression("SUBSTR('Mohamed', -3)"), "med");
  assert.equal(evaluateExpression("INITCAP('hello world')"), "Hello World");
  assert.equal(evaluateExpression("LPAD('7', 3, '0')"), "007");
  assert.equal(
    evaluateExpression("MONTHS_BETWEEN(DATE '2025-03-15', DATE '2025-01-15')"),
    2,
  );
  assert.equal(
    evaluateExpression(
      "TRUNC(MONTHS_BETWEEN(DATE '2026-01-01', DATE '2000-12-31') / 12)",
    ),
    25,
  );
  assert.equal(
    evaluateExpression("ADD_MONTHS(DATE '2025-01-31', 1)"),
    "2025-02-28",
  );
  assert.equal(
    evaluateExpression("EXTRACT(YEAR FROM DATE '2025-07-01')"),
    2025,
  );
  assert.equal(
    evaluateExpression("TO_CHAR(DATE '2025-01-14', 'DD-MON-YYYY')"),
    "14-JAN-2025",
  );
  assert.equal(
    evaluateExpression("TO_DATE('14/01/2025', 'DD/MM/YYYY')"),
    "2025-01-14",
  );
  assert.equal(evaluateExpression("TO_CHAR(1234.5, '9,999.99')"), "1,234.50");
  assert.equal(evaluateExpression("CAST('42' AS NUMBER) + 1"), 43);
  assert.equal(evaluateExpression("GREATEST(3, 9, 4)"), 9);
  assert.equal(
    evaluateExpression(
      "CASE WHEN 3 NOT IN (1, 2, NULL) THEN 'yes' ELSE 'unknown' END",
    ),
    "unknown",
  ); // the NOT IN + NULL trap
  assert.match(errorOf(db, "SELECT 1 / 0 FROM DUAL"), /ORA-01476/);
  assert.match(errorOf(db, "SELECT 'abc' + 1 FROM DUAL"), /ORA-01722/);
});

test("joins, set operators, grouping and subqueries", () => {
  const db = bookstore();
  const empty = query(
    db,
    "SELECT c.CatName FROM CATEGORY c LEFT JOIN BOOK b ON c.CatId = b.CatId WHERE b.BookId IS NULL ORDER BY c.CatName",
  );
  assert.deepEqual(
    empty.map((result) => result.CatName),
    ["Art", "Children", "Poetry", "Self-Help"],
  );
  assert.equal(
    query(
      db,
      "SELECT c.CatName FROM BOOK b FULL OUTER JOIN CATEGORY c ON b.CatId = c.CatId",
    ).length,
    18,
  );
  const buyers = query(
    db,
    "SELECT Fname FROM CUSTOMER c WHERE EXISTS (SELECT 1 FROM BOOK_ORDER o WHERE o.CustId = c.CustId AND o.Quantity >= 4) ORDER BY 1",
  );
  assert.deepEqual(buyers, [{ Fname: "Mohamed" }, { Fname: "Salma" }]);
  assert.equal(
    one(
      db,
      "SELECT Title FROM BOOK WHERE Price = (SELECT MAX(Price) FROM BOOK)",
    ),
    "Data Mining Concepts",
  );
  assert.equal(
    query(db, "SELECT AuthId FROM AUTHOR MINUS SELECT AuthId FROM BOOK").length,
    1,
  );
  assert.equal(
    query(db, "SELECT Country FROM AUTHOR UNION SELECT Country FROM AUTHOR")
      .length,
    7,
  );
  assert.deepEqual(
    query(
      db,
      "SELECT Title FROM BOOK ORDER BY Pages DESC FETCH FIRST 1 ROWS ONLY",
    ),
    [{ Title: "Data Mining Concepts" }],
  );
  assert.deepEqual(
    query(db, "SELECT ROWNUM AS n FROM BOOK WHERE ROWNUM <= 2"),
    [{ n: 1 }, { n: 2 }],
  );
  // Oracle sorts NULLs last in ascending order
  assert.equal(
    query(db, "SELECT BirthDate FROM CUSTOMER ORDER BY BirthDate").at(-1)!
      .BirthDate,
    null,
  );
  assert.match(
    errorOf(db, "SELECT Title, COUNT(*) FROM BOOK GROUP BY CatId"),
    /ORA-00979/,
  );
  assert.match(
    errorOf(
      db,
      "SELECT CatId FROM BOOK b JOIN CATEGORY c ON b.CatId = c.CatId",
    ),
    /ORA-00918/,
  );
});

test("data dictionary views", () => {
  const db = bookstore();
  assert.equal(
    one(db, "SELECT num_rows FROM user_tables WHERE table_name = 'BOOK'"),
    14,
  );
  assert.equal(
    one(
      db,
      "SELECT COUNT(*) FROM user_constraints WHERE constraint_type = 'R'",
    ),
    4,
  );
  assert.equal(
    one(
      db,
      "SELECT column_name FROM user_cons_columns WHERE constraint_name = 'PK_CATEGORY'",
    ),
    "CATID",
  );
});

test("helpful syntax errors", () => {
  const db = new Database();
  assert.match(errorOf(db, "SELEC * FROM x"), /ORA-00900.*'SELEC'/);
  assert.match(errorOf(db, "SELECT 1"), /Expected FROM near end of input/);
  assert.match(errorOf(db, "SELECT (1 FROM DUAL"), /ORA-00907/);
});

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
  const db = bookstore();
  query(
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
  query(copy, sql);
  assert.deepEqual(
    copy.schema(),
    tables.map((table) => ({ ...table, rows: 0 })),
  );
  assert.deepEqual(query(copy, tables.at(-1)!.selectSql), []);

  query(db, "DROP TABLE CATEGORY CASCADE CONSTRAINTS");
  assert.doesNotMatch(
    db.schema().find((table) => table.name === "BOOK")!.sql,
    /FK_BOOK_CATEGORY/,
  );
});
