/* ============================================================
   PARTS 2–4 — QUERIES (Oracle SQL; run 1-schema-and-data.sql first)
   ============================================================ */

/* ---------- Part 2: Selection, Filtering & Sorting ---------- */

-- Q3: all customers
SELECT * FROM CUSTOMER;

-- Q4: categories, descending by name
SELECT * FROM CATEGORY ORDER BY CatName DESC;

-- Q5: male customers
SELECT * FROM CUSTOMER WHERE Gender = 'M';

-- Q6: female customers older than 180 months (15 years)
SELECT * FROM CUSTOMER WHERE Gender = 'F' AND MONTHS_BETWEEN(SYSDATE, BirthDate) > 180;

-- Q7: books priced between 150 and 300
SELECT * FROM BOOK WHERE Price BETWEEN 150 AND 300;

-- Q8: books priced 100, 150, 250 or 400
SELECT * FROM BOOK WHERE Price IN (100, 150, 250, 400);

-- Q9: full names of customers from a specific country
SELECT Fname || ' ' || Lname AS FullName, Country FROM CUSTOMER WHERE Country = 'Egypt';

-- Q10: number of orders with no OrderDate yet
SELECT COUNT(*) AS OrdersWithoutDate FROM BOOK_ORDER WHERE OrderDate IS NULL;

-- Q11: total price of books in category 210, and the total order value for that category
SELECT SUM(Price) AS TotalPrice FROM BOOK WHERE CatId = 210;
SELECT SUM(b.Price * o.Quantity) AS TotalOrderValue
FROM BOOK_ORDER o JOIN BOOK b ON o.BookId = b.BookId
WHERE b.CatId = 210;

-- Q12: books published in 2024, ascending by title
SELECT * FROM BOOK WHERE PubYear = 2024 ORDER BY Title;

-- Q13: id and name of male customers
SELECT CustId, Fname, Lname FROM CUSTOMER WHERE Gender = 'M';

-- Q14: customers with a missing BirthDate
SELECT CustId, Fname, Lname FROM CUSTOMER WHERE BirthDate IS NULL;

-- Q15: customers by JoinDate, then Lname
SELECT * FROM CUSTOMER ORDER BY JoinDate ASC, Lname ASC;

-- Q16: 'Delivered' orders in 2025
SELECT * FROM BOOK_ORDER WHERE Status = 'Delivered' AND EXTRACT(YEAR FROM OrderDate) = 2025;

-- Q17: books by price (desc), then title (asc)
SELECT * FROM BOOK ORDER BY Price DESC, Title ASC;

-- Q18: 'Pending' orders in 2025
SELECT * FROM BOOK_ORDER
WHERE Status = 'Pending' AND OrderDate BETWEEN DATE '2025-01-01' AND DATE '2025-12-31';

-- Q19: Fname starts with 'Moh' and Lname ends with 'sh'
SELECT * FROM CUSTOMER WHERE Fname LIKE 'Moh%' AND Lname LIKE '%sh';

-- Q20: titles containing 'Data'
SELECT * FROM BOOK WHERE Title LIKE '%Data%';


/* ---------- Part 3: String, Date & Arithmetic Functions ---------- */

-- Q21: one FullName column (|| or nested CONCAT — Oracle's CONCAT takes two arguments)
SELECT CONCAT(CONCAT(Fname, ' '), Lname) AS FullName FROM CUSTOMER;

-- Q22: Fname in upper case, Lname in lower case
SELECT UPPER(Fname) AS Fname, LOWER(Lname) AS Lname FROM CUSTOMER;

-- Q23: age in years based on today's date
SELECT Fname, Lname, BirthDate, TRUNC(MONTHS_BETWEEN(SYSDATE, BirthDate) / 12) AS Customer_Age FROM CUSTOMER;

-- Q24: first 3 and last 3 characters of Fname (a negative start counts from the end)
SELECT Fname, SUBSTR(Fname, 1, 3) AS First3, SUBSTR(Fname, -3) AS Last3 FROM CUSTOMER;

-- Q25: Fname starts with 'A'
SELECT * FROM CUSTOMER WHERE Fname LIKE 'A%';

-- Q26: Lname longer than 5 characters
SELECT * FROM CUSTOMER WHERE LENGTH(Lname) > 5;

-- Q27: years remaining until each customer turns 30 (0 if already 30 or older)
SELECT Fname, Lname,
       TRUNC(MONTHS_BETWEEN(SYSDATE, BirthDate) / 12) AS Age,
       GREATEST(0, 30 - TRUNC(MONTHS_BETWEEN(SYSDATE, BirthDate) / 12)) AS YearsUntil30
FROM CUSTOMER;

-- Q28: price after a 10% increase and after a 10% discount
SELECT Title, Price, Price * 1.10 AS After10Increase, Price * 0.90 AS After10Discount FROM BOOK;

-- Q29: total price of category 210 and the total after a 15% increase
SELECT CatId, SUM(Price) AS Total, SUM(Price) * 1.15 AS TotalAfter15
FROM BOOK WHERE CatId = 210 GROUP BY CatId;


/* ---------- Part 4: Joins, Aggregations & Grouping ---------- */

-- Q30: books by author 'Khalil' published in 2024 and 2025
SELECT b.Title, b.PubYear, a.Fname || ' ' || a.Lname AS Author
FROM BOOK b INNER JOIN AUTHOR a ON b.AuthId = a.AuthId
WHERE a.Lname = 'Khalil' AND b.PubYear IN (2024, 2025)
ORDER BY b.PubYear;

-- Q31: authors with no book published in 2025
SELECT Fname, Lname FROM AUTHOR
WHERE AuthId NOT IN (SELECT AuthId FROM BOOK WHERE PubYear = 2025);

-- Q32: categories with fewer than 5 books (LEFT JOIN keeps categories with 0 books)
SELECT c.CatName, COUNT(b.BookId) AS Books
FROM CATEGORY c LEFT JOIN BOOK b ON c.CatId = b.CatId
GROUP BY c.CatName
HAVING COUNT(b.BookId) < 5;

-- Q33: number of orders per Status for 2024 and 2025
SELECT EXTRACT(YEAR FROM OrderDate) AS OrderYear, Status, COUNT(*) AS Orders
FROM BOOK_ORDER
WHERE EXTRACT(YEAR FROM OrderDate) IN (2024, 2025)
GROUP BY EXTRACT(YEAR FROM OrderDate), Status
ORDER BY OrderYear, Status;

-- Q34: customers by gender
SELECT Gender, COUNT(*) AS Customers FROM CUSTOMER GROUP BY Gender;

-- Q35: books per category
SELECT CatId, COUNT(*) AS Books FROM BOOK GROUP BY CatId ORDER BY CatId;

-- Q36: highest and lowest price
SELECT MAX(Price) AS Highest, MIN(Price) AS Lowest FROM BOOK;

-- Q37: average price per category
SELECT CatId, ROUND(AVG(Price), 2) AS AvgPrice FROM BOOK GROUP BY CatId ORDER BY CatId;

-- Q38: books per author
SELECT AuthId, COUNT(*) AS Books FROM BOOK GROUP BY AuthId ORDER BY AuthId;

-- Q39: orders per book
SELECT BookId, COUNT(*) AS Orders FROM BOOK_ORDER GROUP BY BookId ORDER BY BookId;

-- Q40: average quantity per book
SELECT BookId, ROUND(AVG(Quantity), 2) AS AvgQuantity FROM BOOK_ORDER GROUP BY BookId ORDER BY BookId;

-- Q41: total quantity per book per year
SELECT BookId, EXTRACT(YEAR FROM OrderDate) AS OrderYear, SUM(Quantity) AS TotalQuantity
FROM BOOK_ORDER
WHERE OrderDate IS NOT NULL
GROUP BY BookId, EXTRACT(YEAR FROM OrderDate)
ORDER BY BookId, OrderYear;

-- Q42: total pages per category
SELECT CatId, SUM(Pages) AS TotalPages FROM BOOK GROUP BY CatId ORDER BY CatId;

-- Q43: highest quantity ordered by each customer
SELECT c.CustId, c.Fname, MAX(o.Quantity) AS MaxQuantity
FROM CUSTOMER c JOIN BOOK_ORDER o ON c.CustId = o.CustId
GROUP BY c.CustId, c.Fname
ORDER BY c.CustId;

-- Q44: categories whose average book price is above 200
SELECT c.CatName, ROUND(AVG(b.Price), 2) AS AvgPrice
FROM CATEGORY c JOIN BOOK b ON c.CatId = b.CatId
GROUP BY c.CatName
HAVING AVG(b.Price) > 200;
