import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Database } from '../src/database.ts';

const bookstore = () => {
  const db = new Database();
  const results = db.execute(fs.readFileSync('sql/1-schema-and-data.sql', 'utf8'));
  assert.deepEqual(results.filter((r) => r.error).map((r) => r.error), []);
  return db;
};
const errorOf = (db: Database, sql: string) => db.execute(sql).at(-1)!.error ?? '';
const one = (db: Database, sql: string) => Object.values(db.query(sql)[0])[0];

test('every assignment query (Q3–Q44) runs without errors', () => {
  const db = bookstore();
  const results = db.execute(fs.readFileSync('sql/2-queries.sql', 'utf8'));
  assert.equal(results.length, 43);
  assert.deepEqual(results.filter((r) => r.error).map((r) => `${r.sql}: ${r.error}`), []);
});

test('bonus script: exactly the 11 statements meant to fail do fail', () => {
  const db = bookstore();
  const failed = db.execute(fs.readFileSync('sql/3-oracle-features.sql', 'utf8')).filter((r) => r.error);
  assert.deepEqual(failed.map((r) => r.error!.slice(0, 9)), [
    'ORA-02290', 'ORA-02290', 'ORA-02290', 'ORA-02290', 'ORA-00001', 'ORA-01400',
    'ORA-00001', 'ORA-02291', 'ORA-02292', 'ORA-12899', 'ORA-01858',
  ]);
});

test('identity column numbers categories from 200', () => {
  const db = bookstore();
  assert.deepEqual(db.query("SELECT CatId FROM CATEGORY WHERE CatName IN ('Programming', 'Data Science') ORDER BY 1"), [
    { CatId: 200 }, { CatId: 210 },
  ]);
});

test('constraints report Oracle error codes and constraint names', () => {
  const db = bookstore();
  assert.match(errorOf(db, "INSERT INTO CUSTOMER VALUES (99, 'A', 'B', 'X', NULL, NULL, NULL)"), /ORA-02290.*CK_CUSTOMER_GENDER/);
  assert.match(errorOf(db, "INSERT INTO BOOK VALUES (99, 'X', 501, 100, 2025, 200, 1)"), /CK_BOOK_PRICE/);
  assert.match(errorOf(db, "INSERT INTO CATEGORY (CatName) VALUES ('Fiction')"), /ORA-00001.*UQ_CATEGORY_NAME/);
  assert.equal(errorOf(db, "INSERT INTO CATEGORY (CatName) VALUES ('FICTION')"), ''); // Oracle compares text case-sensitively
  assert.match(errorOf(db, "INSERT INTO AUTHOR VALUES (99, 'A', NULL, 'Egypt')"), /ORA-01400/);
  assert.match(errorOf(db, "INSERT INTO BOOK VALUES (99, 'X', 100, 100, 2025, 999, 1)"), /ORA-02291.*FK_BOOK_CATEGORY/);
  assert.match(errorOf(db, 'DELETE FROM AUTHOR WHERE AuthId = 1'), /ORA-02292.*FK_BOOK_AUTHOR/);
  assert.match(errorOf(db, 'DROP TABLE AUTHOR'), /ORA-02449/);
  assert.match(errorOf(db, 'TRUNCATE TABLE CATEGORY'), /ORA-02266/);
  assert.match(errorOf(db, "INSERT INTO AUTHOR VALUES (99, 'A', 'B')"), /ORA-00947/);
  assert.match(errorOf(db, 'SELECT * FROM NOPE'), /ORA-00942/);
  assert.match(errorOf(db, 'SELECT Nope FROM BOOK'), /ORA-00904/);
  // NULL in a CHECKed column passes (unknown is not false)
  assert.equal(errorOf(db, "INSERT INTO CUSTOMER VALUES (99, 'A', 'B', NULL, NULL, NULL, NULL)"), '');
});

test('NUMBER(p,s) rounds to the scale and rejects values over the precision', () => {
  const db = new Database();
  db.execute('CREATE TABLE T (Amount NUMBER(5, 2), Qty NUMBER(3))');
  db.execute('INSERT INTO T VALUES (12.345, 7.6)');
  assert.deepEqual(db.query('SELECT Amount, Qty FROM T'), [{ Amount: 12.35, Qty: 8 }]);
  assert.match(errorOf(db, 'INSERT INTO T VALUES (1000, 1)'), /ORA-01438/);
});

test('transactions: DML is pending until COMMIT; ROLLBACK and SAVEPOINT undo it; DDL auto-commits', () => {
  const db = bookstore();
  db.execute('DELETE FROM BOOK_ORDER');
  assert.equal(db.pending, true);
  db.execute('ROLLBACK');
  assert.equal(one(db, 'SELECT COUNT(*) FROM BOOK_ORDER'), 16);

  db.execute("INSERT INTO AUTHOR VALUES (70, 'A', 'B', 'X'); SAVEPOINT s1; INSERT INTO AUTHOR VALUES (71, 'C', 'D', 'X'); ROLLBACK TO s1; COMMIT;");
  assert.deepEqual(db.query('SELECT AuthId FROM AUTHOR WHERE AuthId >= 70'), [{ AuthId: 70 }]);

  db.execute('DELETE FROM AUTHOR WHERE AuthId = 70');
  db.execute('CREATE TABLE X (A NUMBER)'); // DDL commits the pending delete
  db.execute('ROLLBACK');
  assert.equal(one(db, 'SELECT COUNT(*) FROM AUTHOR WHERE AuthId = 70'), 0);
});

test('a failing statement changes nothing (statement-level atomicity)', () => {
  const db = bookstore();
  db.execute("INSERT INTO AUTHOR VALUES (70, 'Ok', 'Row', 'Egypt'), (71, NULL, 'Bad', 'Egypt')");
  assert.equal(one(db, 'SELECT COUNT(*) FROM AUTHOR WHERE AuthId >= 70'), 0);
  assert.match(errorOf(db, 'UPDATE BOOK SET Price = Price * 2'), /CK_BOOK_PRICE/); // some prices would pass 500
  assert.equal(one(db, 'SELECT MAX(Price) FROM BOOK'), 450);
});

test('ON DELETE CASCADE removes child rows', () => {
  const db = bookstore();
  db.execute('DELETE FROM CUSTOMER WHERE CustId = 1');
  assert.equal(one(db, 'SELECT COUNT(*) FROM BOOK_ORDER WHERE CustId = 1'), 0);
});

test('committed data is saved to disk; uncommitted data is not', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'minidb-')), 'db.json');
  const a = new Database(file);
  a.execute("CREATE TABLE T (Id NUMBER GENERATED ALWAYS AS IDENTITY (START WITH 5 INCREMENT BY 5), Name VARCHAR2(10)); INSERT INTO T (Name) VALUES ('x'); COMMIT; INSERT INTO T (Name) VALUES ('lost');");
  const b = new Database(file);
  b.execute("INSERT INTO T (Name) VALUES ('y')");
  assert.deepEqual(b.query('SELECT Name FROM T'), [{ Name: 'x' }, { Name: 'y' }]); // 'lost' was never committed
  assert.equal(one(b, 'SELECT MIN(Id) FROM T'), 5);
  assert.match(errorOf(b, "INSERT INTO T VALUES (1, 'z')"), /ORA-32795/);
  assert.match(errorOf(b, "INSERT INTO T (Name) VALUES ('far too long')"), /ORA-12899/);
});

test('sequences: NEXTVAL and CURRVAL', () => {
  const db = new Database();
  db.execute('CREATE SEQUENCE s START WITH 200 INCREMENT BY 1');
  assert.match(errorOf(db, 'SELECT s.CURRVAL FROM DUAL'), /ORA-08002/);
  assert.equal(one(db, 'SELECT s.NEXTVAL FROM DUAL'), 200);
  assert.equal(one(db, 'SELECT s.NEXTVAL FROM DUAL'), 201);
  assert.equal(one(db, 'SELECT s.CURRVAL FROM DUAL'), 201);
});

test('Oracle expressions and functions', () => {
  const db = new Database();
  const v = (expr: string) => one(db, `SELECT ${expr} FROM DUAL`);
  assert.equal(v('2 + 3 * 4'), 14);
  assert.equal(v("'Ahmed' || ' ' || 'Ali'"), 'Ahmed Ali');
  assert.equal(v("'A' || NULL"), 'A'); // NULL acts as '' in ||
  assert.equal(v('NULL + 1'), null);
  assert.equal(v('NVL(NULL, 5)'), 5);
  assert.equal(v("NVL2(NULL, 'a', 'b')"), 'b');
  assert.equal(v("DECODE(2, 1, 'one', 2, 'two', 'other')"), 'two');
  assert.equal(v("SUBSTR('Mohamed', -3)"), 'med');
  assert.equal(v("INITCAP('hello world')"), 'Hello World');
  assert.equal(v("LPAD('7', 3, '0')"), '007');
  assert.equal(v("MONTHS_BETWEEN(DATE '2025-03-15', DATE '2025-01-15')"), 2);
  assert.equal(v("TRUNC(MONTHS_BETWEEN(DATE '2026-01-01', DATE '2000-12-31') / 12)"), 25);
  assert.equal(v("ADD_MONTHS(DATE '2025-01-31', 1)"), '2025-02-28');
  assert.equal(v("EXTRACT(YEAR FROM DATE '2025-07-01')"), 2025);
  assert.equal(v("TO_CHAR(DATE '2025-01-14', 'DD-MON-YYYY')"), '14-JAN-2025');
  assert.equal(v("TO_DATE('14/01/2025', 'DD/MM/YYYY')"), '2025-01-14');
  assert.equal(v("TO_CHAR(1234.5, '9,999.99')"), '1,234.50');
  assert.equal(v("CAST('42' AS NUMBER) + 1"), 43);
  assert.equal(v('GREATEST(3, 9, 4)'), 9);
  assert.equal(v("CASE WHEN 3 NOT IN (1, 2, NULL) THEN 'yes' ELSE 'unknown' END"), 'unknown'); // the NOT IN + NULL trap
  assert.match(errorOf(db, 'SELECT 1 / 0 FROM DUAL'), /ORA-01476/);
  assert.match(errorOf(db, "SELECT 'abc' + 1 FROM DUAL"), /ORA-01722/);
});

test('joins, set operators, grouping and subqueries', () => {
  const db = bookstore();
  const empty = db.query('SELECT c.CatName FROM CATEGORY c LEFT JOIN BOOK b ON c.CatId = b.CatId WHERE b.BookId IS NULL ORDER BY c.CatName');
  assert.deepEqual(empty.map((r) => r.CatName), ['Art', 'Children', 'Poetry', 'Self-Help']);
  assert.equal(db.query('SELECT c.CatName FROM BOOK b FULL OUTER JOIN CATEGORY c ON b.CatId = c.CatId').length, 18);
  const buyers = db.query('SELECT Fname FROM CUSTOMER c WHERE EXISTS (SELECT 1 FROM BOOK_ORDER o WHERE o.CustId = c.CustId AND o.Quantity >= 4) ORDER BY 1');
  assert.deepEqual(buyers, [{ Fname: 'Mohamed' }, { Fname: 'Salma' }]);
  assert.equal(one(db, 'SELECT Title FROM BOOK WHERE Price = (SELECT MAX(Price) FROM BOOK)'), 'Data Mining Concepts');
  assert.equal(db.query('SELECT AuthId FROM AUTHOR MINUS SELECT AuthId FROM BOOK').length, 1);
  assert.equal(db.query('SELECT Country FROM AUTHOR UNION SELECT Country FROM AUTHOR').length, 7);
  assert.deepEqual(db.query('SELECT Title FROM BOOK ORDER BY Pages DESC FETCH FIRST 1 ROWS ONLY'), [{ Title: 'Data Mining Concepts' }]);
  assert.deepEqual(db.query('SELECT ROWNUM AS n FROM BOOK WHERE ROWNUM <= 2'), [{ n: 1 }, { n: 2 }]);
  // Oracle sorts NULLs last in ascending order
  assert.equal(db.query('SELECT BirthDate FROM CUSTOMER ORDER BY BirthDate').at(-1)!.BirthDate, null);
  assert.match(errorOf(db, 'SELECT Title, COUNT(*) FROM BOOK GROUP BY CatId'), /ORA-00979/);
  assert.match(errorOf(db, 'SELECT CatId FROM BOOK b JOIN CATEGORY c ON b.CatId = c.CatId'), /ORA-00918/);
});

test('data dictionary views', () => {
  const db = bookstore();
  assert.equal(one(db, "SELECT num_rows FROM user_tables WHERE table_name = 'BOOK'"), 14);
  assert.equal(one(db, "SELECT COUNT(*) FROM user_constraints WHERE constraint_type = 'R'"), 4);
  assert.equal(one(db, "SELECT column_name FROM user_cons_columns WHERE constraint_name = 'PK_CATEGORY'"), 'CATID');
});

test('helpful syntax errors', () => {
  const db = new Database();
  assert.match(errorOf(db, 'SELEC * FROM x'), /ORA-00900.*'SELEC'/);
  assert.match(errorOf(db, 'SELECT 1'), /Expected FROM near end of input/);
  assert.match(errorOf(db, 'SELECT (1 FROM DUAL'), /ORA-00907/);
});
