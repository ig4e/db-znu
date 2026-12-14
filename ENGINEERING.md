# MiniDB Internals

**A field guide to building a relational engine in TypeScript** · Developer edition · 60–120 minutes

Read alongside [the MiniDB source](src/engine/). The [beginner edition](WALKTHROUGH.md) covers the programming foundations separately.

## 1. The cost of six rows

A bookstore wants a report. How many books in each category cost more than 100? Show only categories with at least one qualifying book, starting with the highest counts.

```sql
SELECT c.CatName, COUNT(*) AS Books
FROM BOOK b JOIN CATEGORY c ON b.CatId = c.CatId
WHERE b.Price > 100
GROUP BY c.CatName
ORDER BY Books DESC, c.CatName;
```

If you were writing this by hand in TypeScript, you might build a map from category ID to name, loop over the books once, and increment a counter for each qualifying name. Keep that implementation in mind.

MiniDB returns the same six answers using a different algorithm. It constructs **154 candidate pairs** before it checks a single price. The Executor tab reports just **14** rows for the join. Both numbers are correct.

SQL stands for Structured Query Language. Its query syntax is **declarative**. You describe which result you want. The engine chooses the representations and algorithms that produce it. Seeing the output tells you surprisingly little about the work.

**How to read this book.** Chapters 1–5 follow the query through the actual engine. Chapters 6–8 redesign parts of it on paper. Chapters 9–10 follow a write through failure and recovery. Chapter 11 gives you a small implementation to test and a field guide to the vocabulary.

> Keep asking three questions. What does one element mean here? How many elements are there? What has to stay true if I replace this data structure?

### A reproducible lab

Use Node 23.6 or later. In the repository root, start a scratch file called `lab.mjs` with this harness. Run it with `node lab.mjs`. Paste a SQL example between the backticks in `run` at the bottom. For a new experiment, restart the process.

```js
import { readFileSync } from 'node:fs';
import { Database } from './src/engine/database.ts';

const db = new Database();
const seed = readFileSync('sql/1-schema-and-data.sql', 'utf8');
for (const r of db.execute(seed)) {
  if (r.error) throw new Error(r.error);
}

function run(sql) {
  for (const r of db.execute(sql, true)) {
    if (r.error) console.error(r.error);
    else console.table(r.rows);
    console.table(r.trace);
  }
}

run(`SELECT table_name, num_rows FROM user_tables;`);
```

The constructor receives no filename. Even `COMMIT` stays in memory. The [seed script](sql/1-schema-and-data.sql) drops and recreates tables, so use this isolated instance for experiments that change data. Expect 11 categories, 11 authors, 14 books, 12 customers and 16 orders.

For a visual debugger, run `npm start` and open Studio at `http://localhost:3000`. Its default database **is file-backed**. Use the opening read-only query there. Lexer shows the tokens, Parser exposes the tree and its JSON, Executor shows stage counts, and Results shows the returned values.

### Read the trace like a profiler

Run the opening query. A stage’s **cardinality** here is its output row count. An input row can disappear, multiply, or change meaning between stages.

| Stage | Output | What one element means |
| --- | ---: | --- |
| FROM | 14 | One book with qualified fields |
| INNER JOIN | 14 | A matching book and category |
| WHERE | 11 | A matching pair priced above 100 |
| GROUP BY | 6 | One bucket of qualifying pairs |
| SELECT | 6 | A category name and its count |
| ORDER BY | 6 | The same values in report order |

The **selectivity** of the price filter is the fraction it keeps, 11 / 14, about 79%. The join has a different denominator. Of 14 × 11 possible pairs, 14 satisfy the equality, roughly 9%. Always name the input when discussing selectivity.

| Category | Books | Book IDs that explain the count |
| --- | ---: | --- |
| Data Science | 3 | 3, 4, 13 |
| Databases | 2 | 2, 10 |
| Fiction | 2 | 5, 9 |
| Programming | 2 | 1, 6 |
| History | 1 | 12 |
| Science | 1 | 7 |

Add up the counts. You get 11, exactly the size of the input to grouping. Every surviving row belongs to one group. The secondary sort key makes ties reproducible.

> The trace measures outputs. We inferred the 154 trials from the loop in [executor.ts](src/engine/executor.ts#L113). A faster join could produce an identical trace.

### The relational contract

A **database** is the organized data and its definitions. A **database management system** (DBMS) is the software that interprets requests, enforces rules and manages that data. In this project, Studio is the client, the HTTP handler transports requests, and the TypeScript engine implements a small relational DBMS.

A **relation** in the mathematical model is a set of tuples over named attributes. A tuple is one combination of attribute values. A **domain** describes the allowed values for an attribute. The schema defines the shape and rules. The instance is the data satisfying them at this moment.

SQL uses **bag semantics** in many places. A bag retains multiplicity. If four books share a category, projecting their category IDs can give four identical output rows. A JS `Set` would silently change the answer.

```sql
SELECT CatId FROM BOOK WHERE CatId = 210;
SELECT DISTINCT CatId FROM BOOK WHERE CatId = 210;
```

Expect four rows, then one. Filtering on price in the opening query removes book 11, which costs 90. This explains why the Data Science result is three.

**Grain** is a useful informal name for what one row represents. `BOOK` has one row per title record identified by `BookId`. `BOOK_ORDER` has one per order record, with a separate `Quantity`. Join them and book 3 appears four times. The number of copies ordered is a third quantity. For a sales report you would also need to decide which statuses count.

```sql
SELECT COUNT(*) AS OrderRows, SUM(Quantity) AS Units
FROM BOOK_ORDER WHERE BookId = 3;
```

There are four order records for five units. Neither answer is a count of distinct books. Many reporting bugs are correct calculations at the wrong grain.

### Keys give the executor useful facts

A **superkey** is any set of attributes that uniquely identifies a tuple. A **candidate key** is minimal under removal of attributes. The selected candidate is the **primary key**. In `CATEGORY`, `CatId` is primary and `CatName` is independently unique and required. Both identify categories. The pair is a superkey with redundant information.

A **foreign key** constrains values across tables. When `BOOK.CatId` is present, the corresponding `CATEGORY.CatId` must exist. We call the referencing book the child and the referenced category the parent. Read the declarations in [the schema](sql/1-schema-and-data.sql#L12) and derive two bounds.

1. Parent uniqueness gives **at most one** category per book.
2. A valid, non-null reference gives **at least one** match.

The column permits `NULL`, SQL’s marker for a missing or unknown value. The 14 matches in our seed depend on the actual data. A future book with a null category will disappear during the inner join. An optimizer removing the join would need to preserve that effect, even if no category column is selected.

This schema also tells you why the report can group by name. The **functional dependency** `CatId → CatName` says two rows agreeing on the ID must agree on the name. Here the reverse holds too. If names could repeat, grouping on them could merge distinct categories.

Storing the name once on the category avoids having to update every book when the category is renamed. That is a practical motivation for **normalization**. The join is how readers recover the combined view.

## 2. From text to a query tree

Think of SQL as a declarative language embedded in a service. Handling a request involves several separable questions. A small engine can answer them at different points in the same call stack.

| Question | Common term | Where MiniDB answers it |
| --- | --- | --- |
| Which characters form one unit? | Lexing | `tokenize` |
| Which constructs are nested? | Parsing | `parseScript` and `Parser` |
| Which table owns this name? | Binding | `runCore`, `lookup` and helpers |
| Which operations are required? | Logical planning | Implied by `SelectStmt` and clause order |
| Which algorithm should run? | Physical planning | Fixed in executor functions |
| Which choice is cheapest? | Optimization | No cost-based search |
| Where are the records? | Storage | Table arrays and optional JSON |

Start in [Database.execute](src/engine/database.ts#L73). It normalizes line endings, parses a whole script, then maps the resulting statements to `executeOne`. That method starts a timer, prepares any undo state and calls `run`. The `select` branch hands the tree to `runSelect`.

A syntax failure in statement three prevents statements one and two from running. An execution failure in statement three usually becomes an error result for that statement and the map continues. A script and a transaction have different boundaries.

> `timeMs` starts after parsing. Timing the HTTP request also includes reading the body, parsing, serialization and transport. Comparing those numbers directly would attribute work to the wrong subsystem.

### Lexing preserves two views of the input

Consider the fragment `b.Price >= 100`. The [lexer](src/engine/lexer.ts#L24) stores an interpreted value and a half-open source range per token.

| Token kind | Value | Range |
| --- | --- | --- |
| word | b | [0, 1) |
| symbol | . | [1, 2) |
| word | Price | [2, 7) |
| symbol | >= | [8, 10) |
| number | 100 | [11, 14) |
| eof | empty | [14, 14) |

The invariant at `pos` is that the prefix before it has been completely accounted for, including skipped whitespace and comments. Rules are anchored to `sql.slice(pos)`. The first match wins, so `>=` precedes `>` and a line comment precedes subtraction. Every successful rule must consume input.

Why keep offsets after decoding? The literal `'it''s'` yields the value `it's`. Studio can show the original quoting using `sql.slice(start, end)`. The parser also recovers labels for expressions and text for stored checks. These offsets count JavaScript UTF-16 code units.

The lexer gives `SELECT` and `Price` the same token kind. The parser recognizes keywords in context and respects a quoted word flag. This leaves the scanner small. Quoting a reserved identifier works here, though later name normalization still folds case.

**Engineering trade-off.** Each rule search tests a suffix and then runs the winning regex again. Sticky regexes with `lastIndex` could scan the original string. Measure this separately from query execution before changing it.

### Recursive descent encodes the grammar

In [parser.ts](src/engine/parser.ts#L58), `pos` now counts tokens. `peek` observes, `acceptWord` conditionally consumes an entire phrase, and `expectWord` commits to a required phrase or raises a syntax error. The sentinel lets lookahead stay at EOF.

Here is a simplified grammar for the report. Brackets mark optional components and braces mean repetition.

```text
query   = core { setOp core } [ order ] [ fetch ]
core    = SELECT items FROM source { join }
          [ WHERE expr ] [ GROUP BY exprList ]
          [ HAVING expr ]
join    = JOIN source ON expr
items   = item { "," item }
```

`statement` dispatches to `select`. Its first `selectCore` reads `c.CatName` before seeing which table `c` means. `selectItem` consumes an optional alias. The reserved-word set keeps it from stealing `FROM`. `tableRef` later records `CATEGORY` with alias `c`.

Look at `acceptWord('GROUP', 'BY')`. It checks every word before advancing. A failure leaves the cursor unchanged so the caller can choose another production or report stray input. This is a small instance of predictive parsing.

Why split `select` from `selectCore`? An `ORDER BY` after a compound query applies to the combined output. A core owns local filters and groups. The full statement owns the list of compounds, ordering and limit. The structure encodes **scope** before a single row exists.

**Trace the handoff.** After parsing `COUNT(*) AS Books`, the cursor points at `FROM`. The item parser returns, the comma loop stops and the enclosing rule consumes `FROM`. Each successful method should leave the cursor at the first token belonging to its caller. This invariant tells you where to set a breakpoint when a clause goes missing.

### Precedence is control flow

The [expression methods](src/engine/parser.ts#L445) descend from loose operators to tight ones. `or` asks `and` for operands. `and` descends through `not` into comparisons. Arithmetic underneath goes through additive, multiplicative, unary and primary levels.

```sql
SELECT 20 - 5 - 2 * 3 AS Answer FROM DUAL;
```

The additive loop calls the multiplicative parser three times. Its first subtraction replaces the accumulated left operand with a subtree. Its second gets an entire product on the right.

```text
              subtract
             /        \
       subtract       multiply
        /    \         /    \
       20     5       2      3
```

The shape enforces both **precedence** and **associativity**. Multiplication binds more tightly. Repeated subtraction folds left. The answer is 9. A right-recursive subtraction rule could instead give 21. Parentheses re-enter `expr` at the loosest level and return the nested subtree.

One SQL-specific wrinkle is `Price BETWEEN 100 AND 300 AND Pages > 400`. The comparison parser consumes the first `AND` inside `BETWEEN` and parses each bound at the additive level. The second `AND` belongs to the Boolean layer above it.

> A parser test should inspect tree shape as well as the final value. Replacing subtraction with addition can hide an associativity bug because many integer additions give the same answer under either grouping.

### What the AST keeps and discards

An **abstract syntax tree** keeps the structure downstream code needs. Keyword casing, comments and most punctuation have already served their purpose. Open Parser → JSON on the report and find these two fragments, extracted from `where` and the second select item’s `expr`.

```json
{
  "type": "binary",
  "op": ">",
  "left": { "type": "column", "name": "b.price" },
  "right": { "type": "literal", "value": 100 }
}
```

```json
{
  "type": "aggregate",
  "name": "COUNT",
  "arg": null,
  "distinct": false
}
```

The null argument is a syntax convention for `COUNT(*)`. In `COUNT(NULL)`, the argument is an actual literal node whose value is null. The first counts every row. The second counts zero.

Read [ast.ts](src/engine/ast.ts#L17) as the contract between parser and executor. `Expr` produces one value in a context. A `SelectStmt` produces columns and rows. A scalar subquery connects the two by embedding a query in an expression.

The parser also **lowers** special syntax into a smaller vocabulary. `DATE '2025-01-14'` becomes a `TO_DATE` call. Simple `CASE x WHEN y` becomes a condition comparing `x` and `y`. This reduces evaluator branches. It also means a repeated subject expression can be evaluated more than once. That matters when the expression advances a sequence.

## 3. Names, values and SQL truth

The parser accepts `b.Price` without knowing whether a table named `b` exists. **Binding** turns a name in a particular scope into a reference to a specific input. A dedicated binder might also derive types, check aggregate placement and expand stars.

MiniDB distributes that work. [runCore](src/engine/executor.ts#L83) resolves table references through the `Catalog` interface and rejects repeated aliases. `qualify` gives the two instances of `CatId` different keys. Here is an abbreviated joined row for book 3.

```ts
const row = {
  'b.bookid': 3, 'b.price': 400, 'b.catid': 210,
  'c.catid': 210, 'c.catname': 'Data Science'
};
```

[lookup](src/engine/executor.ts#L326) searches the current scope’s **schemas** to find owners. Two matches are ambiguous, even if their values agree. One match reads a qualified key and treats a missing value as null. Zero matches trigger a search of the enclosing context, if present.

```sql
SELECT CatId FROM BOOK b
JOIN CATEGORY c ON b.CatId = c.CatId;
```

Expect `ORA-00918`. Writing `b.CatId` fixes it. Using schema metadata here is essential. In a left join, an unmatched row can be missing all the right-hand properties. Right-hand columns still exist in the query’s scope and must read as null.

### A binding bug you can predict

Try two queries that differ only in the filter.

```sql
SELECT NoSuchColumn FROM BOOK WHERE 1 = 0;
SELECT NoSuchColumn FROM BOOK WHERE 1 = 1;
```

The first returns zero rows without an error in this version. The second raises `ORA-00904`. Why should a column’s validity depend on data? Trace the call to `selectList`. It builds getters, but an ordinary column getter calls `evaluate` only when mapped over a surviving context. No contexts means no `lookup`.

A separate binding pass would reject both before scanning. A possible output type for each resolved reference is shown below. This is a design sketch for a positional row layout.

```ts
type BoundColumn = {
  depth: number;  // enclosing scopes to climb
  slot: number;   // offset in that scope's value vector
  nullable: boolean;
  sqlType: string;
};
```

Create a scope per query block. Assign slots in source order, expand stars, resolve names and record scope depth. Mark the nullable side of outer joins even for stored columns declared `NOT NULL`. A later row lookup becomes indexed access.

The trade-off is a dependency on schema and layout. A cached binding must be invalidated when a referenced schema changes. Reordering a join must preserve slot identities or rewrite references. With string keys the executor pays more per row but can merge qualified objects directly.

> The test above separates parse success, semantic validity and runtime evaluation. Keep it as a regression test if you add a binder. The intended result after that change is two errors.

### The evaluation environment

At the center of [executor.ts](src/engine/executor.ts#L32) is an interpreter with the signature `evaluate(e: Expr, ctx: Context): Value`. An expression is reusable code. A context supplies its current environment.

| Field | Role during the report |
| --- | --- |
| `db` | Resolves tables and supplies sequence values |
| `sources` | Pairs each alias with its table metadata and data |
| `row` | Current qualified row, later a representative group member |
| `group` | All members of the current group, otherwise null |
| `outer` | Parent query’s context for correlated references |

Mentally run the price predicate on book 3. `binary` needs two operands. The column node resolves to 400. The literal returns 100. `compare` returns a positive number, so the predicate yields true. On book 8, the comparison returns zero, so strict greater-than fails.

Later, a different context evaluates `COUNT(*)`. Its `row` can only show one book, but its `group` has three members. The aggregate reads the array length. For `SUM(b.Price)`, the evaluator revisits every member with `group: null` to evaluate the argument at row scope.

This division also supports writes. `rowContext` in [database.ts](src/engine/database.ts#L249) gives a check constraint one table and one candidate row. `emptyContext` gives defaults no source columns. Arithmetic and function calls use the same evaluator in all three paths.

### Three-valued logic changes control flow

SQL represents an unknown comparison as `NULL`. Two unknown birth dates do not establish that the customers share a birthday. Even `NULL = NULL` yields unknown. `IS NULL` is a dedicated operation that asks whether the marker is present.

| x | x AND unknown | x OR unknown | NOT x |
| --- | --- | --- | --- |
| true | unknown | true | false |
| false | false | unknown | true |
| unknown | unknown | unknown | unknown |

The function `andOr` short-circuits on the decisive value. For `AND`, any false settles the result. For `OR`, any true settles it. An unknown left side requires inspecting the right. JavaScript’s `null && false` would return null, whereas SQL gives false.

```sql
SELECT COUNT(*) FROM CUSTOMER WHERE BirthDate = NULL;
SELECT COUNT(*) FROM CUSTOMER WHERE BirthDate IS NULL;
SELECT COUNT(*) FROM BOOK WHERE BookId NOT IN (1, NULL);
```

Expect 0, 2 and 0. Book 1 matches a forbidden value. For every other ID, comparison with 1 is false and comparison with null is unknown. Negating unknown still gives unknown.

There are two distinct acceptance rules. `WHERE`, `ON` and `HAVING` require true. A `CHECK` constraint rejects only false. The bookstore permits a null price under `CHECK (Price BETWEEN 50 AND 500)`. Requiring a known price needs `NOT NULL` as well.

### Equality depends on the operation

Which expression decides whether two values are “the same”? You have to specify the operation first.

| Operation | Actual rule in MiniDB |
| --- | --- |
| `a = b` | Unknown for null, otherwise `compare` |
| `GROUP BY` | Same serialized tuple of group values |
| `DISTINCT` | Same serialized projected values |
| `UNIQUE` | Same serialized key, skip a key containing null |
| `ORDER BY` | Explicit null placement, then `compare` |

```sql
SELECT 1 = '01' AS EqualValues FROM DUAL;
SELECT 1 AS V FROM DUAL UNION SELECT '01' FROM DUAL;
SELECT NULL AS V FROM DUAL UNION SELECT NULL FROM DUAL;
```

The comparison returns true. A numeric operand triggers numeric conversion in [values.ts](src/engine/values.ts#L34). The first union keeps two values because `[1]` and `["01"]` serialize differently. The second union keeps one null. These are MiniDB observations. Other databases can coerce or reject mixed types when combining query results.

This matters when you replace nested loops with hashing. If two values can compare equal, they must end up in the same candidate bucket. A raw JS `Map` keyed by those mixed values misses the match. Even comparing inside each bucket will never recover a pair that landed in separate buckets.

**Design rule.** Resolve a common domain first. Define equality, ordering and hashing together for that domain. Specify null handling separately for joins, grouping and constraints.

### Scalar functions and hidden effects

[functions.ts](src/engine/functions.ts#L98) dispatches ordinary calls through `FUNCTIONS`. The evaluator first maps every argument to a value. `callFunction` looks up the implementation and usually propagates a null argument. Functions such as `NVL` opt out so they can inspect nulls themselves.

```sql
SELECT CASE WHEN 1 = 1 THEN 7 ELSE 1 / 0 END FROM DUAL;
SELECT COALESCE(7, 1 / 0) FROM DUAL;
```

The first returns 7. The second raises `ORA-01476` in MiniDB. The exception occurs before the `COALESCE` implementation receives its array. For lazy behavior, give the evaluator access to the argument **expressions** and stop at the first non-null result. This is a dialect difference worth testing.

Two more representation choices affect correctness.

- **Numbers.** `NUMBER(6,2)` rounds on storage and checks magnitude. The runtime value is still a JS number. Formatting away floating-point noise cannot make arithmetic exact. A currency implementation could use integer minor units and explicit rounding at division.
- **Dates.** Dates live as normalized text. Date helpers use UTC fields to manipulate calendar components. `ADD_MONTHS` handles month ends by constructing the target month from day one, then choosing the final day. The stored value carries no time zone.

A planner also needs to know whether a call can change state. `sequence.NEXTVAL` advances a counter even in a query. Duplicating it, moving it before a filter or caching its result can change what a user observes.

## 4. Inside the executor

Read [runSelect and runCore](src/engine/executor.ts#L60) together. The distinction mirrors the grammar. `runCore` runs a single query block. `runSelect` combines blocks, orders the result, applies a limit and discards internal context.

The vocabulary of **relational algebra** gives names to operations independently of their implementations. In the report the data flows upward through this logical tree.

```text
           Sort by Books DESC, CatName
                        |
             Project CatName, Books
                        |
            Group by CatName, count
                        |
               Filter Price > 100
                        |
                Join on CatId
                /           \
          Scan BOOK     Scan CATEGORY
```

A **selection** filters rows. A **projection** chooses or computes output columns. SQL’s `SELECT` list performs projection, which makes the terminology initially confusing. A **join** combines matching pairs. An **aggregate** reduces a collection to summary values.

Each logical operator states what output is required. A **physical operator** supplies an algorithm. Nested loops and a hash table can both implement the equality join above. The tree is our description of the work. MiniDB never constructs this extra object. Its functions directly interpret the syntax tree.

Think about the largest temporary object at each edge. The join creates wide records containing both tables. The final report needs only two fields. Understanding how long the wide records remain reachable is as important as counting comparisons.

### One empty row starts a join

[joinTables](src/engine/executor.ts#L113) treats `FROM` as the first step in a left-to-right fold. Here is the inner-join case with tracing and outer-join bookkeeping removed.

```ts
let rows: Row[] = [{}];
for (const source of sources) {
  const next: Row[] = [];
  for (const left of rows) {
    for (const right of source.table.rows) {
      const pair = { ...left, ...qualify(source.alias, right) };
      if (passesOn(pair)) next.push(pair);
    }
  }
  rows = next;
}
```

`passesOn` stands for the current join’s condition, which defaults to true for the first table. Starting with one zero-column tuple gives every first-table record one partner. Starting with an empty array gives it none. This is the identity element for a Cartesian product, just as 1 is the identity for multiplication.

After the first source, 14 qualified records are live. For book 3, the inner loop tries category IDs 200 through 210. Only the last pair passes. The other ten combined objects were still allocated. The loop never stops early on a match because a general predicate can match several right rows.

For L left rows, R right rows and K matches, there are L × R predicate trials and K output rows. Even if K is tiny, qualifying and spreading all the fields for every trial costs CPU and creates garbage. Wider rows increase the cost per trial.

### Multiplicity and missing partners

Suppose two inputs each contain keys `[1, 2, 2]`. Join on equality. The single 1 contributes one pair. Each left 2 matches both right 2s, contributing four. The general count for non-null equality keys is the sum over keys of `leftFrequency × rightFrequency`.

An outer join has a second responsibility. If a left row has no partner, a **left outer join** must still emit it once. MiniDB uses `matched` per left row. Right and full joins also maintain `matchedRight`, a set of right row objects, so equal-looking records remain distinct occurrences.

```sql
SELECT c.CatName, COUNT(*) AS Pairs,
       COUNT(b.BookId) AS Books
FROM CATEGORY c LEFT JOIN BOOK b ON c.CatId = b.CatId
GROUP BY c.CatName
ORDER BY c.CatName;
```

The join produces 18 rows. Four categories have no books, so Art, Children, Poetry and Self-Help each contribute a null-extended row alongside 14 real matches. Grouping yields 11 categories. For Art the counts are 1 and 0. `COUNT(*)` sees the preserved row. `COUNT(b.BookId)` ignores its null book ID.

MiniDB can represent the missing side by leaving its keys absent. Both `lookup` and star expansion convert an absent field to null. A positional executor would need to supply nulls in exactly the missing side’s slots.

**Try reversing the inputs.** Starting with books and preserving only the book side yields 14 rows here. A right join in that order preserves the categories and gives 18. A full outer join also gives 18 today. Add a book with a null category and a full join would gain one more row because it preserves unmatched records from either side.

### ON and WHERE have different jobs

A customer asks to include categories with zero expensive books. Try the following two counts before reading the explanation.

```sql
SELECT COUNT(*) AS Pairs
FROM CATEGORY c LEFT JOIN BOOK b
  ON c.CatId = b.CatId AND b.Price > 100;

SELECT COUNT(*) AS Pairs
FROM CATEGORY c LEFT JOIN BOOK b
  ON c.CatId = b.CatId
WHERE b.Price > 100;
```

The first returns **16**. Eleven expensive books match. The other five categories get one preserved row each. Business is the interesting case. It has a book, but that book costs 75. It has no qualifying partner.

The second returns **11**. Business first matches its cheap book. The later filter removes that pair. The four initially unmatched categories have unknown prices and also fail the filter. There is no second opportunity to produce preservation rows.

In [filterWhere](src/engine/executor.ts#L144), the predicate sees a joined row and accepts only true. A predicate such as `b.Price > 100` is **null-rejecting** on the right side. It cannot be true when that side is entirely null.

An optimizer could reduce the second query to an inner join with an early price filter. Moving the predicate to `ON` while retaining the left join changes the answer. This is why query rewrites come with proof obligations.

> To get the requested report, use the first join condition, group by category name and count non-null book IDs. Counting pairs would report one book for Business.

### Grouping changes the unit of execution

[isGrouped and groupRows](src/engine/executor.ts#L154) inspect the query for grouping, `HAVING` or selected aggregates. `hasAggregate` walks expression children, so `ROUND(AVG(Price))` counts as an aggregate query. It stops at subquery boundaries. Each query block controls its own grouping.

For the opening report, trace the bucket for category 210.

| Book | Price | Bucket after this book |
| --- | ---: | --- |
| 3 | 400 | [3] |
| 4 | 150 | [3, 4] |
| 11 | 90 | [3, 4] because WHERE removed 11 |
| 13 | 450 | [3, 4, 13] |

The IDs stand for complete joined rows. The actual key is the serialized array `["Data Science"]`. Composite grouping needs an ordered key, and two newly allocated JS arrays would compare by identity. Serialization provides value-based lookup for these simple values.

Each bucket becomes one context with `group` pointing to its members and `row` pointing to its first member. A group key can be read from any member. A free `b.Price` would be arbitrary. `checkGrouped` therefore checks selected expressions before grouping.

Its checks are approximate. It can treat two qualified columns with matching final names as equivalent. A binder could compare resolved column identities and avoid this shortcut.

`HAVING` now evaluates once per group. Adding `HAVING COUNT(*) >= 2` retains four groups. Applying the same test before grouping would leave the evaluator with no group to count.

### Empty input has two valid shapes

Run these queries on the same empty filtered input.

```sql
SELECT COUNT(*), SUM(Price), AVG(Price)
FROM BOOK WHERE Price > 500;

SELECT CatId, COUNT(*)
FROM BOOK WHERE Price > 500 GROUP BY CatId;
```

The first yields one row, `[0, null, null]`. The second yields zero rows. Without a grouping key, the aggregate summarizes the whole input, including an empty input. With an explicit key, there are no observed key values and therefore no buckets.

This explains the special case that inserts an empty group into the map. It also explains why `aggregate` checks for an absent group separately from a group with length zero.

For `COUNT(*)`, the array length is already available. For an argument, [aggregate](src/engine/executor.ts#L377) evaluates it per member, drops nulls, optionally removes duplicates, then reduces. The mean of the three Data Science prices is `(400 + 150 + 450) / 3`. A null price would contribute to neither sum nor divisor.

**Predict the cost.** Ask for `SUM(Price)`, `AVG(Price)` and `MAX(Price)` on the same group. This implementation builds argument arrays three times. Selecting another aggregate can introduce another complete traversal. A stateful aggregate could share a single pass and even share the sum between the first two expressions.

## 5. From contexts to results

[selectList](src/engine/executor.ts#L186) translates the projection into two parallel arrays. One holds display labels, the other holds getters. A star expands using schema column order. An ordinary expression captures its AST and calls `evaluate` when given a context. An alias changes the label.

Why return `columns: string[]` and `rows: Value[][]` instead of objects keyed by label? Try this.

```sql
SELECT b.CatId, c.CatId
FROM BOOK b JOIN CATEGORY c ON b.CatId = c.CatId
WHERE b.BookId = 3;
```

Both labels are `CatId`. Both values are 210. A JS object constructed by label would lose one field. Positional output preserves the order, arity and even duplicate labels. Arity means the number of columns in a row.

Internally, projection returns a `ResultRow` holding both `values` and `context`. This enables sorting by an expression omitted from the output.

```sql
SELECT Title FROM BOOK
ORDER BY Price DESC, BookId
FETCH FIRST 2 ROWS ONLY;
```

The answer is *Data Mining Concepts* followed by *Data Science from Scratch*. Sorting still needs the hidden prices 450 and 400. Only once the final order and limit are known can `runSelect` strip each context.

**Memory consequence.** Keeping a small projection alive can retain an entire group through a single reference. Computing all required sort keys earlier could let the executor release that group sooner.

### Duplicate elimination and set operations

`uniqueBy` walks input rows, remembers serialized keys in a `Set`, and emits the first occurrence of each key. A `DISTINCT` key contains only projected values. Including context would make identical outputs derived from different books look different.

Consider two projected bags A = [1, 1, 2] and B = [1, 3, 3]. Here are their results, shown in encounter order for clarity.

| Expression | Result | Mechanism |
| --- | --- | --- |
| A UNION ALL B | [1, 1, 2, 1, 3, 3] | Concatenate |
| A UNION B | [1, 2, 3] | Concatenate and deduplicate |
| A INTERSECT B | [1] | Keep members of B, deduplicate |
| A MINUS B | [2] | Keep nonmembers of B, deduplicate |

[combine](src/engine/executor.ts#L211) first builds a membership set for B, even for the two union branches that never consult it. Moving set construction into just the membership branches is a small, measurable improvement. It saves serializing every right-hand row for `UNION ALL`.

`runSelect` checks equal arity and takes output names from the first block. Columns line up by position. A more complete engine would resolve compatible types per position before comparing or concatenating values.

One subtlety for tests is order. A particular implementation might visit the same rows in the same order on every run. SQL gives callers an ordering guarantee through `ORDER BY`. For an unordered query, compare bags and preserve duplicates in the test.

### Sorting, limits and ROWNUM

[sortRows](src/engine/executor.ts#L222) computes each row’s sort keys once, sorts decorated rows, then strips the keys. A comparator can run many times per row. Precomputation avoids repeating expensive expressions inside the comparator.

`orderByValue` resolves an ordinal such as `ORDER BY 2` to a projected position, an alias such as `Books` to an output column, or an expression to an evaluation against the retained context. A compound result restricts the available choices. `compareForSort` places nulls explicitly, then compares known values in the requested direction.

```sql
SELECT BookId, Price FROM BOOK
WHERE ROWNUM <= 2 ORDER BY Price DESC;

SELECT BookId, Price FROM BOOK
ORDER BY Price DESC FETCH FIRST 2 ROWS ONLY;
```

On a fresh seed, the first takes books 1 and 2 in scan order and returns IDs **2, 1**. The second orders all books and returns **13, 3**. `ROWNUM` is assigned during filtering. `FETCH FIRST` slices after sorting.

Why does `WHERE ROWNUM > 1` keep nothing here? The candidate number is `kept.length + 1`. The first candidate fails, so the next is also offered 1. No candidate can advance the counter.

At a million rows, taking two after sorting still pays for a complete sort. A bounded heap of the best two could reduce memory. But an early stop after reading just two unsorted rows would reproduce the first query’s mistake.

For the two highest prices, keep a min-heap of size two. Once full, its root is the cheapest retained book. Replace that root only when a better candidate arrives. Generalizing to K results gives O(N log K) work for K ≥ 2 and O(K) retained rows. Compare the entire ordering key to break ties.

### Subqueries turn a tree into repeated work

Which categories have at least one expensive book?

```sql
SELECT c.CatName FROM CATEGORY c
WHERE EXISTS (
  SELECT 1 FROM BOOK b
  WHERE b.CatId = c.CatId AND b.Price > 100
)
ORDER BY c.CatName;
```

This is a **correlated subquery**. The inner predicate references an outer row. For each category, `evaluate` calls `runSelect` with the current context as `outer`. The inner lookup of `c.CatId` finds no owner locally, climbs one level and gets the category being tested.

The output has six rows. The inner scan visits 14 books for each of 11 categories. MiniDB constructs the inner result and then checks its length. Those 154 visits are absent from the outer trace because the nested call receives no trace array.

**Alternative.** A semijoin keeps a left row once if any right partner exists. It can stop after its first match. For this example one could also collect qualifying category IDs in a set, then probe once per category. That rewrite is called **decorrelation** when it removes the dependence on a per-row subquery.

Scalar subqueries have another contract. Zero rows yield null, one row supplies its first value, and multiple rows raise `ORA-01427`. MiniDB takes the first column, so a stronger binder should also verify single-column arity. `IN` consumes a list and must remember whether it contained null. A simple membership test alone cannot implement `NOT IN`.

## 6. Choosing physical algorithms

Return to the report. Imagine adding a planner between the parser and executor. Its first job is to describe interchangeable algorithms and their preconditions. Everything in this chapter is an alternative design unless explicitly identified as current code.

For an equality join let L and R count input rows, K count matching pairs, and B count rows in the chosen build input. Assume fixed-width keys and constant-cost predicates.

| Algorithm | Typical work | Extra state beyond inputs and output |
| --- | --- | --- |
| Nested loops | O(L × R + K) | Small loop state for an inner join |
| Hash join | Expected O(L + R + K) | O(B) hash entries and payload |
| Merge join, sorted inputs | O(L + R + K) | May buffer a duplicate run |
| Indexed nested loops | L index probes plus matches | Index already maintained |

MiniDB also stores intermediate arrays and a matched-right set. The table describes core algorithm costs. Retaining K materialized rows adds space to any of them.

A hash join works naturally on equality. Nested loops can evaluate arbitrary predicates, including overlapping ranges. Merge joins exploit ordered inputs, but sorting both sides first can dominate the bill. Indexed loops can win when only a few left rows remain.

> If every row on both sides has key 7, K equals L × R. A hash join cannot make enumerating a billion required pairs cheap. Changing the question to existence or a count may permit a different algorithm.

### Build, probe and preserve duplicates

Here is a working inner hash join for nullable finite numeric keys. Save it as `join.ts` if you want to run the exercise in Chapter 11. It yields pairs so callers decide which fields to project.

```ts
export function* hashJoin<L, R>(
  left: Iterable<L>, right: Iterable<R>,
  lk: (row: L) => number | null,
  rk: (row: R) => number | null
): Generator<[L, R]> {
  const buckets = new Map<number, R[]>();
  for (const r of right) {
    const k = rk(r);
    if (k === null) continue;
    const bucket = buckets.get(k);
    if (bucket) bucket.push(r);
    else buckets.set(k, [r]);
  }
  for (const l of left) {
    const k = lk(l);
    if (k === null) continue;
    for (const r of buckets.get(k) ?? []) yield [l, r];
  }
}
```

**Build** groups the right side by key. **Probe** looks up the bucket for each left row. Arrays preserve duplicates. Skipping nulls models ordinary equality. For our report, build 11 category entries, filter the books first and make 11 probes. This saves constructing rejected pairs.

To handle `ON a.id = b.id AND a.x < b.y`, use the equality to find candidates and test the remaining condition on each pair. This is a **residual predicate**. A left join should mark a row matched only after the residual succeeds. A nonempty bucket alone is insufficient.

### Merge joins and ordered inputs

Suppose two ascending streams have keys L = [1, 2, 2, 5] and R = [2, 2, 3, 5]. At each step compare their current keys.

| Left | Right | Action |
| --- | --- | --- |
| 1 | 2 | Advance left. No future right key can equal 1. |
| 2, 2 | 2, 2 | Emit all four combinations of the equal runs. |
| 5 | 3 | Advance right. No future left key can equal 3. |
| 5 | 5 | Emit one pair, then finish. |

Why buffer a run? After consuming both right 2s for the first left 2, you need them again for the second. A rewindable input can mark and restore a position. A one-way stream must remember enough rows to replay them. If one key dominates, that run may be very large. This uneven distribution is called **skew**.

An index can sometimes supply rows already ordered by the join key. A merge join can also deliver useful ordering to a downstream operator. An optimizer must compare complete plans because paying slightly more for one operator could eliminate a later sort.

There are two kinds of order to keep separate. A plan may happen to preserve a useful order internally. Only the final SQL ordering contract tells an application what it may depend on. Changing the join implementation can change the observed order of an unordered result.

### Streaming, blocking and memory

Today MiniDB **materializes** each major intermediate, collecting output into arrays before the next function consumes it. This makes tracing straightforward. A pull-based executor could instead produce rows on demand.

```ts
function* filter<T>(
  input: Iterable<T>, keep: (row: T) => boolean
) {
  for (const row of input) if (keep(row)) yield row;
}
```

A consumer that needs ten matches can stop calling `next`. This resembles the iterator or Volcano model, often described through open, next and close. **Pipelining** lets operators pass records directly. It reduces time to the first row when the path can stream.

A **blocking operator** must consume substantial input before emitting output. A complete sort over unsorted input must see the last row before it knows the minimum. A hash join must build one side before probing. A sorted grouping operator can finish one group when the key changes.

A vectorized engine passes batches of values to amortize interpreter and function-call overhead. A columnar batch might store prices in a typed array, validity in a bitmap and qualifying positions in a selection vector. That lets a filter skip copying long titles.

The API matters too. If the HTTP layer still calls `JSON.stringify` on a complete result, streaming inside the engine reduces some temporaries but clients still wait for the final array. End-to-end streaming needs bounded buffering, cancellation and a way to report errors after some rows have been delivered.

### Aggregation without retaining every row

To compute an average you need a sum and a count of known values. The following state supports partial aggregation, where workers summarize parts of an input and combine their results.

```ts
type Mean = { sum: number; n: number };

function step(s: Mean, price: number | null) {
  if (price !== null) { s.sum += price; s.n++; }
}
function merge(a: Mean, b: Mean): Mean {
  return { sum: a.sum + b.sum, n: a.n + b.n };
}
function finish(s: Mean) {
  return s.n ? s.sum / s.n : null;
}
```

Partition the Data Science prices into [400, 150] and [450]. The partial states are `(550, 2)` and `(450, 1)`. Merging gives `(1000, 3)`. Averaging the partial averages would give 362.5, a biased answer because the partitions have different sizes.

A hash aggregate can hold one state per group, O(G) space for G groups with fixed-size keys and accumulators. MiniDB’s current buckets retain O(N) row references for N inputs. If nearly every row is its own group, the map can still be large.

`COUNT(DISTINCT x)` complicates the state. Two partitions might both contain x. Adding local distinct counts double-counts it. An exact solution can union per-group sets, with memory proportional to distinct values. Also consider numeric precision. Floating-point sums can change slightly with merge order.

## 7. From arrays to disk pages

MiniDB loads a file into memory and serves queries from arrays. A `Map<string, Table>` finds a table by name. Finding a book by ID still requires a scan. Even a primary key has no persistent search structure in this engine.

Imagine that the table grows beyond RAM. A storage engine needs a bounded unit to read, cache, update and write back. In a common row-store design that unit is a **page**, often a few KiB. The following is a worked alternative to MiniDB’s JSON format.

```text
File of pages       0        1        2        3
                 +--------+--------+--------+--------+
                 | header | data   | data   | data   |
                 +--------+--------+--------+--------+
                                     |
                         page 2 holds many records
```

A **heap file** stores records wherever space is available, with no guarantee of key order. The word heap here describes unordered storage. A priority queue and the JavaScript heap serve different purposes.

Suppose a page has 8,192 bytes, a 32-byte header, 96-byte records and four bytes of slot metadata per record. At full occupancy, floor((8192 − 32) / 100) gives 81 records per page. A million rows need at least 12,346 data pages under these assumptions.

This changes how we estimate costs. A scan processes a million records but may request around twelve thousand pages. One million random lookups can revisit pages many times. Whether those pages are cached can dominate runtime.

### Slotted pages and record addresses

A variable-length book title makes fixed offsets awkward. A **slotted page** keeps a directory of small entries pointing at the actual record bytes. The directory and payload grow toward each other.

```text
Low address                                      High address
+--------+----+----+--------------------+---------+---------+
| header | s0 | s1 |     free space     | book 13 | book 3  |
+--------+----+----+--------------------+---------+---------+
           |    |                           ^         ^
           |    +---------------------------+         |
           +-----------------------------------------+
```

A **record identifier** (RID) can be a pair such as `(page 42, slot 1)`. The slot stores a byte offset and length. Move book 13 during page compaction and update slot 1. An index entry pointing to that slot still finds it.

Work through deletion. Mark a slot unused and reclaim its bytes. Adjacent free space may be fragmented, so compact the page before declaring it full. If stale references can survive deletion, immediate slot reuse could make an old RID point to another book. Generation numbers or a safe reclamation policy can prevent this.

Growth across pages needs another policy. A forwarding pointer can preserve a stable address at the cost of another lookup. Updating every index entry that names the moved row is an alternative.

The **primary key** identifies a logical entity. A RID locates a physical record or version. A rewrite of the entire file can change every RID without changing any book ID.

### Encoding a row and caching its page

A storage layout needs a contract for translating bytes back into typed values. A possible record contains a version header, a null bitmap, fixed-width fields, offsets into variable-length data and the bytes of those fields.

For `Title`, a length should refer to encoded bytes. JS string length counts UTF-16 code units. Those measurements can differ significantly for Arabic text stored as UTF-8. For `Price`, integer cents might fit the schema. For nulls a bitmap can distinguish a missing price from zero.

A **buffer pool** keeps a bounded number of pages in memory. A **frame** is one memory slot capable of holding a page. Follow a request for page 42.

1. Look up page 42 in the page-to-frame map. A hit avoids a storage read.
2. On a miss, choose an unpinned victim. If it is dirty, arrange safe writeback before reusing its bytes.
3. Read page 42 into the frame, publish the mapping and pin the frame while the caller uses it.
4. Mark it dirty if modified. Unpin when finished, including error paths.

A **pin** prevents eviction. A **latch** protects the in-memory structure from concurrent modification during a short operation. A transaction lock can protect the logical row for much longer. Each mechanism answers a different question.

For a pool of 1,024 frames at 8 KiB each, page data alone takes 8 MiB. A scan of the million-row table exceeds that capacity. Replacement policy affects whether a single large scan evicts frequently used index pages.

### B+ trees make ranges cheap

A balanced **B+ tree** uses page-sized nodes with many children. Internal separators direct searches. Sorted leaves store keys and payloads such as RIDs, and are commonly linked for range scans. Here each separator is the smallest key of its right subtree.

```text
                       [ 150 | 300 ]
                       /     |      \
            [75, 90] -> [150, 250] -> [300, 400, 450]
```

Find prices from 200 through 400. Descend to the middle leaf because 150 ≤ 200 < 300. Seek the first entry at least 200, read 250, then follow the leaf link for 300 and 400. Stop at 450. The initial descent locates a starting point for an ordered walk.

**Fanout** counts the children per internal node. Suppose a leaf fits 250 entries and internal nodes have fanout 200. One million entries require 4,000 packed leaves. Twenty internal pages can point to them. A single root points to those twenty. A point lookup crosses three index levels, then possibly a data page. Upper levels are often already cached.

When a leaf fills, split it, update sibling links and install a separator in the parent. A full parent can split too. A root split adds a level while keeping all leaves at equal depth. Real occupancy depends on insertion order, fill policy and deletion history.

The price of this read performance is maintenance. Inserting a book now updates its data page and every affected index. Splits can dirty several pages and need correct recovery.

### Composite indexes encode an ordering

Assume a hypothetical B+ tree on `(CatId, Price, BookId)`, ordered lexicographically. This query is a good fit.

```sql
SELECT BookId, Price FROM BOOK
WHERE CatId = 210 AND Price > 100
ORDER BY Price, BookId;
```

Within category 210, index keys appear as follows.

```text
(210,  90, 11)    below threshold
(210, 150,  4)    first qualifying entry
(210, 400,  3)
(210, 450, 13)    last entry for this category
```

Equality on the leading column narrows the search to one contiguous interval. The next column supplies a range. The suffix breaks ties in the requested order. All requested values are present, so the index **covers** the query. A real engine may still need a table access to check transaction visibility.

Remove the category predicate. The same price range now occurs in many intervals. An optimizer might scan the index, use repeated seeks or prefer another index. A leading equality constraint often determines how useful the rest of a composite ordering is.

In a **clustered** layout, nearby keys tend to locate nearby records, or the leaf level itself stores the records. A secondary index can point to scattered locations via RIDs or primary keys. A hash index supports exact-key lookup but generally cannot provide the ordered walk above.

> MiniDB returns IDs 4, 3 and 13 by scanning, filtering and sorting. The index is a design exercise. The current parser has no `CREATE INDEX` statement.

## 8. How a planner earns its keep

A logical plan describes the required transformations. An optimizer searches equivalent forms and chooses physical implementations using estimates. MiniDB has fixed execution code, making it a useful baseline for doing this by hand.

Start with three plans for the report. All use the actual seed sizes.

| Plan | Work before grouping | Group input |
| --- | --- | ---: |
| Current nested loops | 154 pairs, then 14 price tests | 11 |
| Filter books first | 14 price tests, then 121 pairs | 11 |
| Filter and hash | 14 price tests, 11 build rows, 11 probes | 11 |

These are operation counts. A hash insertion, an object spread and a numeric comparison have different costs. The table cannot tell you the fastest implementation for 14 books.

**Predicate pushdown** moves a filter nearer its input. Here `b.Price > 100` depends only on books and the join is inner. Rejecting a book early removes exactly the pairs that would later fail. The outer join example in Chapter 4 shows why that argument has preconditions.

**Projection pushdown** keeps only fields needed later. On the book side the price filter needs `Price` and the join needs `CatId`. Once the price is checked, a stream of just category IDs suffices for this report. Fewer copied bytes can matter more than fewer comparisons.

A rewrite must also account for errors and side effects. Moving a division ahead of a guard could cause a new exception. Duplicating a sequence call can consume additional IDs.

### Estimating cardinality from statistics

Planning runs before most rows are read. Engines keep statistics such as row counts, null fractions, distinct-value counts, common values and histograms. These are summaries with assumptions.

For an equality between two non-null columns, a rough estimate under uniform distribution and containment of the smaller key domain is

```text
estimated pairs = rowsL × rowsR / max(distinctL, distinctR)
```

In the seed, seven distinct category IDs occur in books and eleven in categories. The estimate is `14 × 11 / 11 = 14`. Here a trusted foreign key plus parent uniqueness and zero nulls provide a stronger argument than uniformity.

Now estimate `CatId = 210`. Uniformity across seven observed IDs predicts two books. There are four. A list of frequent values would help. A histogram approximates the distribution of a range by counting rows in intervals.

A more subtle failure is correlation. Category 210 has four books, and eleven books overall cost above 100. Treating those predicates as independent predicts `14 × (4/14) × (11/14)`, about 3.14 rows. The true count is three. For Business, the same independence assumption predicts roughly 0.79 qualifying books and there are none.

Errors at one stage propagate. A planner expecting three outer rows may choose repeated index probes. If there are really three million, building one hash table might have been cheaper. When reading a plan, find the **first** large divergence between expected and actual cardinality.

### Join order and the cost of a bad guess

Consider adding order quantities to the report for one customer.

```sql
SELECT c.CatName, SUM(o.Quantity) AS Units
FROM BOOK b JOIN CATEGORY c ON b.CatId = c.CatId
JOIN BOOK_ORDER o ON o.BookId = b.BookId
WHERE o.CustId = 1
GROUP BY c.CatName ORDER BY c.CatName;
```

MiniDB’s written order tries 14 × 11 pairs, retains 14, then tries 14 × 16 more. That is 378 candidate pairs before filtering to three orders. The answer is Data Science with three units and Programming with four.

An alternative plan scans 16 orders, keeps the three for customer 1, joins them to 14 books, then joins three matches to 11 categories. Even keeping nested loops, that is 42 + 33 = 75 pairs. The three order records must remain separate until aggregation. Deduplicating their book IDs would lose quantity.

A **left-deep plan** repeatedly joins the accumulated result with one new input, as MiniDB does. A **bushy plan** can join two independently computed subtrees. The number of alternatives grows quickly with more tables.

A common search strategy stores the cheapest known ways to produce each subset of relations and combines smaller subsets into larger ones. A planner may keep multiple winners per subset when they deliver useful properties such as ordering. Outer joins, correlated references and volatile functions constrain which rearrangements are legal.

### A cost model with a memory budget

Return to the hypothetical million-row heap with 12,346 data pages. Suppose an unclustered secondary index identifies 100 qualifying records. Reading a few index pages and at most 100 scattered data pages sounds attractive. Now suppose 800,000 rows qualify. A sequential scan can win easily.

The decision depends on pages touched, cache state, storage latency, row width, CPU and the requested order. A **covering** index changes the arithmetic again. Selectivity alone is an incomplete model.

What if the chosen hash table cannot fit? An engine can **spill** intermediate state to temporary storage. A partitioned hash join divides each input by the same hash function, writes partitions and processes matching partition pairs separately. Equal keys travel together. A very frequent key can still produce an oversized partition.

An external sort takes a different approach. With room for 100 pages of records, sort 1,000 pages into ten sorted runs. With enough input buffers for ten runs and an output buffer, merge them in one pass. This simplified sort reads and writes 1,000 pages during run formation and reads another 1,000 during merge. Materializing the final run adds another 1,000 page writes.

MiniDB has no operator memory budgets or spill path. Its limiting resource is the process heap. A `FETCH FIRST` applied after a large join cannot protect the server from the memory cost of building that join.

**Budget exercise.** Give a hash join 64 MiB and assume 80 bytes per build record including metadata. The theoretical capacity is 838,860 records. At two million records you need at least three perfectly balanced partitions if each is processed separately. A real implementation needs more headroom for hash table resizing, input buffers and skew. Counts alone are insufficient to enforce a byte budget.

### What an execution plan would tell you

In many engines, `EXPLAIN` shows the chosen plan and estimates. A facility such as `EXPLAIN ANALYZE` actually runs the statement to collect measurements. That distinction has consequences for statements that write data.

MiniDB’s [explain endpoint](src/api/server.ts#L58) tokenizes SQL, omits EOF from the display, then parses with the original tokens. It has no catalog access in this path. A syntactically valid query against a missing table can still produce a beautiful tree. The query endpoint separately calls `db.execute(sql, true)`.

To improve the trace, first choose the question. For the report, a useful proposed record would be

```json
{
  "operator": "nested-loop inner join",
  "leftRows": 14,
  "rightRows": 11,
  "candidatePairs": 154,
  "outputRows": 14,
  "loops": 1
}
```

Count candidates inside the inner loop before testing `ON`. Increment output only when emitting a row. Record unmatched outputs separately for outer joins. Give nested queries their own nodes so repeated work is visible. Avoid calling `performance.now()` for every comparison in a tiny loop. The instrumentation can dominate the operation.

**Measure two dimensions.** Verify both the bag of outputs and the amount of work. The same output with fewer candidates is evidence of reduced algorithmic work. Use repeated timings on representative data to establish whether elapsed time improves.

## 9. The write path

A query can discard most of its state when it finishes. A write must leave the engine in a state that every subsequent operation can trust. Begin at [createTable](src/engine/database.ts#L255). The parsed definition becomes live metadata attached to a new `Table`.

**DDL** means data definition language, including `CREATE`, `DROP` and `TRUNCATE` here. **DML** in MiniDB’s transaction code means the row-changing statements `INSERT`, `UPDATE` and `DELETE`. The distinction controls when changes become committed.

Creation normalizes details the parser could leave unresolved. A primary key makes each component required. An unnamed constraint gets a generated name. A reference with no target list inherits the parent primary key. The engine checks whether referenced columns identify a primary or unique key.

```sql
SELECT constraint_name, constraint_type, r_table_name
FROM user_constraints
WHERE table_name = 'BOOK'
ORDER BY constraint_name;
```

This returns five definitions. The two checks have code C, the primary key P, and the two references R. [systemView](src/engine/database.ts#L477) synthesizes a table from metadata on demand. The regular executor can filter and sort it. This collection of definitions is the **catalog**, also called the data dictionary.

The Studio schema modal uses another view of that metadata. `createTableSql` reconstructs a statement from the current definition. If a parent was dropped with `CASCADE CONSTRAINTS`, the live child definition has changed. Replaying the original creation text would reintroduce a reference that no longer exists.

### From supplied values to a stored row

Follow this insertion in the scratch harness.

```sql
INSERT INTO BOOK (BookId, Title, Price, CatId)
VALUES (90, 'Database Notes', '125.456', 210);
SELECT BookId, Price, Pages FROM BOOK WHERE BookId = 90;
ROLLBACK;
```

The temporary row reads `[90, 125.46, null]`. [insert](src/engine/database.ts#L348) resolves the target columns, evaluates the input expressions and verifies arity. For `INSERT ... SELECT`, it instead obtains the input rows from `runSelect` before inserting them.

Each schema column gets a supplied value, a default evaluated for this row, or null. The identity path generates an ID when its value is null and increments `nextId`. A supplied non-null value is rejected for an always-generated identity. Book IDs in this schema are supplied by the caller.

`checkRow` converts values to the declared column types before checking required fields and check predicates. The text price becomes a number and is rounded to two places. The omitted page count passes `Pages > 10` because the result is unknown.

Stored check and default expressions are SQL text. `parsed` caches each parsed expression by text so subsequent evaluations can reuse the tree. Values still depend on the context. Caching the result of a default such as `SYSDATE` would change its meaning.

Finally the row is appended, and `checkKeys` validates table-level relationships. A failed key check can happen after mutation. This is where undo state becomes essential.

### Global invariants cost more than local rules

A row can satisfy every type and check constraint yet conflict with another row. [checkKeys](src/engine/database.ts#L442) rebuilds temporary sets after a write. For each primary or unique constraint, it serializes the participating values in column order and rejects repeated non-null keys.

Foreign keys must be checked in both directions. As a child, a new book must reference an existing category when its category ID is present. As a parent, a book cannot disappear while an order still references it under the default delete rule.

```sql
INSERT INTO BOOK (BookId, Title, CatId)
VALUES (90, 'Orphan', 999);
DELETE FROM BOOK WHERE BookId = 3;
SELECT COUNT(*) FROM BOOK;
```

Expect `ORA-02291`, then `ORA-02292`, then 14. `orphanTest` precomputes a set of parent keys. Checking a relationship costs roughly O(P + C) for P parents and C children at fixed key width. That is efficient for validating a whole dataset, but expensive for a single new row.

A persistent unique index could support incremental duplicate checks. A second index on the child foreign key could quickly find dependent orders on deletion. Both structures would need to remain synchronized with every update, rollback and restart.

**Cost exercise.** Inserting N rows one statement at a time into a growing table can rebuild sets over 1 + 2 + … + N rows. That sum is N(N + 1) / 2. Multi-row insertion amortizes validation. Full-database snapshots add a separate cost even if the key checks become incremental.

### Updates, deletes and statement atomicity

An `UPDATE` builds a new row from an old context. Each assignment reads the same original row, so `SET a = b, b = a` swaps the values. Applying assignments directly to the input in sequence would lose the original a.

A `DELETE` filters the target table, then [applyDeleteRules](src/engine/database.ts#L409) walks inbound references. `CASCADE` removes orphaned children and can recurse to grandchildren. `SET NULL` clears referencing fields and rechecks the changed row. `NO ACTION` leaves any conflict to the later key check.

```sql
DELETE FROM CUSTOMER WHERE CustId = 1;
SELECT COUNT(*) FROM BOOK_ORDER;
INSERT INTO CATEGORY (CatName)
VALUES ('New Shelf'), ('Fiction');
SELECT COUNT(*) FROM CATEGORY WHERE CatName = 'New Shelf';
ROLLBACK;
SELECT COUNT(*) FROM BOOK_ORDER;
```

Customer 1 has three orders, so 13 remain. The insertion fails because Fiction is already present. The first new category disappears too. Its count is zero. Yet the earlier deletion stays pending until `ROLLBACK` restores all 16 orders.

The reason is **statement atomicity**. Before a data-changing statement, `executeOne` serializes the current tables. On a constraint error, it restores that snapshot. This captures the state *after* previous successful statements in the same transaction. A transaction rollback uses a different snapshot.

A useful test puts the failing row last. If it comes first, the test may pass even when undoing earlier rows of that statement is broken.

### Three snapshots and a counter outside them

[The transaction methods](src/engine/database.ts#L132) maintain a committed image, a temporary image before each changing statement, and named savepoint images. All three serialize table definitions, rows and table-local identity counters.

```sql
UPDATE BOOK SET Price = 300 WHERE BookId = 3;
SAVEPOINT discounted;
UPDATE BOOK SET Price = 200 WHERE BookId = 3;
ROLLBACK TO discounted;
SELECT Price FROM BOOK WHERE BookId = 3;
ROLLBACK;
SELECT Price FROM BOOK WHERE BookId = 3;
```

The two reads give 300 and 400. Rolling back to the savepoint keeps the earlier discount. A full rollback returns to the last commit. This implementation simply restores a named image. It leaves the savepoint map and pending flag in place on a partial rollback.

Named sequences live elsewhere. Try this independent script in a fresh harness.

```sql
CREATE SEQUENCE ticket START WITH 10;
SELECT ticket.NEXTVAL FROM DUAL;
ROLLBACK;
SELECT ticket.NEXTVAL FROM DUAL;
```

Expect 10 and 11. A table snapshot cannot undo a counter in a separate map. Sequence state is included when the database file is saved. On reload `current` resets, so a new instance must request `NEXTVAL` before `CURRVAL`.

**DDL boundary.** MiniDB commits pending changes before running a parsed DDL statement and commits again after success. Even a runtime error creating a duplicate table can leave previous DML committed. A syntax error that prevents the script from parsing never reaches that pre-commit.

## 10. Transactions under failure

The term **ACID** packages four distinct promises. Use a specific failure scenario to test each claim.

| Property | Question | MiniDB’s boundary |
| --- | --- | --- |
| Atomicity | Can half a change remain? | Table snapshots undo statement failures and support rollback. |
| Consistency | Do declared invariants hold? | Type and constraint checks enforce supported rules. Application rules still need to be stated. |
| Isolation | Can another client observe unfinished work? | The web server shares one mutable database and transaction state. |
| Durability | Can an acknowledged commit survive failure? | A configured file supports reload. Crash durability is limited. |

In file-backed mode, `commit` records a fresh snapshot, clears savepoints and resets `pending`. `save` writes a temporary file and renames it over the target. Replacement helps readers avoid a partially rewritten target on filesystems with atomic rename.

Now imagine a write error after the in-memory fields changed. The disk image can still be old while the instance believes it has advanced. Also, a successful synchronous write can return while data remains in volatile OS or device caches. The code has no explicit file and directory synchronization protocol.

> Distinguish normal restart, process crash, power loss and storage failure. A test that reopens a file after a successful write demonstrates persistence across a normal restart. Each stronger claim requires its own protocol and failure tests.

### The missing session boundary

[server.ts](src/api/server.ts#L16) constructs a single `Database` outside the request handler. Suppose two browser tabs send the following requests, in this order, starting from the seed.

| Time | Tab A | Tab B |
| --- | --- | --- |
| 1 | Update book 3 to 300 | |
| 2 | | Read book 3 and see 300 |
| 3 | | Commit |
| 4 | Roll back | |
| 5 | Read book 3 and see 300 | |

No JavaScript callbacks need to overlap. Each synchronous engine call can finish before the next starts. The transaction spans requests, and both clients share one committed image and one working state. B committed A’s edit.

A **session** owns state that should follow one client across requests, including its transaction handle, savepoints and sequence `CURRVAL`. A production design also needs shared coordination over committed storage. Giving every request an independent copy of the same JSON file introduces a different problem. Two writers can overwrite each other’s committed work.

One small design would serialize writers, give each transaction a private working copy and publish it only on successful commit. Readers could retain immutable snapshots. You would need a policy for stale snapshots, abandoned sessions, timeouts and reclaiming old copies.

The first design decision is the advertised contract. A single-user teaching environment can deliberately have one shared session. A multi-user database has to specify what other transactions may observe.

### Isolation anomalies and locks

Imagine separate sessions sharing a store. A **dirty read** observes an edit that may still roll back. A **nonrepeatable read** sees different committed values for the same row within one transaction. A **phantom** changes the set of rows satisfying a repeated predicate, for example a newly inserted expensive book.

A **lost update** occurs when both clients read 400, A writes its computed 390, then B writes its independently computed 380. If both discounts were intended, the expected result was 370. A database can prevent that schedule by coordinating writes or rejecting a stale update. An application can also encode a relative change in one statement.

One approach is locking. In a simplified protocol multiple readers can hold shared locks, while a writer needs an exclusive lock on the same resource. **Two-phase locking** has a growing phase that acquires locks and a shrinking phase that releases them without acquiring more. Strict variants retain write locks through transaction end.

Locking only currently matching rows leaves gaps where new qualifying rows might appear. Serializable predicate reads can require range protection or an alternative conflict-detection mechanism.

Locks introduce waiting. If A holds book 3 and requests book 4 while B holds 4 and requests 3, the wait-for graph contains a cycle. This is a deadlock. A common response is to abort one transaction and let the application retry. Acquiring resources in a consistent order can avoid many such cycles.

**An optimistic alternative.** Give each record a version counter. A writer that read version 8 submits its new price conditional on the version still being 8 and increments it in the same atomic operation. If another writer already produced version 9, zero rows change. The caller can reread and recompute. This protects one row against stale writes. The next example shows why a rule spanning several rows needs more.

### MVCC and the meaning of a snapshot

**Multiversion concurrency control** keeps multiple versions of a logical row so readers can select a version visible to their snapshot. The simplified commit-number model below illustrates visibility. Specific databases encode it differently.

| Book | Price | Visible from commit | Replaced at commit |
| --- | ---: | ---: | ---: |
| 3 | 400 | 8 | 12 |
| 3 | 300 | 12 | Still current |

A reader at snapshot 10 sees 400. A reader at snapshot 13 sees 300. The older reader can keep reading while the newer version exists. Real visibility rules also account for in-progress transactions, aborted versions and the reader’s own writes. Old versions require cleanup once no relevant reader can see them.

**Read committed** commonly obtains a fresh snapshot per statement. **Snapshot isolation** commonly reuses a transaction snapshot and checks for conflicting writes. It can still allow **write skew**.

Suppose at least one of two staff members must be on duty. Both transactions read two people on duty. Each updates a different person to off duty. Their writes do not overlap, yet together they violate the rule. No serial ordering of those transactions, each checking the rule, could produce that state.

**Serializability** means the committed effect is equivalent to some sequential transaction order. It may require tracking read/write dependencies or locking the shared decision. MVCC is a mechanism that can support several isolation contracts. MiniDB’s whole-table undo snapshots do not implement concurrent version visibility.

### Write-ahead logging and recovery

A page-based engine often changes cached pages long before it writes their final bytes to storage. **Write-ahead logging** (WAL) records enough information to recover those changes. Consider a simplified redo-and-undo design.

```text
LSN 40    T1    book 3 price    400 -> 300
LSN 41    T2    book 4 price    150 -> 180
LSN 42    T1    COMMIT
          -------- crash after log flush --------
```

An **LSN** is a log sequence number identifying a position in the ordered log. Two rules matter. Before flushing a dirty page, persist the log records describing its changes. Before acknowledging a durable commit, persist the transaction’s log through the commit record.

If book 3’s page still contains 400, recovery must be able to **redo** T1. If book 4’s page already contains 180 and T2 never committed, the design must **undo** T2 or otherwise keep that version invisible. In a common recovery scheme a page LSN helps decide whether a logged update is already reflected on the page.

A **checkpoint** records recovery progress and information about outstanding work so restart need not always scan from the beginning. It does not necessarily flush every dirty page or permit deleting every earlier log record.

MiniDB replaces an entire JSON snapshot instead. WAL would require coordinated changes to page storage, flush ordering, transaction status and recovery. Appending SQL text to a file alone would replay nondeterministic expressions and leave crash boundaries ambiguous.

## 11. Prove a replacement correct

Use the function from Chapter 6 as a candidate physical operator. Before integrating it, compare it with the obvious specification. Save this test next to `join.ts` as `join.test.ts` and run `node --test join.test.ts`.

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { hashJoin } from './join.ts';

test('numeric join preserves every matching pair', () => {
  const keys = [null, 0, 1, 2, 2];
  const rows = keys.map((k, id) => ({ k, id }));
  const key = (r: typeof rows[number]) => r.k;
  for (let i = 0; i <= rows.length; i++) {
    const left = rows.slice(0, i);
    for (let j = 0; j <= rows.length; j++) {
      const right = rows.slice(0, j);
      const expected = left.flatMap(l => right
        .filter(r => l.k !== null && l.k === r.k)
        .map(r => [l.id, r.id]));
      const got = Array.from(hashJoin(left, right, key, key),
        ([l, r]) => [l.id, r.id]);
      assert.deepEqual(got, expected);
    }
  }
});
```

This checks 36 input-size combinations, including empty sides, zero, null and duplicate twos. Row IDs distinguish equal keys from identical occurrences. For the largest pair of inputs, expect six pairs. This implementation preserves encounter order, so exact array comparison works here. For arbitrary SQL plans compare bags unless the query specifies a total order.

### Connecting the operator to MiniDB

Passing the isolated test establishes a narrow contract. To integrate the algorithm into [joinTables](src/engine/executor.ts#L113), decide when that contract applies. Start with one inner join whose condition is equality between two resolved numeric columns, one per side.

1. Resolve ownership before choosing the key extractors. Handle `b.CatId = c.CatId` and the reversed spelling identically. Fall back to the existing loop when ownership or numeric compatibility is unclear.
2. Preserve the current representation. Left rows are already qualified, while right table rows use bare lowercase keys. Qualify the right payload when building the returned pair.
3. Preserve stage counts and add separate counters for builds, probes and emitted pairs. Leave outer joins, residual predicates and mixed-type equality on the original path until their contracts are implemented.
4. Run the same queries through both algorithms. Compare labels, values, multiplicities, errors and any promised ordering. Generate skewed inputs, duplicate keys, nulls, no matches and empty tables.

A useful existing regression is [the self-join test](test/engine.test.ts#L183). Two inputs of [1, 2, 2] yield five joined rows. Filtering leaves four. Grouping produces one result, `[2, 4]`. A map holding just one row per key fails this test.

For benchmarking, build data before timing, warm both paths, repeat, and report typical and slow runs. Record output size and memory too. Benchmarking a giant many-to-many result primarily measures the cost of emitting pairs. Include a many-to-one workload like the bookstore report to isolate matching work.

### A final design review

**Challenge.** Produce every category, count its books over 100, include zero counts, sort by count descending, and break ties by name. Predict the join cardinality, identify the earliest safe filter, and decide whether a category index alone solves the expensive step.

```sql
SELECT c.CatName, COUNT(b.BookId) AS Books
FROM CATEGORY c LEFT JOIN BOOK b
  ON b.CatId = c.CatId AND b.Price > 100
GROUP BY c.CatName
ORDER BY Books DESC, c.CatName;
```

**Worked answer.** Eleven qualifying books span six categories. Five categories receive one preserved row each. The join emits 16 rows, grouping emits 11, and the counts sum to 11. `COUNT(b.BookId)` ignores the synthetic nulls. Moving the price clause to `WHERE` would lose all five zero-count categories.

A specialized plan can scan books once, discard cheap or uncategorized books and increment a counter per category ID. Then scan all categories, looking up each count with a default of zero, and sort those 11 records. The non-null book primary key makes counting qualifying records equivalent to counting known book IDs. Unique category names justify replacing grouping by name with grouping by ID.

A category index can find a parent quickly, but this report needs every category, including those with no books. Reading the categories once is natural. The main gain comes from avoiding pair enumeration and retaining only counters.

> You have turned a SQL result contract into an algorithm, stated the schema assumptions that justify it, and identified observations that would disprove it. That is the core skill behind a query optimizer.

### A field guide to the vocabulary

| Term | The question it answers |
| --- | --- |
| Grain | What does one row represent at this stage? |
| Arity | How many fields does the row contain? |
| Cardinality | How many rows does this operator emit? |
| Selectivity | What fraction of candidates pass? |
| NDV | How many distinct values occur in a column? |
| Binding | Which source and slot does this name denote? |
| Logical plan | What transformations produce the requested rows? |
| Physical plan | Which algorithms and access paths perform them? |
| Sargable predicate | Can an index search use this condition to narrow the scan? |
| Covering index | Can the index supply every required column? |
| Materialization | Where is intermediate output collected and retained? |
| Spill | Which intermediate state moved to temporary storage? |
| RID | Where can the storage manager locate this record? |
| Dirty page | Which cached page has changes awaiting writeback? |
| Isolation | Which cross-transaction observations are allowed? |
| WAL | What must reach durable storage before a changed page? |

**Where to go next.** Read the [SQLite file format](https://www.sqlite.org/fileformat.html) for a concrete page layout. Compare the report with [PostgreSQL’s EXPLAIN guide](https://www.postgresql.org/docs/current/using-explain.html) for estimated costs, actual rows and loops. For transactions, follow [PostgreSQL’s isolation examples](https://www.postgresql.org/docs/current/transaction-iso.html). These systems make different design choices. Compare their guarantees and mechanisms separately.

Back in MiniDB, run `npm test` and `npm run typecheck`. Pick one invariant from the book and make it executable. A good first one is that changing a query’s input from empty to nonempty should never decide whether an identifier is valid.
