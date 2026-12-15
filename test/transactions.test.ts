import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Database } from "../src/engine/database.ts";
import {
  createBookstore,
  queryError,
  queryRows,
  queryValue,
} from "./helpers.ts";

test("transactions: DML is pending until COMMIT; ROLLBACK and SAVEPOINT undo it; DDL auto-commits", () => {
  const db = createBookstore();
  db.execute("DELETE FROM BOOK_ORDER");
  assert.equal(db.pending, true);
  db.execute("ROLLBACK");
  assert.equal(queryValue(db, "SELECT COUNT(*) FROM BOOK_ORDER"), 16);

  db.execute(
    "INSERT INTO AUTHOR VALUES (70, 'A', 'B', 'X'); SAVEPOINT s1; INSERT INTO AUTHOR VALUES (71, 'C', 'D', 'X'); ROLLBACK TO s1; COMMIT;",
  );
  assert.deepEqual(
    queryRows(db, "SELECT AuthId FROM AUTHOR WHERE AuthId >= 70"),
    [{ AuthId: 70 }],
  );

  db.execute("DELETE FROM AUTHOR WHERE AuthId = 70");
  db.execute("CREATE TABLE X (A NUMBER)");
  db.execute("ROLLBACK");
  assert.equal(
    queryValue(db, "SELECT COUNT(*) FROM AUTHOR WHERE AuthId = 70"),
    0,
  );
});

test("a failing statement changes nothing (statement-level atomicity)", () => {
  const db = createBookstore();
  db.execute(
    "INSERT INTO AUTHOR VALUES (70, 'Ok', 'Row', 'Egypt'), (71, NULL, 'Bad', 'Egypt')",
  );
  assert.equal(
    queryValue(db, "SELECT COUNT(*) FROM AUTHOR WHERE AuthId >= 70"),
    0,
  );
  assert.match(
    queryError(db, "UPDATE BOOK SET Price = Price * 2"),
    /CK_BOOK_PRICE/,
  );
  assert.equal(queryValue(db, "SELECT MAX(Price) FROM BOOK"), 450);
});

test("only committed data survives reopening the database", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "minidb-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "db.json");
  const original = new Database(file);
  original.execute(
    "CREATE TABLE T (Id NUMBER GENERATED ALWAYS AS IDENTITY (START WITH 5 INCREMENT BY 5), Name VARCHAR2(10)); INSERT INTO T (Name) VALUES ('x'); COMMIT; INSERT INTO T (Name) VALUES ('lost');",
  );
  const reopened = new Database(file);
  reopened.execute("INSERT INTO T (Name) VALUES ('y')");
  assert.deepEqual(queryRows(reopened, "SELECT Name FROM T"), [
    { Name: "x" },
    { Name: "y" },
  ]);
  assert.equal(queryValue(reopened, "SELECT MIN(Id) FROM T"), 5);
  assert.match(
    queryError(reopened, "INSERT INTO T VALUES (1, 'z')"),
    /ORA-32795/,
  );
  assert.match(
    queryError(reopened, "INSERT INTO T (Name) VALUES ('far too long')"),
    /ORA-12899/,
  );
});
