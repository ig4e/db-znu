import assert from "node:assert/strict";
import { test } from "node:test";
import { Database } from "../src/engine/database.ts";
import {
  createBookstore,
  queryError,
  queryRows,
  queryValue,
} from "./helpers.ts";

test("identity column numbers categories from 200", () => {
  const db = createBookstore();
  assert.deepEqual(
    queryRows(
      db,
      "SELECT CatId FROM CATEGORY WHERE CatName IN ('Programming', 'Data Science') ORDER BY 1",
    ),
    [{ CatId: 200 }, { CatId: 210 }],
  );
});

test("constraints report Oracle error codes and constraint names", () => {
  const db = createBookstore();
  assert.match(
    queryError(
      db,
      "INSERT INTO CUSTOMER VALUES (99, 'A', 'B', 'X', NULL, NULL, NULL)",
    ),
    /ORA-02290.*CK_CUSTOMER_GENDER/,
  );
  assert.match(
    queryError(db, "INSERT INTO BOOK VALUES (99, 'X', 501, 100, 2025, 200, 1)"),
    /CK_BOOK_PRICE/,
  );
  assert.match(
    queryError(db, "INSERT INTO CATEGORY (CatName) VALUES ('Fiction')"),
    /ORA-00001.*UQ_CATEGORY_NAME/,
  );
  assert.equal(
    queryError(db, "INSERT INTO CATEGORY (CatName) VALUES ('FICTION')"),
    "",
  );
  assert.match(
    queryError(db, "INSERT INTO AUTHOR VALUES (99, 'A', NULL, 'Egypt')"),
    /ORA-01400/,
  );
  assert.match(
    queryError(db, "INSERT INTO BOOK VALUES (99, 'X', 100, 100, 2025, 999, 1)"),
    /ORA-02291.*FK_BOOK_CATEGORY/,
  );
  assert.match(
    queryError(db, "DELETE FROM AUTHOR WHERE AuthId = 1"),
    /ORA-02292.*FK_BOOK_AUTHOR/,
  );
  assert.match(queryError(db, "DROP TABLE AUTHOR"), /ORA-02449/);
  assert.match(queryError(db, "TRUNCATE TABLE CATEGORY"), /ORA-02266/);
  assert.match(
    queryError(db, "INSERT INTO AUTHOR VALUES (99, 'A', 'B')"),
    /ORA-00947/,
  );
  assert.match(queryError(db, "SELECT * FROM NOPE"), /ORA-00942/);
  assert.match(queryError(db, "SELECT Nope FROM BOOK"), /ORA-00904/);
  assert.equal(
    queryError(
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
  assert.deepEqual(queryRows(db, "SELECT Amount, Qty FROM T"), [
    { Amount: 12.35, Qty: 8 },
  ]);
  assert.match(queryError(db, "INSERT INTO T VALUES (1000, 1)"), /ORA-01438/);
});

test("ON DELETE CASCADE removes child rows", () => {
  const db = createBookstore();
  db.execute("DELETE FROM CUSTOMER WHERE CustId = 1");
  assert.equal(
    queryValue(db, "SELECT COUNT(*) FROM BOOK_ORDER WHERE CustId = 1"),
    0,
  );
});

test("sequences: NEXTVAL and CURRVAL", () => {
  const db = new Database();
  db.execute("CREATE SEQUENCE s START WITH 200 INCREMENT BY 1");
  assert.match(queryError(db, "SELECT s.CURRVAL FROM DUAL"), /ORA-08002/);
  assert.equal(queryValue(db, "SELECT s.NEXTVAL FROM DUAL"), 200);
  assert.equal(queryValue(db, "SELECT s.NEXTVAL FROM DUAL"), 201);
  assert.equal(queryValue(db, "SELECT s.CURRVAL FROM DUAL"), 201);
});

test("data dictionary views", () => {
  const db = createBookstore();
  assert.equal(
    queryValue(
      db,
      "SELECT num_rows FROM user_tables WHERE table_name = 'BOOK'",
    ),
    14,
  );
  assert.equal(
    queryValue(
      db,
      "SELECT COUNT(*) FROM user_constraints WHERE constraint_type = 'R'",
    ),
    4,
  );
  assert.equal(
    queryValue(
      db,
      "SELECT column_name FROM user_cons_columns WHERE constraint_name = 'PK_CATEGORY'",
    ),
    "CATID",
  );
});

test("foreign keys must reference a unique or primary key", () => {
  const db = new Database();
  queryRows(db, "CREATE TABLE ParentTable (id NUMBER)");
  assert.equal(
    queryError(
      db,
      "CREATE TABLE ChildTable (id NUMBER REFERENCES ParentTable(id))",
    ),
    "ORA-02270: no matching unique or primary key for this column-list in PARENTTABLE",
  );
  assert.deepEqual(
    db.schema().map((table) => table.name),
    ["ParentTable"],
  );
});
