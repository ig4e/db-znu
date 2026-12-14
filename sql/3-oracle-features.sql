/* ============================================================
   BONUS — Oracle features, and proof that every constraint is enforced.
   (Run after 1-schema-and-data.sql.)
   ============================================================ */

/* ---------- Constraints: each of these is SUPPOSED to fail ---------- */

-- B1: (C) Gender must be 'M' or 'F'  -> ORA-02290
INSERT INTO CUSTOMER VALUES (50, 'Test', 'User', 'X', DATE '2000-01-01', SYSDATE, 'Egypt');

-- B2: (D) Status must be one of the four allowed values  -> ORA-02290
INSERT INTO BOOK_ORDER VALUES (50, 1, 1, 1, SYSDATE, 'Lost');

-- B3: (E) Price must be between 50 and 500, and Pages > 10  -> ORA-02290
INSERT INTO BOOK VALUES (50, 'Too Expensive', 600, 100, 2025, 200, 1);
INSERT INTO BOOK VALUES (51, 'Too Short', 100, 5, 2025, 200, 1);

-- B4: (F) CatName is UNIQUE  -> ORA-00001
INSERT INTO CATEGORY (CatName) VALUES ('Fiction');

-- B5: (G) Fname is NOT NULL  -> ORA-01400
INSERT INTO AUTHOR VALUES (50, NULL, 'Nobody', 'Egypt');

-- B6: (A) duplicate primary key  -> ORA-00001
INSERT INTO AUTHOR VALUES (1, 'Another', 'Ahmed', 'Egypt');

-- B7: (B) foreign key: author 999 does not exist  -> ORA-02291
INSERT INTO BOOK VALUES (52, 'Ghost Book', 100, 100, 2025, 200, 999);

-- B8: (B) foreign key: a category that still has books cannot be deleted  -> ORA-02292
DELETE FROM CATEGORY WHERE CatId = 210;

-- B9: data types: text too long for VARCHAR2(30), and an impossible date
INSERT INTO AUTHOR VALUES (51, 'A name that is far too long for thirty', 'X', 'Egypt');
INSERT INTO CUSTOMER VALUES (51, 'Bad', 'Date', 'M', DATE '2025-02-30', SYSDATE, 'Egypt');

/* ---------- Transactions: COMMIT, ROLLBACK, SAVEPOINT ---------- */

-- B10: changes stay pending until COMMIT, and ROLLBACK undoes them
UPDATE BOOK SET Price = Price * 1.10 WHERE CatId = 210;
SELECT Title, Price FROM BOOK WHERE CatId = 210;
ROLLBACK;
SELECT Title, Price FROM BOOK WHERE CatId = 210;

-- B11: SAVEPOINT lets you undo only part of a transaction
INSERT INTO AUTHOR VALUES (60, 'Kept', 'Author', 'Egypt');
SAVEPOINT after_first;
INSERT INTO AUTHOR VALUES (61, 'Undone', 'Author', 'Egypt');
ROLLBACK TO SAVEPOINT after_first;
SELECT AuthId, Fname FROM AUTHOR WHERE AuthId >= 60;
ROLLBACK;

-- B12: ON DELETE CASCADE — deleting a customer also deletes their orders
SELECT COUNT(*) AS OrdersOfCustomer1 FROM BOOK_ORDER WHERE CustId = 1;
DELETE FROM CUSTOMER WHERE CustId = 1;
SELECT COUNT(*) AS OrdersOfCustomer1 FROM BOOK_ORDER WHERE CustId = 1;
ROLLBACK;

/* ---------- Sequences, identity and DUAL ---------- */

-- B13: a sequence — the classic Oracle way to auto-number rows
DROP SEQUENCE IF EXISTS order_seq;
CREATE SEQUENCE order_seq START WITH 100 INCREMENT BY 1;
SELECT order_seq.NEXTVAL AS FirstValue FROM DUAL;
SELECT order_seq.NEXTVAL AS SecondValue, order_seq.CURRVAL AS SameValue FROM DUAL;

-- B14: the identity column keeps counting: the next category gets CatId 211
INSERT INTO CATEGORY (CatName) VALUES ('Travel');
SELECT * FROM CATEGORY WHERE CatName = 'Travel';
ROLLBACK;

-- B15: DUAL, date arithmetic and conversion functions
SELECT SYSDATE AS Today,
       TO_CHAR(SYSDATE, 'DD-MON-YYYY') AS Formatted,
       ADD_MONTHS(SYSDATE, 6) AS InSixMonths,
       LAST_DAY(SYSDATE) AS EndOfMonth,
       TO_DATE('25/12/2025', 'DD/MM/YYYY') AS Christmas
FROM DUAL;

/* ---------- More Oracle query features ---------- */

-- B16: Top-N with FETCH FIRST — the 3 most expensive books
SELECT Title, Price FROM BOOK ORDER BY Price DESC FETCH FIRST 3 ROWS ONLY;

-- B17: ROWNUM — the first 3 rows
SELECT ROWNUM, Title FROM BOOK WHERE ROWNUM <= 3;

-- B18: MINUS — Q31 written with a set operator
SELECT AuthId FROM AUTHOR
MINUS
SELECT AuthId FROM BOOK WHERE PubYear = 2025;

-- B19: NVL, NVL2, DECODE and CASE
SELECT Fname,
       NVL(TO_CHAR(BirthDate, 'YYYY'), 'unknown') AS BirthYear,
       NVL2(BirthDate, 'has birthdate', 'missing') AS Info,
       DECODE(Gender, 'M', 'Male', 'F', 'Female') AS GenderName,
       CASE WHEN JoinDate < DATE '2024-01-01' THEN 'Old customer' ELSE 'New customer' END AS Seniority
FROM CUSTOMER;

-- B20: RIGHT OUTER JOIN — categories that have no books
SELECT c.CatName, b.Title
FROM BOOK b RIGHT JOIN CATEGORY c ON b.CatId = c.CatId
WHERE b.BookId IS NULL;

-- B21: correlated subquery — books more expensive than their category's average
SELECT b.Title, b.Price, b.CatId FROM BOOK b
WHERE b.Price > (SELECT AVG(x.Price) FROM BOOK x WHERE x.CatId = b.CatId);

-- B22: the data dictionary — every constraint created in Q1
SELECT constraint_name, constraint_type, table_name, search_condition, r_table_name
FROM user_constraints
ORDER BY table_name, constraint_type;

-- B23: DESCRIBE a table, like SQL*Plus
DESC BOOK;
