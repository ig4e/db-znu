import assert from "node:assert/strict";
import { test } from "node:test";
import { Database } from "../src/engine/database.ts";
import {
  createBookstore,
  queryError,
  queryRows,
  queryValue,
} from "./helpers.ts";

test("Oracle expressions and functions", () => {
  const db = new Database();
  const evaluateExpression = (expr: string) =>
    queryValue(db, `SELECT ${expr} FROM DUAL`);
  assert.equal(evaluateExpression("2 + 3 * 4"), 14);
  assert.equal(evaluateExpression("'Ahmed' || ' ' || 'Ali'"), "Ahmed Ali");
  assert.equal(evaluateExpression("'A' || NULL"), "A");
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
  );
  assert.match(queryError(db, "SELECT 1 / 0 FROM DUAL"), /ORA-01476/);
  assert.match(queryError(db, "SELECT 'abc' + 1 FROM DUAL"), /ORA-01722/);
});

test("joins, set operators, grouping and subqueries", () => {
  const db = createBookstore();
  const empty = queryRows(
    db,
    "SELECT c.CatName FROM CATEGORY c LEFT JOIN BOOK b ON c.CatId = b.CatId WHERE b.BookId IS NULL ORDER BY c.CatName",
  );
  assert.deepEqual(
    empty.map((result) => result.CatName),
    ["Art", "Children", "Poetry", "Self-Help"],
  );
  assert.equal(
    queryRows(
      db,
      "SELECT c.CatName FROM BOOK b FULL OUTER JOIN CATEGORY c ON b.CatId = c.CatId",
    ).length,
    18,
  );
  const buyers = queryRows(
    db,
    "SELECT Fname FROM CUSTOMER c WHERE EXISTS (SELECT 1 FROM BOOK_ORDER o WHERE o.CustId = c.CustId AND o.Quantity >= 4) ORDER BY 1",
  );
  assert.deepEqual(buyers, [{ Fname: "Mohamed" }, { Fname: "Salma" }]);
  assert.equal(
    queryValue(
      db,
      "SELECT Title FROM BOOK WHERE Price = (SELECT MAX(Price) FROM BOOK)",
    ),
    "Data Mining Concepts",
  );
  assert.equal(
    queryRows(db, "SELECT AuthId FROM AUTHOR MINUS SELECT AuthId FROM BOOK")
      .length,
    1,
  );
  assert.equal(
    queryRows(db, "SELECT Country FROM AUTHOR UNION SELECT Country FROM AUTHOR")
      .length,
    7,
  );
  assert.deepEqual(
    queryRows(
      db,
      "SELECT Title FROM BOOK ORDER BY Pages DESC FETCH FIRST 1 ROWS ONLY",
    ),
    [{ Title: "Data Mining Concepts" }],
  );
  assert.deepEqual(
    queryRows(db, "SELECT ROWNUM AS n FROM BOOK WHERE ROWNUM <= 2"),
    [{ n: 1 }, { n: 2 }],
  );
  assert.equal(
    queryRows(db, "SELECT BirthDate FROM CUSTOMER ORDER BY BirthDate").at(-1)!
      .BirthDate,
    null,
  );
  assert.match(
    queryError(db, "SELECT Title, COUNT(*) FROM BOOK GROUP BY CatId"),
    /ORA-00979/,
  );
  assert.match(
    queryError(
      db,
      "SELECT CatId FROM BOOK b JOIN CATEGORY c ON b.CatId = c.CatId",
    ),
    /ORA-00918/,
  );
});

test("SQL comments are skipped outside string literals", () => {
  const sql = "/* setup */ SELECT '--' /* label */ FROM DUAL; -- done";
  assert.equal(queryValue(new Database(), sql), "--");
});

test("UNION ALL retains duplicates and INTERSECT removes them", () => {
  const db = new Database();
  const row = "SELECT 1 AS n FROM DUAL";
  const repeated = `${row} UNION ALL ${row}`;
  assert.deepEqual(queryRows(db, repeated), [{ n: 1 }, { n: 1 }]);
  assert.deepEqual(queryRows(db, `${repeated} INTERSECT ${row}`), [{ n: 1 }]);
});

test("helpful syntax errors", () => {
  const db = new Database();
  assert.match(queryError(db, "SELEC * FROM x"), /ORA-00900.*'SELEC'/);
  assert.match(queryError(db, "SELECT 1"), /Expected FROM near end of input/);
  assert.match(queryError(db, "SELECT (1 FROM DUAL"), /ORA-00907/);
});
