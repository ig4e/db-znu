# Inside MiniDB

A first course in SQL and database engines, taught through the TypeScript code of MiniDB Studio.

[Read the illustrated PDF](MiniDB-Walkthrough.pdf) · [Project home](README.md)

**Your first hour.** Read chapters 1–7, following the two bookstore queries. Pause at the cursor trace, the join loops and the grouping example. Try the paper exercise at the start of chapter 11.

**Your second hour.** Read chapters 8–10 with Studio open, then finish chapter 11. Run the examples marked for practice and answer the ten questions before reading their solutions. The source links let you return later for individual methods.

## Contents

- [1. Your first database](#1-your-first-database)
- [2. Read the TypeScript](#2-read-the-typescript)
- [3. The lexer](#3-the-lexer)
- [4. Why a tree?](#4-why-a-tree)
- [5. How the parser reads SQL](#5-how-the-parser-reads-sql)
- [6. The executor, one row at a time](#6-the-executor-one-row-at-a-time)
- [7. Inside evaluate](#7-inside-evaluate)
- [8. How the database remembers](#8-how-the-database-remembers)
- [9. Values and built-in functions](#9-values-and-built-in-functions)
- [10. From the browser to the engine](#10-from-the-browser-to-the-engine)
- [11. Prove you understand it](#11-prove-you-understand-it)

## 1. Your first database

A shop has fourteen books. The owner asks, “Which category has the most books priced above 100?”

You can answer that with a pencil. Cross out the cheap books, look up the category of each remaining book, and make a tally. The hard part of writing a database is making that same program work tomorrow when someone asks a different question.

By the end of this book you’ll be able to explain how your program answers both questions. You’ll even know which line to change if you want to teach it a new function.

### Start with a real answer

Use Node.js 23.6 or newer. In Windows File Explorer, open the project folder containing `package.json`, type `powershell` in the address bar and press Enter. Run `npm.cmd start` there. On macOS or Linux, run `npm start` in a terminal in that folder. Leave it running.

Open [localhost:3000](http://localhost:3000). Replace the editor contents with the following query. Press **Ctrl+Enter** or **Cmd+Enter**.

```sql
SELECT Title, Price
FROM BOOK
WHERE Price > 300
ORDER BY Price DESC;
```

| Title | Price |
|---|---:|
| Data Mining Concepts | 450 |
| Data Science from Scratch | 400 |
| Database Systems Explained | 320 |

Read the question back from the answer. We asked for two columns from the book list, kept prices strictly above 300, and put the highest first. Nothing was edited. A **query** asks the database for information. Its answer is another table, called the **result set**.

> **Try it.** Before you change `300` to `400`, predict how many titles will remain. Exactly one. The book priced at 400 fails the strict `>` test. Change it to `>=` and that book returns.

These results use the supplied sample data. If your data differs, keep it. You can follow the examples on paper. **Rebuild database** replaces the bookstore tables.

### How a row describes one thing

A **database** is an organized collection of data. A **database engine** is the program that stores it, answers questions about it and checks changes. **Studio** is our browser interface. You can change the interface without changing the rules of the engine.

Open **Schema**. Click the arrow beside **BOOK** to see its columns. Here are four of them and three real rows.

| BookId | Title | Price | CatId |
|---:|---|---:|---:|
| 1 | Clean Code | 250 | 200 |
| 3 | Data Science from Scratch | 400 | 210 |
| 11 | Data Visualization Basics | 90 | 210 |

- A **table** collects facts about one kind of thing.
- A **row** describes one particular thing. The third row above describes book 11.
- A **column** asks the same question of every row. `Price` asks “How much?”
- A **cell** holds one answer, such as `90`. A **data type** says what kind of answer is allowed. Ordering numbers gives 9 before 100. Ordering text alphabetically puts `'100'` before `'9'`.
- A **schema** describes the tables, columns, types and rules. A table can have zero rows and still have a complete schema.

Why give each book a number? Two books might have the same title. A **primary key** identifies a row uniquely and must have a value. Here it’s `BookId`. The number stays useful even if the title changes.

`NULL` represents a missing or unknown value. Think of an unrecorded birth date. It would be dishonest to invent a birthday just to fill a cell. To find the missing ones, run this.

```sql
SELECT CustId, Fname FROM CUSTOMER WHERE BirthDate IS NULL;
```

You should see Mohab and Nour. We’ll discover why `= NULL` behaves differently in Chapter 7.

### Why five tables instead of one giant sheet?

Imagine typing “Data Science” on every book in that category. One person types “Data Sciense”. The next count invents a new category. Instead, write the name once in `CATEGORY` and store its number on each book.

```text
CATEGORY                         BOOK
CatId   CatName                  BookId   CatId   Price
  200   Programming                  1     200     250
  210   Data Science                 3     210     400
                                     4     210     150
                                    11     210      90
                                    13     210     450
```

`BOOK.CatId` means “the CatId column in BOOK”. It’s a **foreign key**. A non-missing category number must identify an existing category. One category can be referenced by many books. This is a **one-to-many relationship**.

Our full bookstore has four links. Follow each arrow from the row containing the reference to the row it describes.

```text
BOOK.CatId          → CATEGORY.CatId
BOOK.AuthId         → AUTHOR.AuthId
BOOK_ORDER.BookId   → BOOK.BookId
BOOK_ORDER.CustId   → CUSTOMER.CustId
```

An order connects a customer to a book and records a quantity. Customers can buy several books and each book can be bought by several customers. A table in the middle lets us record that **many-to-many** relationship.

A **join** matches rows using a rule you write. A foreign key checks a link when data changes. The join still needs its own matching rule when you read the data.

```sql
SELECT b.Title, c.CatName
FROM BOOK b JOIN CATEGORY c ON b.CatId = c.CatId
WHERE b.BookId = 3;
```

`b` and `c` are temporary nicknames called **aliases**. Follow book 3 to 210, then to Data Science. You just performed a join by hand.

### What SQL says and what the program does

**SQL** stands for Structured Query Language. A language needs vocabulary and rules for combining words. The rules are its **grammar**. In SQL you usually describe the answer you want. That style is called **declarative** programming.

Here’s our original question written in SQL. Keep it nearby. We’ll call it the **bookstore query**.

```sql
SELECT c.CatName, COUNT(*) AS Books
FROM BOOK b JOIN CATEGORY c ON b.CatId = c.CatId
WHERE b.Price > 100
GROUP BY c.CatName
ORDER BY Books DESC;
```

| Read it in this order | What to do by hand |
|---|---|
| `FROM` and `JOIN … ON` | Find the category name for each book. |
| `WHERE` | Cross out books costing 100 or less. |
| `GROUP BY` | Make one pile for each surviving category name. |
| `SELECT` | Write the name and the size of each pile. |
| `AS Books` | Label the count column Books. |
| `ORDER BY … DESC` | Put the biggest count first. |

`COUNT(*)` counts rows. The parentheses mean we are calling a function. The star here means “count every row”. In `SELECT *` the same character means “show every column”. In `Price * 2` it means multiply. The sentence around a symbol determines its job.

On the sample data you should get **six rows**. Data Science leads with **three**. Books 3, 4 and 13 survived. Book 11 cost only 90.

A complete command is a **statement**. The semicolon separates statements. An **expression**, such as `b.Price > 100`, computes one value inside a statement.

> **Predict.** Change `> 100` to `>= 100`. Book 8 now qualifies. Fiction ties Data Science at three. For predictable ordering among ties, add `, c.CatName` after `DESC`.

### How you would build a database from scratch

Suppose you already have the books in memory. For a single fixed question you could write a loop. This small example uses JavaScript, the language our TypeScript code runs as.

```js
const books = [{ title: 'Clean Code', price: 250 },
               { title: 'Cosmos', price: 180 }];
const answer = [];
for (const book of books) {
  if (book.price > 200) answer.push(book.title);
}
```

You start with an empty answer. Visit one book at a time. The first passes, so append its title. The second fails. You end with `['Clean Code']`. That’s the heart of a filter.

Now add one ability at a time.

1. **Storage.** Give every table a name and a list of rows. Keep a description of its columns too. That description is metadata, meaning data about the data.
2. **A language.** Let the user type a different condition. Split the text into meaningful pieces with a lexer. Use a parser to figure out how the pieces fit.
3. **A representation.** Save that structure as a tree. A loop can now ask the tree the same question for every book, even if the user changes the question.
4. **Execution.** Implement loops for filtering, joining, grouping and sorting. Feed each step’s result into the next one.
5. **Reliable changes.** Reject invalid rows, undo failed changes and write committed data to a file so it survives a restart.
6. **An interface.** Let the browser send a question and display the answer.

That’s the design of MiniDB. It implements a subset of Oracle-style SQL in TypeScript. A production engine must also handle very large files, simultaneous users and recovery after interruptions. We’ll examine those trade-offs after we understand our smaller version.

### A map of the project

Open the files alongside this guide. File links take you to the implementation. Numbers in the reading notes refer to source lines. If the code has moved, search for the function name.

```text
Your browser
  web/studio.js                 text and buttons
         ↓ HTTP request
  src/api/server.ts             receive SQL, return JSON
         ↓ db.execute(sql, true)
  src/engine/database.ts        coordinate one script
         ├─ parser.ts → lexer.ts     read it
         ├─ executor.ts              compute it
         └─ tables in memory         read or change data
                   ↓ COMMIT
             data/bookstore.json
```

The **call order** and the **data flow** answer different questions. The server calls the database, which asks the parser to read SQL. The parser first asks the lexer for tokens. Consequently the data flows from text to tokens to tree to result even though the call to the parser appears first.

| Where to look | What lives there |
|---|---|
| [engine](src/engine/) | The rules of the SQL language and database. No browser or HTTP dependency. |
| [api](src/api/) | The small server that connects the web page to the engine. |
| [web](web/) | The editor, four output tabs, sidebar and styles. |
| [sql](sql/) | The starting tables, sample rows and questions. |
| [test](test/) | Programs that check our answers automatically. |

In **Results** you see the answer. In **Lexer** you see the pieces of text. In **Parser** you see the structure connecting the pieces. In **Executor** you see what happened to the rows during the last run.

One useful distinction already follows. Looking at the tree for a `DELETE` statement is safe. Pressing **Run** on it changes rows. The two actions use different server endpoints. Throughout the book, enter examples in the editor yourself. Clicking a library example runs it immediately.

## 2. Read the TypeScript

SQL is what the person using Studio writes. TypeScript is what we used to build the program that understands SQL. TypeScript adds descriptions of the kinds of values a JavaScript program expects. Node runs the code on your computer. Chrome runs the JavaScript in the browser.

### Names, values and positions

```ts
const sql = 'BOOK';
let pos = 0;
const letters: string[] = [];
while (pos < sql.length) {
  letters.push(sql[pos]);
  pos++;
}
```

Read the first line as “give the text BOOK the name `sql`.” Text between quotes is a **string**. A **variable** is a name for a value. `const` prevents assigning a different value to that name later. `let` allows reassignment. The single `=` assigns a value. Write `===` to ask if two JavaScript values are equal.

`pos` is short for position. **An index is the distance from the beginning.** The first letter is zero steps from the beginning. That’s why `sql[0]` is B. You don’t skip a letter to get there.

```text
letter       B   O   O   K
index        0   1   2   3
boundary   0   1   2   3   4
```

An **array** holds an ordered sequence. `string[]` says its elements are strings. `[]` creates the empty array. `push` adds one element at the end. We may change the contents of `letters` even though the name is `const`.

`while` means “repeat the block in braces while this test is true”. `pos++` advances by one. When `pos` becomes 4, `4 < 4` is false. We stop. There are four letters and the last index is **3**.

> Change the starting position to 1 on paper. The result loses the B. Remove `pos++` and the loop reads B forever. Now you know two ways to break a lexer.

### Functions, objects and types

A **function** is a named piece of code you can call with inputs. The names in its definition are parameters. The actual values you pass are arguments. `return` ends the call and gives its caller a result.

```ts
function expensive(price: number): boolean {
  return price > 100;
}
const book = { title: 'Clean Code', price: 250 };
const keep = expensive(book.price);
```

`price: number` says the input must be numeric. `: boolean` after the parentheses says the answer is `true` or `false`. The braces after `book =` build an **object**, a collection of named properties. `book.price` reads the property named price, so the last line calls `expensive(250)`. Now `keep` is true.

The same function fits on one line as an **arrow function**.

```ts
const expensive = (price: number) => price > 100;
```

The expression after the arrow becomes the returned value. If you put a block in braces after the arrow, you need to write `return` yourself to return a value.

| Syntax you’ll meet | How to read it |
|---|---|
| `type Value = number \| string` | This name stands for either of two types. The bar means “or”. |
| `interface RowInfo { price: number }` | Describe the properties a matching object must have. |
| `const { price } = book` | Read the price property into a local variable named price. |
| `{ ...book, price: 300 }` | Make a shallow copy, then replace price on the copy. |
| `test ? a : b` | Pick a if the test is true, otherwise b. |
| `a && b` | Check b only if a is truthy. Both must pass for a true condition. |
| `!found` or `a !== b` | Negate a condition, or test that two values differ. |

A type helps the programmer catch mistakes. It doesn’t check a customer’s age at runtime. Our database has to implement that rule itself.

### Collections, callbacks and memory

A **callback** is a function you give to another function. For example, you give `find` a test. It calls that test on each item until one passes.

```ts
const prices = [90, 400, 150];
prices.find(p => p > 100);      // 400
prices.filter(p => p > 100);    // [400, 150]
prices.map(p => p * 2);         // [180, 800, 300]
prices.reduce((sum,p) => sum + p, 0);  // 640
```

`find` stops at the first match. It returns `undefined` when none passes. `filter` returns all passing items. `map` returns one transformed value per item. `reduce` carries an answer forward. The running sum starts at zero, then becomes 90, 490 and 640.

`some` asks whether at least one passes. `every` asks whether all pass. `forEach` visits each item to do something. `for (const row of rows)` is a loop you can leave with `break` or skip ahead in with `continue`.

Three collections will keep appearing.

| Structure | Question it answers | MiniDB example |
|---|---|---|
| Array | What is item number i? | Tokens in source order. |
| `Map` | What value did we store under this key? | The table named `book`, or the rows grouped under Data Science. |
| `Set` | Have we seen this key before? | Duplicate primary key detection. |

Objects are shared by reference. If `b = a` and both point to the same object, changing `b.price` changes what `a.price` reads. `{ ...a }` copies the outer object but still shares nested arrays. This explains why a full rollback needs more than a second variable pointing to the tables.

> **Quick check.** Which method would you use to get all prices above 100? Which one to get the first? Answer with `filter` and `find` respectively. You’ll see both in the engine.

### How to read a call without getting lost

A **class** defines how to build an object with its own data and functions. A function belonging to an object is a **method**. `new Parser(sql)` creates one parser, calling its `constructor` to set up the starting data. `this` inside a method means that particular object. Each parser can have its own position.

```ts
const p = new Parser(sql);
const statement = p.statement();
```

Read from the outside in. The caller needs a statement. While it waits, `statement()` might call `select()`, which might call `selectCore()`. Each call remembers where to return. This stack of unfinished calls is called the **call stack**.

A call that eventually calls itself is **recursion**. To count nested boxes you can open one, count the boxes inside with the same procedure, then return. You need a stopping case. Our expression evaluator stops when it reaches a simple value like `100`.

| Code | Meaning |
|---|---|
| `export` and `import` | Make a definition available to another file, then bring it into that file. |
| `private` | This method or field belongs to the class’s internal implementation. |
| `x?.name` | Read name if x exists. Otherwise give `undefined`. |
| `x ?? 0` | Use 0 only if x is `null` or `undefined`. Keep real values like `false`. |
| `if (!rule) throw new SqlError(...)` | Stop ordinary execution and report a problem. |
| `try { ... } catch (e) { ... }` | Run the first block. If it throws, transfer control to the second with the error. |

See [errors.ts](src/engine/errors.ts). `SqlError extends Error` inherits JavaScript’s error message and stack and sets its own name. That gives the engine a way to distinguish a bad SQL statement from an unexpected programming error.

**Reading habit.** For each function write down its input, what changes, what it returns and what makes it stop. We’ll do exactly that for the lexer. Some code blocks show a few lines from inside a longer function. Read these beside the linked file. Only SQL goes into the Studio editor.

## 3. The lexer

Open [lexer.ts](src/engine/lexer.ts). It has 59 lines. We’ll read the entire file. Keep one question in mind. **Which character have we not read yet?**

### Why split SQL into tokens?

Imagine using `sql.split(' ')` to separate words at spaces. What happens to these two statements?

```sql
SELECT Title FROM BOOK WHERE Price>=100;
SELECT 'Clean Code' AS Title FROM DUAL;
```

The first leaves `Price>=100;` stuck together. The second tears a single title into two pieces. SQL permits both. The program needs to recognize a name, an operator, a number and a quoted string even when spaces mislead us.

A **lexer**, also called a tokenizer, does that recognition. A **token** is one recognized unit plus information about it. The actual characters that make it up are sometimes called its **lexeme**.

Lines 1–10 are a comment for us. The computer skips the text between `/*` and `*/`. Line 11 imports the error class we just met. Lines 13–21 define the contract between lexer and parser.

```ts
type TokenKind = 'number' | 'string' | 'word' | 'symbol' | 'eof';

export interface Token {
  kind: TokenKind;
  value: string | number; // 12.5 for a number, Ahmed for 'Ahmed', SELECT for a word
  start: number; // where the token starts and ends in the SQL text (for error messages)
  end: number;
  quoted: boolean; // true for "Full Name": a quoted identifier is never treated as a keyword
}
```

`TokenKind` is a list of allowed labels. `Token` describes one object. For the text `100` beginning at offset 6, the number token has `kind: 'number'`, `value: 100`, `start: 6`, `end: 9` and `quoted: false`.

Why keep both positions? The value tells the engine what to compute. The positions let the parser recover the exact spelling, including quotes, to display a useful error or column heading. `end` is the **first position after** the token. Its length is always `end - start`.

### Read the patterns one symbol at a time

[Lines 23–32](src/engine/lexer.ts#L23-L32) create `RULES`. Read the type to the left of `=` as “an array of objects, each with a kind and a pattern”. A pattern is a JavaScript regular expression, abbreviated **regex**. Slashes surround the pattern. They aren’t part of the text being matched.

```ts
const RULES: { kind: TokenKind | 'skip'; pattern: RegExp }[] = [
  { kind: 'skip', pattern: /^\s+/ }, // spaces and new lines
  { kind: 'skip', pattern: /^--[^\n]*/ }, // -- comment until the end of the line
  { kind: 'skip', pattern: /^\/\*[\s\S]*?\*\// }, // /* block comment */
  { kind: 'number', pattern: /^(\d+\.\d*|\.\d+|\d+)/ }, // 12   12.5   .5
  { kind: 'string', pattern: /^'([^']|'')*'/ }, // 'text'   'it''s'  ('' is a quote inside a string)
  { kind: 'word', pattern: /^([A-Za-z_][A-Za-z0-9_$#]*|"[^"]+")/ }, // SELECT  Price  "Full Name"
  { kind: 'symbol', pattern: /^(<=|>=|<>|!=|\|\||[(),;*+\-/=<>.])/ }, // two-character symbols first
];
```

Start with `/^\s+/`. The caret anchors the match to the beginning of the string being examined. `\s` means a whitespace character. `+` means one or more. With two spaces followed by BOOK it matches both spaces. With BOOK followed by two spaces it fails. That’s good. We must account for BOOK first.

| Symbol | Meaning in these patterns |
|---|---|
| `\d` | One digit. |
| `[A-Za-z_]` | One uppercase letter, lowercase letter or underscore. |
| `[^']` | A character other than a single quote. Inside brackets the leading caret means exclusion. |
| `*` and `+` | Zero or more repetitions, and one or more repetitions. |
| `*?` | Match as little as possible while still completing the pattern. |
| `(a\|b)` | Try alternative a first, then b. Parentheses group choices. |
| `\.` | A literal dot. An ordinary regex dot has a special meaning. |

`'skip'` exists only in the rule list. A space or comment consumes input but produces no token. Every successful rule consumes **at least one** character. If a rule could match an empty string the loop could keep succeeding at the very same position.

### What each rule recognizes

**Line 25. Spaces.** Skip runs of whitespace, including line breaks and tabs. This lets you arrange SQL over several lines.

**Line 26. A line comment.** After two hyphens, `[^\n]*` takes every following character up to a newline. The whitespace rule can then consume that newline. Trying this rule before the minus symbol keeps a comment out of the arithmetic.

**Line 27. A block comment.** The opening characters are `/*`. The expression `[\s\S]` means whitespace or anything else, including newlines. The lazy repetition stops at the first matching `*/`. The backslashes make the slashes and stars literal where required.

**Line 28. A number.** There are three alternatives. Digits followed by a dot and optional digits cover `12.` and `12.5`. A dot followed by digits covers `.5`. Plain digits cover `12`. The decimal alternatives come first so `12.5` stays together. A minus sign has its own token. The parser decides whether it means subtraction or negation.

**Line 29. A string.** Read the opening single quote. Inside it allow either a non-quote character or a pair of quotes. Read the closing quote. That pair lets `'it''s'` represent `it's`. Spaces inside this match belong to the string.

**Line 30. A word.** A plain name starts with a letter or underscore. Later positions also allow numbers, dollar signs and hashes. The other form uses double quotes, as in `"Book Title"`. Single quotes mean a value. Double quotes mean a name.

**Line 31. A symbol.** Try the two-character operators first. If `>` were accepted first, `>=` would become two separate comparisons. The final bracketed list handles single symbols such as parentheses and commas.

> **Pause.** Does the word rule know which words are commands? No. Both `BOOK` and `SELECT` are words. The parser will ask where each one appears.

### Why exactly does pos start at zero?

[Lines 34–40](src/engine/lexer.ts#L34-L40) start the function.

```ts
export function tokenize(sql: string): Token[] {
  const tokens: Token[] = [];
  let pos = 0;
  while (pos < sql.length) {
    const rest = sql.slice(pos);
    const rule = RULES.find((r) => r.pattern.test(rest));
    if (!rule) throw new SqlError(`ORA-00911: invalid character '${sql[pos]}' at position ${pos}`);
```

**34.** `tokenize` accepts one string called `sql` and promises to return an array of tokens. Calling it twice creates two independent sets of local variables.

**35.** `tokens` starts empty because we haven’t recognized anything. The variable is `const` because we keep using the same array. We will add items with `push`.

**36.** `let pos = 0` means **zero characters consumed so far**. There’s no magic number. The consumed count also happens to be the index of the next unread character. If the input begins with `SELECT` and we start at 1, our first word becomes `ELECT`.

**37.** Continue only while something remains. For empty text the comparison is `0 < 0`, which is false. A test using `<=` would enter the loop one extra time at the end and try to recognize nothing.

**38.** `sql.slice(pos)` gives the rest of the input. For `Price>100` and `pos = 5` it gives `>100`. The original string remains intact. This is why the caret in each pattern can always mean “start here”.

**39.** `r` stands for the rule currently being tried. `test(rest)` returns true or false. `find` tries the rules from top to bottom and returns the first matching **rule object**. It hasn’t extracted any text yet.

**40.** If `find` returns `undefined`, `!rule` is true. The error includes the character at `sql[pos]` and its position. Inside a template string, `$` followed by braces inserts a computed value.

Technically JavaScript counts UTF-16 code units. For the plain letters and digits we are tracing, each occupies one position.

### How the lexer advances without losing its place

```ts
const text = rule.pattern.exec(rest)![0];
const start = pos;
pos += text.length;
if (rule.kind === 'skip') continue;

const token: Token = { kind: rule.kind, value: text, start, end: pos, quoted: false };
```

**42.** `exec(rest)` runs the selected regex and returns match information. Element `[0]` contains the entire matched text. Further elements may contain parenthesized subgroups. We want the whole word, symbol or number.

There are **two meanings of the exclamation mark** in six lines. In `!rule` it means “no rule”. In `exec(rest)![0]` it is TypeScript’s non-null assertion. We already checked the same pattern against the same text. The assertion tells the type checker we expect a match. It performs no runtime check.

**43–44.** Save the old position before advancing. The code `pos += text.length` means `pos = pos + text.length`. If the match is `Price` at 0, the new position is 5. Now `sql.slice(start, pos)` gives exactly `Price`.

**45.** `continue` jumps to the next loop test. We already moved past the space or comment. Moving this line above the increment would leave the loop stuck on its first space.

**47.** Build a fresh object. In an object literal, writing just `start` is shorthand for `start: start`. Writing `end: pos` creates a property named end using the current value of pos. When pos changes later this saved number stays put.

Two facts hold every time the loop returns to the top.

1. Everything before `pos` has been handled exactly once.
2. Everything from `pos` onward is still waiting.

Programmers call a fact that stays true at each turn of a loop an **invariant**. If you ever get lost following a loop, look for a statement like these two.

> **Try it.** Look at `Price >=100` with one space. At position 6 the match is `>=`. It has length 2, so its end is 8. What does the next turn read? The digit `1`.

### Turning text into values and stopping

```ts
    if (rule.kind === 'number') token.value = Number(text);
    if (rule.kind === 'string') token.value = text.slice(1, -1).replaceAll("''", "'"); // drop the quotes
    if (rule.kind === 'word' && text.startsWith('"')) {
      token.value = text.slice(1, -1);
      token.quoted = true;
    }
    tokens.push(token);
  }
  // An end-of-input marker, so the parser can always look at "the next token" safely.
  tokens.push({ kind: 'eof', value: '', start: sql.length, end: sql.length, quoted: false });
  return tokens;
}
```

**48.** The three characters `100` initially arrive as text. `Number(text)` converts them to the numeric value 100. This matters because JavaScript’s `'100' + 5` gives the text `'1005'` while `100 + 5` gives 105.

**49.** `slice(1, -1)` starts after the opening quote and stops just before the last character. On `'it''s'` it produces `it''s`. `replaceAll` turns each pair of internal quotes into a single quote.

**50–53.** If a word starts with a double quote, remove the surrounding quotes and set `quoted` to true. `"FROM"` can then be a name without the parser interpreting it as the start of a clause.

**54–55.** Append this completed token and return to the loop condition. Each non-skipped piece gets its own object.

**56–59.** Append a special end marker called `eof`, short for end of file. Input can also come from the editor. Here it simply means “nothing left”. Both positions equal `sql.length`, so the marker occupies zero characters. A parser can now ask for the next token even at the end. `return tokens` hands the entire list to the caller.

Why add a fake last token? Suppose someone types `SELECT Title FROM` and stops. It’s much nicer to say “expected a table name near end of input” than to crash while reading a property of an absent object. Studio hides this internal marker in the Lexer view.

> **What if there is no SQL?** `tokenize('')` returns a one-element array containing only `eof` at position 0. The parser can immediately see that there are no statements.

### Trace one entire loop on paper

Use this one-line statement. Keep the spacing exactly as printed so your positions match. The seed data contains one book priced above 400.

```sql
SELECT Price FROM BOOK WHERE Price>400;
```

The two numbers in the middle are the values of `pos` just before and just after the match. A gap in the emitted tokens means the lexer recognized some text and deliberately skipped it.

| Matched text | Before | After | Added to tokens |
|---|---:|---:|---|
| `SELECT` | 0 | 6 | word at index 0 |
| space | 6 | 7 | nothing |
| `Price` | 7 | 12 | word at index 1 |
| space | 12 | 13 | nothing |
| `FROM` | 13 | 17 | word at index 2 |
| space | 17 | 18 | nothing |
| `BOOK` | 18 | 22 | word at index 3 |
| space | 22 | 23 | nothing |
| `WHERE` | 23 | 28 | word at index 4 |
| space | 28 | 29 | nothing |
| `Price` | 29 | 34 | word at index 5 |
| `>` | 34 | 35 | symbol at index 6 |
| `400` | 35 | 38 | number at index 7 |
| `;` | 38 | 39 | symbol at index 8 |
| end marker | 39 | 39 | eof at index 9 |

**Check in Studio.** The Lexer tab should show nine visible tokens. You can insert extra spaces before `400`. You change the positions, yet the nine visible pieces and the result stay the same.

Remember these two numbers for the parser. The second occurrence of `Price` starts at **character 29**, but it is **token 5**. Both the lexer and the parser have a variable named `pos`. They count different things.

## 4. Why a tree?

The lexer gave us a list. Consider the list `1`, `+`, `2`, `*`, `3`. Which operation happens first? A program that simply starts on the left and keeps applying operators gets 9. Standard arithmetic gives 7.

Put these two statements in Studio together. Run them, then open **Parser** and expand the columns in both statements.

```sql
SELECT 1 + 2 * 3 AS Answer FROM DUAL;
SELECT (1 + 2) * 3 AS Answer FROM DUAL;
```

`DUAL` is a built-in table with one row. Our parser requires a `FROM` clause. DUAL gives a calculation one row to run on when you don’t need any stored data.

```text
        +                       *
       / \                     / \
      1   *                   +   3
         / \                 / \
        2   3               1   2

    1 + (2 * 3)             (1 + 2) * 3
        7                       9
```

A **tree** connects each operation to its inputs. The top node is the **root**. The two connected nodes below it are its **children**. Nodes with no children are **leaves**. To get the value of the root, get the children’s values first. The top operation is the last to finish.

**AST** stands for **abstract syntax tree**. Syntax means how a statement is put together. Abstract means we keep the important relationships and can drop details like the spaces. Even the parentheses can disappear once their effect is encoded in the shape.

This is one design choice. An engine could translate SQL into other instructions. A tree is particularly useful here because we can build it once, inspect it in Studio and reuse it on every row. Changing the row changes the answer without changing the tree.

### Read one real AST from top to bottom

Return to `SELECT Price FROM BOOK WHERE Price>400;`. In **Parser → JSON** find the `where` property. Here’s its entire value.

```json
{
  "type": "binary",
  "op": ">",
  "left": { "type": "column", "name": "price" },
  "right": { "type": "literal", "value": 400 }
}
```

**JSON** is a text format for passing data such as objects, arrays, numbers and strings between programs. The AST is the structure. JSON is one way to write that structure down. The Tree and JSON buttons show the same information.

- `type` tells the executor what kind of object it is reading. **Binary** means two inputs. A unary operator like the minus in `-Price` takes one.
- `op` stores the operation. Here we ask whether the left value is greater.
- `left` tells us to look up a column. There’s no fixed price yet. The current row provides it.
- `right` is a **literal**. It supplies its own value. We’ll get 400 for every row.

Try doing the executor’s job.

| Current book | Left child | Right child | Root result |
|---|---:|---:|---|
| Clean Code | 250 | 400 | false |
| Data Science from Scratch | 400 | 400 | false |
| Data Mining Concepts | 450 | 400 | true |

Only the third of these rows passes. The parser can build the tree before any book is loaded. That’s why a syntactically valid query can still fail later when it asks for a nonexistent column.

> **Make a prediction.** Replace `400` with `Price`. Do you expect the right child to be a literal or a column? Both children now read the same column. No non-missing price can be greater than itself.

### The type definitions are a map of the language

Read [ast.ts](src/engine/ast.ts). The file describes shapes. Running it alone never produces a tree. The parser creates objects with those shapes and the executor reads them.

**Lines 12–32.** `Value` represents a single cell. `Expr` represents a computation that can produce a cell. Every alternative has a `type` tag. After checking `e.type === 'binary'` TypeScript knows `e.left` exists. This is called a **discriminated union**. An expression can contain smaller expressions, which is how a small description represents any depth of arithmetic.

**Lines 34–63.** One `SelectItem` is a star or a named expression. A `JoinClause` contains the table, alias, kind and optional matching test. A `SelectCore` holds one SELECT block. `SelectStmt` extends it with the parts that apply to the combined result, including sorting and limits.

**Lines 65–100.** `ColumnDef` describes a name, a type, a possible size and scale, whether a value is required, an identity generator and a possible default. A `Constraint` can refer to several columns. A `ForeignKey` names both sides and what happens when the parent disappears. `CreateTableStmt` puts definitions and rules together.

**Lines 102–136.** An insert can contain a list of rows or a query supplying them. `Expr[][]` means an array of arrays of expressions. An update holds pairs of destination columns and new expressions. A delete only needs the table and possible filter. `Statement` collects all the permitted commands. Its tag is `kind`.

Three values that can look alike have different jobs.

| Example | Meaning |
|---|---|
| `where: null` | No WHERE clause was written. |
| `{ type: 'literal', value: null }` | The user explicitly wrote SQL NULL. |
| `groupBy: []` | There are zero grouping expressions. |

The difference matters. With no WHERE clause, every row passes. With `WHERE NULL`, every condition is unknown, so no row passes.

## 5. How the parser reads SQL

Open [parser.ts](src/engine/parser.ts). At 655 lines it can look intimidating. For the first pass you only need to understand how this ordinary list is read.

```text
index   0       1      2     3     4      5      6   7    8  9
token   SELECT  Price  FROM  BOOK  WHERE  Price  >   400  ;  eof
```

### A second position starting at zero

```ts
class Parser {
  private sql: string;
  private tokens: Token[];
  private pos = 0; // index of the next token to read

  constructor(sql: string, tokens = tokenize(sql)) {
    this.sql = sql;
    this.tokens = tokens;
  }
```

`private pos = 0` means “the next unread token is token zero”. `this.sql` keeps the text with the original spacing. `this.tokens` keeps recognized pieces. The constructor accepts tokens if the caller already has them. Otherwise the default `tokenize(sql)` makes them. That’s how the API can show tokens and parse them without scanning twice.

```ts
peek(offset = 0): Token {
  return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
}
atEnd(): boolean {
  return this.peek().kind === 'eof';
}
```

`peek()` reads at the cursor without moving it. `peek(1)` looks one token further ahead. The default offset of zero asks for the current token. Taking the smaller of two numbers with `Math.min` prevents looking past the last element. With ten tokens the last index is nine, where `eof` waits.

```ts
private next(): Token {
  return this.tokens[this.pos++];
}
```

`this.pos++` uses the **old** position as the index and increases it for the next read. On the first call you get SELECT and leave pos at 1. Writing `++this.pos` instead would increment first, skip SELECT and return Price.

`previousEnd()` looks back at `pos - 1` and retrieves the end character offset. Before the first token there’s no previous element. The optional access and the `?? 0` fallback make its answer zero.

### Look, accept, expect

A **grammar rule** tells us which pieces can occur at one point in a statement. You can express the idea of a simple query in one line. Brackets here mean optional.

```text
SELECT item [, item ...] FROM table [WHERE expression]
```

[Lines 83–114](src/engine/parser.ts#L83-L114) turn that grammar into three kinds of questions.

- `isWord('WHERE')` asks what’s here. It checks the kind, ignores quoted names and compares uppercase text. `isSymbol` compares the literal symbol. Neither moves.
- `acceptSymbol(',', ')')` looks for **one of** those alternatives. It returns the actual symbol and moves once on success. Otherwise it returns null and stays still.
- `acceptWord('GROUP', 'BY')` needs **all** those words in that order. Look at the implementation.

```ts
private acceptWord(...words: string[]): boolean {
  if (!words.every((w, k) => this.isWord(w, k))) return false;
  this.pos += words.length;
  return true;
}
```

`...words` gathers the arguments into an array. `every` calls the function with a word `w` and its index `k`. It checks GROUP at offset 0, then BY at offset 1. A mismatch returns false before changing `pos`. A full match advances by two. This is important for alternatives like `LEFT JOIN` and `LEFT OUTER JOIN`.

`expectWord('FROM')` and `expect(')')` call the accept methods, but failure now triggers `fail`. `fail` reads the original text at the current token and throws a `SqlError`. The return type `never` means the method cannot return normally.

> **Debug this line.** In `SELECT Price BOOK;`, BOOK can legally be an alias. The parser reads it that way and reports that FROM is missing near the semicolon. The reported position is where the parser realized it couldn’t continue. The actual omission was earlier.

### From a script to one statement

[Lines 20–56](src/engine/parser.ts#L20-L56) define special word lists and two ways into the parser. `RESERVED` prevents a required word like FROM from being swallowed as an alias. `sqlName` puts double quotes around stored names when the generated SQL needs them. Separate sets recognize aggregates and functions such as `SYSDATE` that can appear without parentheses.

```ts
const p = new Parser(sql, tokens);
const out: { stmt: Statement; text: string }[] = [];
for (;;) {
  while (p.acceptSymbol(';', '/')); // skip empty statements
  if (p.atEnd()) return out;
  const start = p.peek().start;
  const stmt = p.statement();
  out.push({ stmt, text: sql.slice(start, p.previousEnd()).trim() });
  if (!p.atEnd() && !p.isSymbol(';') && !p.isSymbol('/')) p.fail('ORA-00933: SQL command not properly ended');
}
```

`out` collects pairs of trees and original text. `for (;;)` deliberately omits a loop condition. Look for the exit inside it. `return out` leaves the function when we reach the end marker.

The semicolon after the `while` is deliberate. Its loop body is empty because the condition already consumes a separator each time it succeeds. Even `;;` between two statements is harmless.

The parser remembers the first character of the next statement. After `statement()` finishes, `previousEnd()` identifies where the last consumed token ended. The slice between these points gives Studio the exact statement text without the separator.

A remaining word where we expect a separator signals an incorrectly ended command. This whole function must finish before the database begins executing a script. A syntax error in the last statement prevents earlier ones in the same submission from running.

`parseExpression` handles a different case. A stored check such as `Price > 0` needs an expression by itself. This entry point also verifies that the expression used up all its input.

**Names and numbers, lines 115–144.** `isName` asks whether the token can be a name. `ident` consumes it or reports an error. `number` accepts an optional minus and reads the numeric value. `nameList` reads the first name, then more while commas exist. `expressionText` runs a parsing function to check syntax and keeps the corresponding text for later.

### Follow the cursor through SELECT

Start at [statement()](src/engine/parser.ts#L147-L179). This method decides what kind of command to build. It **looks** at SELECT because `selectCore` expects to consume that word itself. For INSERT it **consumes** INSERT immediately, so the next method starts at INTO. Both designs work when the caller and the called method agree.

Follow the nine visible tokens from Chapter 3.

| Method | What it consumes | Next token index |
|---|---|---:|
| `statement()` | Recognizes SELECT without moving. | 0 |
| `selectCore()` | Requires SELECT. No DISTINCT or ALL here. | 1 |
| `selectItem()` | Reads Price. FROM is reserved, so no alias. | 2 |
| `selectCore()` | Requires FROM. | 3 |
| `tableRef()` | Reads BOOK. The default alias becomes book. | 4 |
| `acceptWord('WHERE')` | Consumes WHERE. | 5 |
| `columnOrSequence()` | Reads the second Price. | 6 |
| `comparison()` | Accepts the symbol `>`. | 7 |
| `primary()` | Turns 400 into a literal object. | 8 |
| `parseScript()` | Skips the separator and sees eof. | 9 |

[Lines 367–442](src/engine/parser.ts#L367-L442) contain the details. `selectCore` initializes absent clauses with null, false or empty arrays. A `do … while` reads at least one selected item, then repeats if a comma follows. It requires FROM, adds the first table and calls `joinKind` until no join remains. Except for cross joins, it requires an ON expression.

`selectItem` recognizes `*` and looks two tokens ahead for `b.*`. For a normal expression it keeps the original spelling for a heading. An explicit alias such as `AS Books` wins. `tableRef` gives each source a lowercase lookup name.

Nothing here reads the book prices. We’ve built a description of the job.

### Why multiplication happens first

[Lines 445–524](src/engine/parser.ts#L445-L524) implement **precedence**, the rule deciding which operator binds more tightly. This style is called **recursive descent**. A method reads one part of the grammar by asking other methods to read its smaller pieces.

```text
expr → or → and → not → comparison → additive
     → multiplicative → unary → primary
```

The arrows show the calls on the way down. The answer returns in the opposite direction.

```ts
private additive(): Expr {
  let left = this.multiplicative();
  for (;;) {
    const op = this.acceptSymbol('+', '-', '||');
    if (!op) return left;
    left = { type: 'binary', op, left, right: this.multiplicative() };
  }
}
```

Follow `1 + 2 * 3`.

1. Line 501 asks for a multiplication-sized piece. It reads 1 and sees a plus. Plus is outside its job, so it returns a literal 1. Now `left` holds a tree with one node.
2. Line 503 takes the plus. There is an operator, so line 504 doesn’t return.
3. Line 505 asks `multiplicative` for the right child. That method reads 2, sees a star, reads 3, and builds a multiplication node before returning.
4. Now line 505 builds the plus node with the earlier 1 and the complete multiplication. It assigns this larger tree to `left`. Nothing has been added or multiplied yet.
5. The next loop finds no plus, minus or concatenation symbol. It returns the tree. Later the executor obtains 7.

A loop explains another rule. In `10 - 3 - 2`, the first turn saves `10 - 3` as `left`. The next builds `(10 - 3) - 2`. This is **left associativity**. The answer is 5.

`unary` consumes a leading minus and calls itself for the operand. `primary` can consume an opening parenthesis, call `expr` again and require a closing parenthesis. That recursion lets you explicitly change precedence.

### How the other expressions are recognized

Use this as a guide when you meet an unfamiliar SQL expression. Find the method, identify what it consumes, then look at the object it returns.

**Lines 445–465.** `or` combines `and` expressions. `and` combines `not` expressions. `not` consumes a leading NOT and reads another operand. That makes `A OR B AND C` mean `A OR (B AND C)`.

**Lines 467–497.** `comparison` first reads the left side. It normalizes `!=` to `<>`. `IS NOT NULL` stores a flag named `negated`. BETWEEN reads the two bounds itself, so its internal AND cannot accidentally split the condition. For IN, looking ahead for `( SELECT` distinguishes a subquery from a list of expressions.

**Lines 526–559.** `primary` starts with a peek. Numbers and strings already have their values. A quoted word goes directly to name handling. For an ordinary word, inspect the next token. An opening parenthesis can indicate a call. `COUNT(*)` needs special handling because the star has a special meaning.

| Lines | Method and resulting idea |
|---|---|
| 562–574 | `dateLiteral` represents a date as a TO_DATE call. `exists` parses a complete nested SELECT. |
| 577–601 | `cast` turns a requested type into an argument. The optional size is read and discarded here. `extract` makes the requested date part an argument. |
| 604–625 | `aggregate` records DISTINCT and uses a missing argument for COUNT(*). `functionCall` collects ordinary arguments, including an empty list. |
| 628–636 | `columnOrSequence` treats `b.Price` as a lowercase column name and `s.NEXTVAL` as a sequence request. |
| 639–654 | `caseExpr` stores WHEN/THEN pairs and an optional alternative. With `CASE x WHEN 1` it constructs an equality test between x and 1. |

A new spelling can lead to an existing tree shape. That keeps the executor smaller.

### How the remaining statements fit

[Lines 331–365](src/engine/parser.ts#L331-L365) wrap a SELECT block in a complete statement. `...this.selectCore()` copies its fields. The parser checks UNION ALL before UNION so it takes the longer form when possible. Each additional block is stored with its operator. Sorting and row limits belong to the combined answer. For descending order, `nullsFirst` starts true. An explicit NULLS LAST changes that choice.

Now read this **definition**. It’s a code sample for inspection. Creating a table would commit pending work.

```sql
CREATE TABLE REVIEW (
  ReviewId NUMBER PRIMARY KEY,
  BookId NUMBER REFERENCES BOOK(BookId),
  Stars NUMBER DEFAULT 5 CHECK (Stars BETWEEN 1 AND 5)
);
```

[Lines 182–257](src/engine/parser.ts#L182-L257) explain how the shape is built. `createTable` reads each comma-separated entry. `tableConstraint` tries to recognize a rule applying to the table. Otherwise `columnDef` reads a name, a type and optional size and scale. It loops over modifiers until it sees something else. Inline keys go into the table’s constraints too. `checkCondition` keeps the validated expression text. `references` records the parent columns and optional delete action.

`identity` and `createSequence` (259–285) both default to a starting value and step of one. Some sequence options like NOCACHE are accepted for compatibility without changing behavior.

`insert` and `exprList` (288–307) build either nested lists of values or a SELECT tree. `update` (309–320) records each SET assignment and an optional condition. `delete` (322–327) records its table and condition. Missing WHERE means all rows are eligible.

The short branches in `statement` handle DROP, TRUNCATE, COMMIT, SAVEPOINT, ROLLBACK and DESCRIBE. A plain rollback records a null savepoint. A named rollback records the name. The database will decide what that name refers to.

## 6. The executor, one row at a time

The parser has finished. There is still no answer. The **executor** is the part that reads actual rows and turns instructions into results. Open [executor.ts](src/engine/executor.ts) and run the bookstore query from Chapter 1.

```sql
SELECT c.CatName, COUNT(*) AS Books
FROM BOOK b JOIN CATEGORY c ON b.CatId = c.CatId
WHERE b.Price > 100
GROUP BY c.CatName
ORDER BY Books DESC;
```

Open **Executor**. Before reading any loops, write these numbers on a piece of paper.

| Step | Input | Output | Question answered |
|---|---|---:|---|
| FROM | BOOK | 14 rows | Which books exist? |
| INNER JOIN | 14 books and 11 categories | 14 rows | What is each book’s category? |
| WHERE | 14 rows | 11 rows | Which prices exceed 100? |
| GROUP BY | 11 rows | 6 groups | Which category names survived? |
| SELECT | 6 groups | 6 rows | How many books per group? |
| ORDER BY | 6 rows | 6 rows | Which count comes first? |

Look for the moment the **unit** changes. After WHERE we have eleven books. Immediately after GROUP BY we have six collections of books. After SELECT we have six short summaries we could print on a receipt.

`runSelect` (lines 60–80) runs a complete query. `runCore` (83–107) handles one SELECT block. `evaluate` (270–320) answers a smaller question such as “what is this row’s price?” or “does this condition pass?”

The stored trace records completed stages for this outer query. Each `trace?.push(...)` appends a label and an actual count when the caller requested tracing. There is no second execution when you click the tab. The counts describe work that already happened.

### Meet the objects the executor passes around

Read [lines 13–57](src/engine/executor.ts#L13-L57). Most of the executor becomes easier once you know what each object represents.

| Type | What one instance means |
|---|---|
| `Row` | An object whose property names are column names and whose values are cells. |
| `Table` | The schema, the array of stored rows and the next automatic identity number, if applicable. |
| `Catalog` | The two operations the executor asks the database to provide. Find a table, or get a sequence value. |
| `Context` | Everything needed to answer an expression at a particular moment. |
| `ResultRow` | The selected values plus the context that produced them, kept until sorting finishes. |
| `Trace` | An array of completed steps, optionally including their output sizes. |

Here’s part of stored book 3. We’ll leave out fields that don’t affect the example.

```js
{ bookid: 3, price: 400, catid: 210 }
```

Now imagine joining it with this category.

```js
{ catid: 210, catname: 'Data Science' }
```

Both objects have a field named `catid`. If we simply combine them, the second could overwrite the first. `qualify` (396–400) creates a new object, loops through the original property names and puts the table alias in front of each one.

```js
{ 'b.bookid': 3, 'b.price': 400, 'b.catid': 210,
  'c.catid': 210, 'c.catname': 'Data Science' }
```

The dot **inside the quotes** belongs to a single property name. Access it with `row['b.price']`. Writing `row.b.price` would ask for an inner object named b, which we don’t have.

`lc` shortens “convert to lowercase”. MiniDB keeps lookup keys lowercase so that `Price` and `PRICE` can lead to the same stored value.

### Getting ready in runCore

[Lines 83–88](src/engine/executor.ts#L83-L88) prepare the sources before reading rows. Read each assignment as a transformation.

```ts
const sources = s.from.map((j) => ({ alias: j.alias, table: db.table(j.table) }));
const aliases = sources.map((src) => src.alias);
const repeated = aliases.find((a, i) => aliases.indexOf(a) !== i);
if (repeated) throw new SqlError(`ORA-00918: table '${repeated}' appears twice — give one of them an alias`);
const contextFor = (row: Row, group: Row[] | null = null): Context => ({ db, sources, row, group, outer });
```

**84.** `s` is the parsed SELECT block. `s.from` is the array of source descriptions. For each one, `db.table(j.table)` retrieves a real table. The resulting pair keeps the short alias and the actual table together. Even before reading any prices the database can reject a missing table.

**85–87.** Pull the aliases into their own array. For `['b', 'c']`, each name’s first position equals its current index. In `['b', 'b']` the second b has index 1 but `indexOf('b')` returns 0. Unequal positions expose the duplicate. Two references to BOOK are fine if you give them different aliases.

**88.** `contextFor` is a little function that creates context objects. It remembers the database, sources and outer query that existed when it was defined. A function that retains access to surrounding variables is called a **closure**. You only have to supply the changing parts.

| Context field | In the bookstore query |
|---|---|
| `db` | Object providing tables and sequences. |
| `sources` | BOOK as b, CATEGORY as c. |
| `row` | Currently examined row, such as the one for book 3. |
| `group` | Initially null. Later, the collection for a category. |
| `outer` | Null here. A nested query can use this to reach the enclosing row. |

Imagine evaluating `b.Price > 100` twice. The tree stays the same. Change just the row in the context from book 3 to book 11 and the expression changes from true to false. The context is what turns an instruction about a price into a question about **this** price.

### The most surprising line in the join

[Lines 113–128](src/engine/executor.ts#L113-L128) contain a short program worth reading slowly.

```ts
let rows: Row[] = [{}];
s.from.forEach((join, i) => {
  const { alias, table } = sources[i];
  const result: Row[] = [];
  const matchedRight = new Set<Row>(); // right-side rows that found a partner

  for (const left of rows) {
    let matched = false;
    for (const right of table.rows) {
      const combined = { ...left, ...qualify(alias, right) };
      if (join.on && truth(evaluate(join.on, contextFor(combined))) !== true) continue;
      result.push(combined);
      matched = true;
      matchedRight.add(right);
    }
```

Why `[{}]`? Count the elements carefully. `[]` has **zero rows**. `[{}]` has **one row with zero columns**. The loop beginning with `for (const left of rows)` needs to run once for the first table. If it starts with no rows, its body never runs, even when BOOK contains fourteen books.

For the first pass, `i` is 0 and `table` is BOOK. There’s one empty left row. For each right row, `qualify('b', right)` prefixes the book fields. The spread operator copies in the fields from the left, then the right. The empty left contributes nothing.

The first source has no ON condition, so `join.on` is null. JavaScript stops checking the `&&` there. The program reaches `result.push(combined)` fourteen times.

`result` starts fresh for **each table**. `matched` starts false for **each left row**. `matchedRight` is a set for **the entire current table**. Their lifetimes differ because they answer different questions. The next page will put each to work.

> **Predict.** If the first table itself has zero books, how many times does the inner loop run? Zero. The empty starter object lets real books through. It never becomes a fictional book.

### A join on paper, including the failed matches

On the second pass, the left side contains fourteen book rows. The right side is CATEGORY. This time `join.on` holds the tree for `b.CatId = c.CatId`.

Follow just book 3. Its category number is 210.

| Right row | Comparison | Action |
|---|---|---|
| 200, Programming | `210 = 200` is false | Skip this pair. |
| 201, Databases | `210 = 201` is false | Skip this pair. |
| 202 through 209 | Eight more false comparisons | Skip these pairs. |
| 210, Data Science | `210 = 210` is true | Save this combined row. |

The engine tries **14 × 11 = 154** pairs at this step. Only fourteen survive. The trace says fourteen because it reports output rows. It doesn’t count comparisons. That distinction is important when reasoning about performance.

Here is the condition in plain English. If an ON test exists, evaluate it using the combined row. If the answer is anything except true, `continue` jumps to the next right row. Otherwise keep the pair, set `matched` and remember the right row in `matchedRight`.

Why keep looking after a match? Write the query in the other direction, categories first. Category 210 matches **four** books. A `break` after the first match would silently lose the other three.

At line 136, `rows = result` makes these successful pairs the starting input for the next table. When the sources are exhausted, `return rows` sends the combined rows back to `runCore`.

> **Try it.** Run `SELECT COUNT(*) FROM BOOK b CROSS JOIN CATEGORY c;`. There’s no ON filter, so the result is 154. The final answer contains one row holding the number 154. Distinguish a count **inside** a cell from the count of rows on screen.

### What happens when nothing matches?

A regular inner join keeps only successful pairs. Sometimes a missing partner is exactly what you’re trying to find.

```sql
SELECT c.CatName, COUNT(*) AS JoinedRows,
       COUNT(b.BookId) AS ActualBooks
FROM CATEGORY c LEFT JOIN BOOK b ON c.CatId = b.CatId
GROUP BY c.CatName
ORDER BY c.CatName;
```

Look at Art. It has **one joined row** and **zero actual books**. How can both be true?

[Lines 129–140](src/engine/executor.ts#L129-L140) check `matched` after all the right rows have been examined. For Art, `matched` is still false. A LEFT or FULL join keeps the left category row by itself. The row contains the category fields and lacks the book fields. Later, lookup converts a missing book field into SQL NULL.

`COUNT(*)` counts the retained category row. `COUNT(b.BookId)` ignores its missing book ID. This is why the starter query uses the second form.

Four categories lack books. Fourteen matches plus four retained categories give **18 rows** before grouping. This time the left table is CATEGORY.

| Join | What survives in addition to matched pairs |
|---|---|
| INNER | Nothing extra. |
| LEFT | Each unmatched left row. |
| RIGHT | Each unmatched right row. |
| FULL | Unmatched rows on both sides. |

For RIGHT and FULL, look at `matchedRight`. A left row needs only one flag. Right rows can match during many different iterations of the outer loop. The set remembers every right object that matched at least once. A final pass appends those missing from the set.

**Experiment.** Add `WHERE b.Price > 100` before GROUP BY. Art disappears. Its price is NULL, and WHERE keeps only true conditions. Put `AND b.Price > 100` inside ON instead and Art survives again. You’ve changed which stage rejects the pair.

### WHERE, ROWNUM and a subtle plus one

Back to our original bookstore query. Fourteen joined book rows enter [filterWhere](src/engine/executor.ts#L144-L151).

```ts
function filterWhere(rows: Row[], where: Expr | null, contextFor: (row: Row) => Context): Row[] {
  const kept: Row[] = [];
  for (const row of rows) {
    row[ROWNUM_KEY] = kept.length + 1; // the number this row gets if it passes, so "WHERE ROWNUM <= 3" works like Oracle
    if (!where || truth(evaluate(where, contextFor(row))) === true) kept.push(row);
  }
  return kept;
}
```

`kept` starts empty. On each turn the engine assigns a possible row number. The first accepted row should be called row 1 in SQL, even though the first JavaScript array index is 0. If three rows have passed, the next successful one will be number four.

The engine writes this number onto a temporary joined row. `ROWNUM_KEY` is the internal key `#rownum`. The original table row is untouched.

The condition has two ways to succeed. There may be no WHERE clause, in which case `!where` passes. Otherwise the executor evaluates the condition and requires exactly true. Unknown and false both fail here.

| Book in sample order | Price | Candidate number | Kept? |
|---|---:|---:|---|
| 7, Cosmos | 180 | 7 | Yes |
| 8, My Brilliant Friend | 100 | 8 | No |
| 9, Kafka on the Shore | 210 | 8 | Yes |

The rejected book didn’t consume number eight. The final list also excludes book 11 at 90 and book 14 at 75. Fourteen minus three gives **eleven**.

> **Puzzle.** Why does `SELECT * FROM BOOK WHERE ROWNUM > 1;` give no rows here? Every candidate is assigned 1 because `kept.length` stays zero. Every candidate fails.

ROWNUM happens before sorting. To ask for the three highest prices, use `ORDER BY Price DESC FETCH FIRST 3 ROWS ONLY`. Using `WHERE ROWNUM <= 3` would first choose three rows and then sort just those.

### GROUP BY turns eleven rows into six groups

[Lines 154–183](src/engine/executor.ts#L154-L183) begin by asking whether a query needs groups. `isGrouped` says yes for GROUP BY, HAVING or an aggregate expression anywhere in the selected items. Even `SELECT COUNT(*) FROM BOOK` needs a group.

```ts
const groups = new Map<string, Row[]>();
for (const row of rows) {
  const key = JSON.stringify(s.groupBy.map((g) => evaluate(g, contextFor(row, null))));
  const group = groups.get(key);
  if (group) group.push(row);
  else groups.set(key, [row]);
}
```

The type `Map<string, Row[]>` means each key is a string and each value is a list of rows. For every book, evaluate each GROUP BY expression. There’s one here, so book 3 produces `['Data Science']`. `JSON.stringify` makes a repeatable string key from that list.

Why not store the array itself as the key? JavaScript compares arrays by identity. Two freshly created arrays holding the same text are still two separate objects. Equal serialized strings can retrieve the same group. Using a list also handles more than one grouping column.

On the first Data Science book, `get` finds nothing. `set(key, [row])` creates a group containing that book. Book 4 finds the existing array and pushes itself into it. Book 11 never reaches this loop. Book 13 joins the other two.

| Group | Book IDs after the filter | Size |
|---|---|---:|
| Programming | 1, 6 | 2 |
| Databases | 2, 10 | 2 |
| Data Science | 3, 4, 13 | 3 |
| Fiction | 5, 9 | 2 |
| Science | 7 | 1 |
| History | 12 | 1 |

**Check your work.** Add the six sizes. They must sum to eleven. If you got twelve, look for a book priced exactly 100 or one that slipped into two groups.

### From groups to output cells

`groupRows` turns every group into one context. It holds a representative row and the entire collection. The representative supplies the shared category name. The collection supplies the count.

Why is `SELECT CatId, Title FROM BOOK GROUP BY CatId` invalid? Which of four Data Science titles should appear next to 210? [checkGrouped](src/engine/executor.ts#L437-L465) walks the selected expression. A grouping expression or an aggregate is allowed. A stray column triggers `ORA-00979`. `children` lists direct subexpressions. `hasAggregate` searches those children recursively, so even `ROUND(AVG(Price), 2)` triggers grouping.

**HAVING** tests a completed group. Add `HAVING COUNT(*) >= 2` after GROUP BY in our bookstore query. Science and History drop out. WHERE decided which books counted. HAVING decides which counts to show.

[selectList](src/engine/executor.ts#L186-L208) constructs two parallel arrays. One contains the column headings. The other contains **getters**, small functions that calculate the corresponding cells. A star expands to one getter per declared column. `declaredName` recovers the original spelling when there is no alias.

```ts
const { columns, getters } = selectList(s.columns, sources); // 5. SELECT list
let output = contexts.map((context) => ({ context, values: getters.map((get) => get(context)) }));
```

Read the inner `map` first. Call every getter with **one** context. For Data Science the two answers are `['Data Science', 3]`. The outer `map` repeats this once per context. Six contexts produce six arrays. The original context travels alongside each array because a sort may still need it.

**Edge case.** `SELECT COUNT(*) FROM BOOK WHERE Price > 999;` returns one row holding zero. Without an explicit grouping key, line 174 creates one empty group. Adding `GROUP BY CatId` gives zero rows instead. No category survived to supply a group key.

### Sorting, combining and finishing

[Lines 211–265](src/engine/executor.ts#L211-L265) explain why a query can still have work to do after computing the selected cells.

**Duplicates.** `rowKey` serializes the selected values. `uniqueBy` (403–414) builds a Set of seen keys and keeps only the first row for each. `DISTINCT` compares the cells we selected. Two different books can therefore become the same output row if we only select their category number.

**Set operations.** `runSelect` runs the next block, checks that the two lists have the same column count, then calls `combine`. Imagine the first list contains `[1, 1, 2]` and the second contains `[2, 3]`.

| Operator | Result in this implementation |
|---|---|
| UNION ALL | 1, 1, 2, 2, 3 |
| UNION | 1, 2, 3 |
| INTERSECT | 2 |
| MINUS | 1 |

A Set of the second list’s keys makes membership checks easy. Without ORDER BY, don’t rely on the order of a SQL result.

**Sorting.** `orderByValue` looks for a selected position, an alias, or an expression. `ORDER BY 2` uses array index 1 because SQL positions start at one. In our query `Books` is the alias for that same position.

`sortRows` computes every sort key once and attaches it to the row. The comparison function returns a negative number for “a first”, positive for “b first” and zero for a tie. A tie moves to the next sort expression. `compareForSort` handles NULL placement separately and reverses the ordinary comparison for DESC.

**Finishing.** `rows.slice(0, n)` keeps positions 0 through n−1 for a positive limit. The final `map` discards temporary contexts. It returns column headings and plain cell arrays to the database. For the bookstore query the first array is `['Data Science', 3]`.

## 7. Inside evaluate

The previous chapter followed whole rows. Now zoom in on the part of [executor.ts](src/engine/executor.ts#L270-L320) that answers one question about one row. At the center of the executor there’s a choice based on `e.type`. Each `case` describes one kind of expression.

```ts
export function evaluate(e: Expr, ctx: Context): Value {
  switch (e.type) {
    case 'literal': return e.value;
    case 'column': return lookup(e.name, ctx);
    case 'unary': {
      const v = evaluate(e.operand, ctx);
      if (v === null) return null;
      return e.op === '-' ? -mustNumber(v) : !truth(v);
    }
    case 'binary':
      if (e.op === 'AND' || e.op === 'OR') return andOr(e.op, e.left, e.right, ctx);
      return binary(e.op, evaluate(e.left, ctx), evaluate(e.right, ctx));
```

Try `b.Price > 100` on book 3. The top node is binary. Its operator is `>`, so we reach the call to `binary`. JavaScript must obtain the argument values before entering that function.

```text
evaluate(>, context for book 3)
  evaluate(column b.price, same context)
    lookup('b.price', context)       → 400
  evaluate(literal 100, same context) → 100
  binary('>', 400, 100)               → true
```

The two calls to `evaluate` inside `evaluate` are ordinary calls with smaller inputs. The literal is the easiest stopping case. Return the value that was stored when parsing. A column is another stopping case. Ask `lookup` for the value in this row.

A unary expression has one operand. Evaluate it once. Return NULL if it’s unknown. Otherwise negate the number or invert the truth value. Notice the minus sign can describe an operation on a whole expression like `-(Price + 5)`.

> **Do the next one yourself.** Change the row to book 11 and keep the same tree. Which single number in the call stack changes first? Lookup now returns 90. The literal is still 100. The comparison returns false, and WHERE skips the row.

### How a name becomes a value

[lookup, lines 326–336](src/engine/executor.ts#L326-L336), has to answer two questions. Who owns this name? And what value does the owner have in this row?

Take `b.price`. The code checks for a dot and splits the text into alias `b` and column `price`. For plain `price` the alias would be null, meaning “any source may qualify”.

Then it searches `context.sources`. The outer `filter` keeps sources with a matching alias. The inner `some` asks whether a declared column has this name. Here’s the decision table.

| Owners found | Next action |
|---|---|
| More than one | Report ambiguous column, ORA-00918. |
| Exactly one | Read its qualified key from the row. Missing outer-join fields become NULL. |
| None | Try the enclosing query. If there isn’t one left, report ORA-00904. |

Why consult the schema instead of searching through the row’s values? An unmatched LEFT JOIN row can legitimately lack its book fields. A declared-but-missing `b.price` should yield NULL. A misspelled `b.prcie` should be an error.

```sql
SELECT CatId
FROM BOOK b JOIN CATEGORY c ON b.CatId = c.CatId;
```

Both sources declare CatId. Qualify it with `b.` or `c.` and run again. The fact that the two numbers happen to be equal here doesn’t tell the engine which name you meant.

One special name takes a shortcut. `rownum` reads `ROWNUM_KEY` directly because the filter created it internally.

**Code-reading detail.** The loop `for (let c = ctx; c !== null; c = c.outer)` doesn’t count integers. It visits linked contexts. Moving to `c.outer` after a miss allows an inner query to refer to a row in an enclosing query.

### True, false and “we don’t know”

Suppose a customer’s birthday is missing. Is the customer older than 30? You can’t answer. Saying “false” would claim to know they are 30 or younger. SQL models this third outcome with NULL.

```sql
SELECT NULL = NULL AS EqualTest,
       NULL IS NULL AS MissingTest,
       FALSE AND NULL AS AndTest,
       TRUE OR NULL AS OrTest
FROM DUAL;
```

Expect NULL, TRUE, FALSE and TRUE. Comparing two unknown values gives an unknown answer. Testing whether a value is missing can give a definite answer.

[andOr, lines 342–350](src/engine/executor.ts#L342-L350), implements a useful shortcut.

```ts
const decisive = op === 'OR'; // the value that settles the answer on its own: TRUE for OR, FALSE for AND
const a = truth(evaluate(left, ctx));
if (a === decisive) return decisive; // short-circuit: no need to look at the right side
const b = truth(evaluate(right, ctx));
if (b === decisive) return decisive;
if (a === null || b === null) return null;
return !decisive;
```

For OR, one true answer settles everything. For AND, one false answer does. The variable `decisive` holds whichever value settles this operator. If the first operand settles it, the right side is never evaluated. This is **short-circuit evaluation**. Otherwise check the second side. If neither settled it but one was unknown, return NULL. The last line covers two false values for OR or two true values for AND.

[binary, lines 353–374](src/engine/executor.ts#L353-L374), handles ordinary operators. Concatenation joins text using `||` and treats NULL as empty text here. Other operations propagate NULL. Comparisons examine the sign of `compare(a,b)`. Arithmetic converts both inputs using `mustNumber`. Division by zero raises ORA-01476.

> **Remember the two gates.** WHERE admits only true. A CHECK constraint rejects only false. An unknown value fails to prove a search condition but also fails to prove a rule violation. Add NOT NULL if the field must be present.

### The rest of the expression switch

Read [lines 283–320](src/engine/executor.ts#L283-L320). These cases reuse the same small operations in different combinations.

**BETWEEN** evaluates the operand and both boundaries. With known values it checks `low <= value <= high` using two comparisons. Endpoints count. The `negated` flag reverses a known answer. This implementation returns NULL when any of the three inputs is missing.

**IN** obtains values from an expression list or the first column of a nested result. A match settles the question. With no match, a NULL somewhere in the list can still make the answer unknown.

```sql
SELECT 2 IN (1, 2, NULL) AS Found,
       3 NOT IN (1, 2, NULL) AS Missing
FROM DUAL;
```

The first cell is true. The second is unknown. The unknown item might have been 3, so we can’t say that 3 was absent.

**LIKE** translates a SQL pattern into a regex with `likeToRegex` (416–424). A percent sign allows any amount of text, including none. An underscore matches one character. It escapes ordinary punctuation and anchors both ends. `'Data%'` matches a title beginning with Data. `'%Data%'` finds it anywhere.

**IS NULL** asks directly whether the evaluated operand equals JavaScript null. It can reverse its answer for IS NOT NULL.

**CASE** visits the WHEN entries in order and evaluates only the first matching THEN expression. If none matches, use ELSE or NULL.

**Calls** evaluate the arguments with `map`, then pass the resulting array to `callFunction`. This matters because even a fallback argument is evaluated before a function receives it. An aggregate takes the separate path described next. A sequence calls `ctx.db.sequence` to read or advance a named counter.

### COUNT, SUM and AVG from the inside

[aggregate, lines 377–394](src/engine/executor.ts#L377-L394), receives one aggregate node and the current context. There must be a group. Otherwise there’s no list of rows to combine, so the function rejects the call.

If `e.arg` is null, the parser recognized `COUNT(*)`. The answer is simply `ctx.group.length`. For other aggregates, follow this transformation using our surviving Data Science books.

```text
group of rows        book 3      book 4      book 13
evaluate Price          400         150          450
remove NULLs         [400, 150, 450]
sum                  0 → 400 → 550 → 1000
average              1000 / 3
```

For every row the code calls `evaluate(arg, { ...ctx, row, group: null })`. The spread keeps the source tables and outer context. Replacing row makes the expression see a different price each turn. Clearing group makes this a calculation about a single row.

The filter removes missing results. If DISTINCT is present, `uniqueBy` removes repeated values. COUNT returns how many are left. For other aggregates an empty list returns NULL. MIN and MAX use `reduce` to keep the smaller or larger value so far. SUM and AVG convert each number and accumulate a total.

```sql
SELECT COUNT(*) AS AllRows, COUNT(BirthDate) AS KnownDates
FROM CUSTOMER;
```

The sample has twelve customers and ten recorded birth dates. This is a useful test because a mistaken implementation using the length for both would return twelve twice.

Try `SELECT ROUND(AVG(Price), 2) AS MeanPrice FROM BOOK WHERE CatId = 210 AND Price > 100;`. The inner aggregate produces the average. The outer scalar function rounds it to **333.33**.

### A query inside a query

Imagine the shop owner asks for the books priced above the average of the **whole store**.

```sql
SELECT Title, Price
FROM BOOK
WHERE Price > (SELECT AVG(Price) FROM BOOK)
ORDER BY Price DESC;
```

The right side is a **scalar subquery**. It’s supposed to supply one value. MiniDB calls `runSelect` again and reads `rows[0]?.[0] ?? null`. The first index picks a row and the second picks a column. No row gives NULL. More than one row gives ORA-01427.

Now ask a different question. Which categories have no books at all?

```sql
SELECT c.CatName
FROM CATEGORY c
WHERE NOT EXISTS (
  SELECT 1 FROM BOOK b WHERE b.CatId = c.CatId
)
ORDER BY c.CatName;
```

This one is **correlated**. Its answer depends on which outer category we are currently examining.

1. The outer query reaches Programming with CatId 200.
2. The inner query has source b. To read `c.CatId`, lookup follows `outer` and finds 200.
3. Books 1 and 6 match. EXISTS checks whether the returned array has any rows. It does. NOT turns true into false, so Programming is skipped.
4. For Art, 209, the inner result is empty. NOT EXISTS is true. Art is kept.

The result is Art, Children, Poetry and Self-Help. The inner `SELECT 1` can return any constant because EXISTS only checks whether a row exists.

This small engine executes the nested query when the expression is evaluated. A database optimizer might calculate an independent average once or use an index to find matching books quickly. Our outer trace doesn’t display an extra set of steps for every nested call.

## 8. How the database remembers

You know how a question gets answered. Now consider a change. A customer places an order. Where does the row go? How do we know the customer exists? What if the last of ten new rows is invalid?

Open [database.ts](src/engine/database.ts). Read lines 24–70 first. The `Database` class owns the changing state. One instance represents the current collection of tables and its pending work.

| Field | Why it exists |
|---|---|
| `tables` | A Map from a lowercase name to a Table. `get('book')` retrieves schema and rows together. |
| `sequences` | Named counters. Each stores a step, the next number and the most recently returned number. |
| `committed` | A saved string representing the last committed tables. |
| `savepoints` | Names mapped to earlier table snapshots within the current transaction. |
| `nextConstraintId` | Counts unnamed rules so the engine can generate names such as SYS_C000001. |
| `parsedChecks` | Maps SQL text for checks and defaults to a previously built expression tree. |
| `file` | Optional path used to persist changes across restarts. |
| `pending` | Tells the interface that a data-changing statement has run since the last commit or full rollback. |

When `new Database(file)` runs, the constructor remembers the path. If a saved file exists it reads the text, converts JSON back to objects and rebuilds the lookup maps. Each named sequence’s current value starts out unset for the new session. The constructor then takes a starting snapshot.

Without a file the engine works in memory. Most tests use that mode. The web server supplies `data/bookstore.json` by default and runs the setup script when there are no tables. The engine itself knows nothing about bookstores. You could give it an entirely different schema.

> **Think about ownership.** If you close the browser tab but leave Node running, the database object still lives inside Node. Refreshing a tab doesn’t roll back a change.

### What happens when you press Run?

[execute, lines 73–82](src/engine/database.ts#L73-L82), receives a string, normalizes Windows line endings, and tries to parse the entire script. A parse failure produces a result with the error and no rows. There’s no statement timer yet.

On success, the line using `statements.map` visits each statement in order. It makes a new trace array for each one when tracing is enabled. Otherwise it passes `undefined`. Mixing all the traces in a single array would make it hard to tell which statement did what.

[executeOne, lines 84–112](src/engine/database.ts#L84-L112), handles one statement.

1. Record the time with `performance.now()`. Make a result with empty rows, an empty message and zero elapsed time.
2. Check the statement kind against two sets. **DDL**, data definition language, changes structure. **DML**, data manipulation language, here means INSERT, UPDATE or DELETE.
3. Commit any pending work before DDL. Before either kind of change, save a copy of the tables so the statement can be undone.
4. Ask `run` (167–197) to dispatch by `stmt.kind`. A SELECT calls `runSelect`. An insert calls `insert`. A commit calls `commit`. The switch connects each tree shape to a method.
5. Copy the returned fields into the result. DDL commits again on success. DML sets `pending`. A failed change restores the earlier tables and records the error.
6. Subtract the starting time. Return the result and move on.

`Output` describes what a handler supplies. `Result` adds common fields such as source text, timing, error and trace. `errorText` preserves a SQL error’s message and labels unexpected JavaScript errors as internal. `plural` chooses “row” or “rows”.

Studio’s millisecond value measures statement execution here. It excludes the earlier script parsing, the browser’s request and the time needed to draw the table.

### Defining a table and protecting its structure

Click **Schema → CATEGORY**. In the modal find the identity definition and the key constraints. Their source is [the setup script](sql/1-schema-and-data.sql). The modal reconstructs the definition from the current catalog, so whitespace and the placement of rules may differ.

[createTable, lines 255–304](src/engine/database.ts#L255-L304), receives an already parsed definition. It can check facts that a grammar alone cannot know.

1. Check that the name is available. Create a temporary table with empty rows and no next identity number.
2. Add lowercase column names to a Set. A repeated name is an error. Check types and sizes. A plain CHAR defaults to length one.
3. If a column generates identities, require a numeric type, reject a second identity, mark it required and initialize `nextId` from the starting value.
4. Allow at most one primary key. It can contain several columns. Give unnamed constraints generated names. Locate each key column and mark the primary key columns required.
5. Parse and test CHECK conditions. For a foreign key, locate the parent and use its primary key if no target columns were listed. Check the number and uniqueness of the target columns. Only after validation does the table enter the catalog.

The helpers around lines 201–252 do the smaller jobs. `table` finds stored tables and read-only catalog views. `userTable` allows only stored tables to be changed. `column` checks a column by name. `parsed` saves the tree for each expression text so every insert doesn’t have to parse the same rule again.

`emptyContext` supplies a context without a source row for a literal or a default like SYSDATE. `rowContext` qualifies one stored row for a condition like `Price > 0`. We can reuse the SELECT evaluator in both places.

> **Test your understanding.** Could a parser alone know whether category 210 exists? It can recognize the number. The current database contains the evidence needed to check it.

### Inserting a row, one column at a time

Follow [insert, lines 348–377](src/engine/database.ts#L348-L377). The first sample category in the setup script is created with this statement. **Read it only.** Running it on the populated table would request a duplicate name.

```sql
INSERT INTO CATEGORY (CatName) VALUES ('Programming');
```

`targetColumns` contains only CatName. The schema contains CatId and CatName. That difference matters. First the method evaluates each input expression to get plain values. For INSERT … SELECT it takes the rows of a query instead. It checks that each row supplied exactly as many values as the target list.

For each schema column the line `const i = targetColumns.indexOf(c)` asks where to find the value. The general rule is that index zero is valid, and −1 means absent.

| Column | i | What the loop does |
|---|---:|---|
| CatId | −1 | No explicit input and no ordinary default. The identity generator supplies 200, then advances to 201. |
| CatName | 0 | Read `values[0]`, giving Programming. |

Why test `i >= 0` instead of `if (i)`? JavaScript treats zero as false and −1 as true. Using truthiness here would mishandle both cases.

If an ordinary column is omitted, MiniDB evaluates its DEFAULT if present. An explicitly supplied NULL takes the input path. For an identity, a null value triggers generation in this implementation. GENERATED ALWAYS also rejects a supplied non-null value.

The engine fills `row[lc(c.name)]`, calls `checkRow` and appends the converted row. Once all supplied rows have been added, `checkKeys` checks them together.

**Two counters.** A table’s identity lives inside its table snapshot. A named sequence lives separately. `sequence` (222–232) returns the current value for CURRVAL or sets it to the next number and advances for NEXTVAL. Rolling the tables back leaves a named sequence advanced.

### Two passes for two kinds of rule

A **constraint** is a rule the database enforces even if the person writing the SQL forgets it. Look at [checkRow and checkKeys](src/engine/database.ts#L426-L473).

**Pass one, one row.** `checkRow` loops over schema columns. `convertForColumn` converts the value to its declared type and checks size. The method rejects a missing required value, then evaluates each CHECK tree against that converted row. A false check produces ORA-02290 with the constraint name.

**Pass two, across rows.** A single book cannot tell you whether someone else already used its ID. For each primary or unique key, `checkKeys` starts an empty Set. Compute a key. If it’s already present, throw ORA-00001. Otherwise remember it and continue.

[Lines 575–614](src/engine/database.ts#L575-L614) supply the helpers. `hasName` ignores letter case. `foreignKeys` extracts references. `primaryKey` finds a parent’s identifying columns. `isKey` checks whether a column set is declared unique or primary. `keyOf` serializes the values into one comparable string, even for several columns. This implementation skips incomplete keys if any component is NULL. Primary keys have already passed NOT NULL.

```ts
function orphanTest(fk: ForeignKey, parent: Table): (child: Row) => boolean {
  const parentKeys = new Set(parent.rows.map((r) => keyOf(r, fk.refColumns)));
  return (child) => {
    const key = keyOf(child, fk.columns);
    return key !== null && !parentKeys.has(key);
  };
}
```

`orphanTest` builds the set of valid parent keys **once**. It returns a function that remembers that set. Pass one child row to this returned function and it answers whether a real reference is missing its parent.

A new book pointing to category 999 fails in the child direction with ORA-02291. Removing category 210 would strand existing books. `referencing` finds incoming links and the parent direction raises ORA-02292. `describeKey` formats the offending values for the message.

> **Question.** Why check again after an UPDATE? Changing a key can create a duplicate, invent a missing parent or leave an existing child without a parent. The rules must hold after edits as well as inserts.

### Updating and deleting without surprises

[update, lines 379–396](src/engine/database.ts#L379-L396), first resolves assignment names to real columns. It then maps every old row to a row for the new list. If a WHERE condition exists and isn’t true, it returns the original row unchanged. Otherwise it increments the number of matches and copies the row.

```ts
const updated = { ...row };
```

Each SET expression reads the same **old** context and writes to `updated`. Imagine `a = 2` and `b = 9`. For `SET a = b, b = a`, the new a becomes 9 and the new b becomes 2. If both expressions read from the changing copy, you’d get 9 twice. Every changed row is rechecked and the final table goes through key validation.

[delete, lines 398–422](src/engine/database.ts#L398-L422), uses `filter`. A filter describes what to **keep**, so the test looks backwards at first. Keep the row when the deletion condition is **not true**. The number deleted is the old length minus the new length. Without WHERE, the new list is empty.

What happens to related rows? `applyDeleteRules` asks `referencing` for children.

| Rule | What happens when a parent disappears |
|---|---|
| NO ACTION | Leave children alone. Key validation can reject the deletion. |
| ON DELETE CASCADE | Filter out orphaned children. If the list shrank, call the method on that child table to handle further levels. |
| ON DELETE SET NULL | Make an object setting the reference columns to null. Merge it into affected rows and recheck them. |

In the bookstore, deleting a customer can remove the customer’s orders. Deleting a referenced book is restricted. The behavior comes from the foreign key declaration.

**Before a real change**, try the condition with SELECT. A missing WHERE on UPDATE or DELETE can affect every row. The next experiment uses a savepoint to explore a change safely.

### Three different ways to undo a change

A **transaction** is work that can be accepted together or undone together. The database keeps live objects in memory. [Lines 132–164](src/engine/database.ts#L132-L164) show how MiniDB remembers earlier versions.

```ts
private snapshot(): string {
  return JSON.stringify([...this.tables.values()]);
}
private restore(snapshot: string): void {
  const tables = JSON.parse(snapshot) as Table[];
  this.tables = new Map(tables.map((t) => [lc(t.schema.name), t]));
}
```

`this.tables.values()` produces the table objects. The spread inside square brackets collects them into an array. `JSON.stringify` stores the array as text, independent of future mutations. To restore it, `JSON.parse` creates fresh objects. Each pair `[lowercaseName, table]` becomes an entry in a new Map.

| Moment | Which copy matters? |
|---|---|
| A statement fails halfway through | The local snapshot made just before that statement. Earlier successful changes remain. |
| `ROLLBACK TO lesson` | The snapshot named lesson. Changes made before that point remain. |
| `ROLLBACK` | The last committed snapshot. All later table changes disappear. |

`commit` replaces the committed snapshot, clears savepoints, resets pending and calls `save`. When a file is configured, `save` creates the directory, writes tables, sequences and the next generated constraint number to a temporary file, then renames it into place. This reduces the risk of leaving a partially written JSON file. It isn’t a full crash recovery system.

**Practice in a clean Studio session.** First make sure nobody else is using this server and that you have no pending work. Run this block together.

```sql
SAVEPOINT lesson;
UPDATE BOOK SET Price = Price + 1 WHERE BookId = 1;
SELECT Price FROM BOOK WHERE BookId = 1;
ROLLBACK TO lesson;
SELECT Price FROM BOOK WHERE BookId = 1;
ROLLBACK;
```

On the original data you’ll see 251, then 250. ROLLBACK TO restores a named snapshot. In MiniDB the pending flag may remain set until the final full rollback. Don’t put CREATE, DROP or TRUNCATE between these steps. They commit and clear savepoints.

### Asking a database about itself

A **catalog**, or data dictionary, describes what is stored. MiniDB uses [systemView](src/engine/database.ts#L477-L509) to build table-shaped answers on demand. Once an answer looks like a table, the existing executor can sort and filter it.

```sql
SELECT TABLE_NAME, NUM_ROWS
FROM USER_TABLES
ORDER BY NUM_ROWS DESC, TABLE_NAME;
```

The original counts are 16 orders, 14 books, 12 customers, 11 authors and 11 categories. `systemView` obtains an array of stored tables and uses `map` to produce one row per table. For USER_TAB_COLUMNS, one table contributes many rows. `flatMap` maps each table to its column list and flattens those lists into one result.

| View | What to inspect |
|---|---|
| DUAL | One row containing X, useful for expressions. |
| USER_TABLES | Names and current row counts. |
| USER_TAB_COLUMNS | Column position, type, size and whether NULL is allowed. |
| USER_CONSTRAINTS | P for primary key, U for unique, C for check, R for reference. |
| USER_CONS_COLUMNS | Columns and positions used by key constraints. |
| USER_SEQUENCES | Counter names, increments and next numbers. |

`view` (516–525) turns headings and arrays of values into a temporary Table. `Object.fromEntries` builds the row objects from key/value pairs. `userTable` prevents writes to these views.

**Three other ways to inspect structure.** `describe` (329–345) builds the rows for `DESC BOOK;`. `schema` (115–130) supplies the sidebar. `typeText` and `createTableSql` (539–573) reconstruct readable SQL from the current column definitions and constraints.

`dropTable` removes a definition and can remove incoming rules with CASCADE CONSTRAINTS. `truncate` empties a table while keeping its definition and rejects incoming references from other tables. Both are structural commands with automatic commits.

## 9. Values and built-in functions

SQL has its own expectations about text, arithmetic, missing values and dates. [values.ts](src/engine/values.ts) is where MiniDB makes those choices. Start with a small puzzle.

```sql
SELECT '12' + 3 AS Total, '12' || 3 AS Joined FROM DUAL;
```

Expect the number 15 and the text 123. Both expressions receive the same two values, but their operators call different helpers.

**Lines 9–22.** `toNumber` returns an existing number, maps booleans to 1 or 0 and tries JavaScript’s `Number` on text. A blank string or a non-finite result gives null. `mustNumber` calls that helper when an operation requires a valid number. Bad numeric input produces ORA-01722.

**Lines 24–31.** `toText` maps NULL to the empty string for text operations. JavaScript uses binary floating point, which can store `0.1 + 0.2` as `0.30000000000000004`. The helper rounds fractional numbers to ten decimal places when converting to text. The underlying arithmetic still uses JavaScript numbers.

**Lines 34–45.** `compare` returns a negative, zero or positive number. If either input is numeric, subtract the converted values. For text compare the strings in case-sensitive order. `truth` preserves unknown and boolean answers and handles numeric conditions by testing against zero. Prefer explicit comparisons in your SQL.

**Lines 95–139.** `TYPE_KINDS` maps many names to three families. `typeKind` rejects an unknown name. `convertForColumn` supplies the type details and an error label to `convert`.

Try fitting 12.346 into `NUMBER(6,2)`. Round to two decimal places by multiplying by 100, rounding and dividing by 100. The stored number is 12.35. Six total digits minus two fractional places leaves four whole-number digits. An absolute value reaching 10,000 fails. The text branch checks length. The date branch parses a real date before storing it.

### Dates involve two different numbering systems

Read [values.ts, lines 48–92](src/engine/values.ts#L48-L92). The database stores dates as text with a fixed order for year, month and day. Putting the largest unit first means a normal text comparison works for these consistently formatted dates.

```sql
SELECT DATE '2024-02-29' AS LeapDay,
       ADD_MONTHS(DATE '2024-02-29', 1) AS NextMonth
FROM DUAL;
```

Expect 2024-02-29 and 2024-03-31. Why March 31? We asked for one month after the **last day** of February. This engine carries the last-day property forward.

1. `parseDate` tries year-month-day with an optional time, then a form such as `14-MAR-25`. The regex groups capture individual parts. The leading comma in `const [, y, mo, d]` skips the complete match at index 0.
2. The unary plus in `+mo` converts digit text to a number. Input months are 1–12. JavaScript UTC months are 0–11, so `makeDate` subtracts one.
3. A JavaScript Date can silently normalize February 30 into March. The code reads the resulting year, month and day back and checks them against the request. A mismatch returns null.
4. `pad` adds leading zeroes. `formatDate` adds one back to the internal month. It includes a time only if the time differs from midnight. `now` takes local clock fields and puts them into a Date read consistently with UTC getters.

MiniDB’s `twoDigitYear` uses a fixed dividing line. Years 00–49 map to 2000–2049 and 50–99 to 1950–1999. Four-digit years avoid the ambiguity.

[functions.ts, lines 13–35](src/engine/functions.ts#L13-L35), use day zero of the following month to find the last day. `addMonths` starts on day one to avoid accidentally rolling past a short target month, then sets the appropriate day.

### How UPPER and SUBSTR actually run

Look at [functions.ts](src/engine/functions.ts). The key line to understand is the type `Fn = (args: Value[]) => Value`. Every ordinary function accepts one array of computed arguments and returns one cell value. This common shape lets us look up the implementation by name.

```ts
export function callFunction(name: string, args: Value[]): Value {
  const fn = FUNCTIONS[name];
  if (!fn) throw new SqlError(`ORA-00904: "${name}": invalid identifier (unknown function)`);
  if (!NULL_SAFE.has(name) && args.some((a) => a === null)) return null;
  return fn(args);
}
```

Follow `UPPER('book')`. The parser made a call named UPPER. The executor computed the string argument, then passed `['book']`. The registry lookup finds `([s]) => toText(s).toUpperCase()`. The square brackets assign the first array item to `s`. The resulting text is BOOK.

The guard on line 186 returns NULL when a normal function receives a missing input. Functions specifically meant to handle NULL appear in `NULL_SAFE`. They make their own decision instead.

Now read the position arithmetic in SUBSTR.

```ts
const text = toText(s);
const position = num(start);
let from = 0; // SQL counts from 1, JavaScript from 0
if (position > 0) from = position - 1;
if (position < 0) from = Math.max(0, text.length + position);
const to = len === undefined ? text.length : from + Math.max(0, num(len));
return text.slice(from, to) || null; // Oracle: an empty string is NULL
```

`SUBSTR('Ahmed', 2, 3)` starts at SQL position two, JavaScript index one. The exclusive end is `1 + 3 = 4`. Positions 1, 2 and 3 spell **hme**. A start of −2 counts from the right and gives **ed** when length is omitted. Zero keeps the initial offset zero. `Math.max` prevents a negative starting offset here.

`INSTR` makes the opposite conversion. JavaScript’s `indexOf` returns zero for the first character and −1 for a missing match. Adding one gives SQL position one or zero for no match.

> **Practice.** Ask for `SUBSTR('Database', -4)`. Work out the starting position before running it. The length is eight. Start at index four and take the remaining characters to get `base`.

### A field guide to the function registry

Every entry in [FUNCTIONS](src/engine/functions.ts#L98-L179) uses that same calling convention. Read by family. For each one, find the incoming values and the one value going back.

| Lines | How the implementation works |
|---|---|
| 100–103 | UPPER and LOWER change case. INITCAP lowercases then capitalizes letters at word boundaries using a regex. LENGTH reads the JavaScript string length. |
| 105–122 | SUBSTR slices. INSTR searches. CONCAT joins. LPAD and RPAD fill to a width then slice. TRIM, LTRIM and RTRIM remove whitespace. REPLACE substitutes matches. REVERSE spreads text into an array, reverses it and joins it. |
| 125–138 | ABS removes a sign. ROUND and TRUNC scale by a power of ten, then round or drop the fraction and scale back. TRUNC also strips time from a date. CEIL and FLOOR round up and down. MOD uses a remainder. POWER, SQRT and SIGN use numeric operations. |
| 139–140 | GREATEST and LEAST reduce the arguments of **one call**. MAX and MIN reduce values across **rows of a group**. |
| 143–155 | Clock functions format the current date. MONTHS_BETWEEN and ADD_MONTHS call helpers. LAST_DAY finds month end. EXTRACT uses a lookup by part name. |
| 158–165 | TO_CHAR selects number or date formatting. TO_DATE parses input. TO_NUMBER removes currency and grouping marks. CAST calls the ordinary conversion helper. |
| 168–177 | NVL substitutes a fallback. NVL2 chooses by presence. COALESCE finds the first non-null argument. NULLIF returns NULL for equal non-null text representations. DECODE searches pairs of choices. |

In `DECODE(x, 1, 'one', 2, 'two', 'other')`, the first item is x. The remaining five arguments contain two pairs and one default. The loop advances by two to jump from one comparison value to the next. An odd number of remaining items means the last is the default.

### Three helpers worth taking apart

**MONTHS_BETWEEN, lines 22–28.** Calculate the year difference times twelve, then add the difference in month numbers. If the day numbers match or both dates are month ends, return that whole number. Otherwise compute additional days including time. The code divides the seconds difference by 86,400 because one day contains that many seconds. Divide the resulting extra days by 31 for the fractional month.

**Formatting, lines 38–67.** `FORMAT_TOKEN` recognizes pieces like YYYY and MON in a date model. `toChar` uses `replace` with a callback. Each recognized piece is handed to a switch, which returns the year, month, day or time component. `matchCase` makes MON, Mon and mon produce different capitalization. The arrays MONTHS and DAYS supply the English names.

```sql
SELECT TO_CHAR(DATE '2025-03-14', 'DD-Mon-YYYY') AS Label,
       TO_DATE('14/03/2025', 'DD/MM/YYYY') AS Parsed
FROM DUAL;
```

The answers are `14-Mar-2025` and `2025-03-14`. One direction presents a date to a person. The other tells the engine how to interpret supplied text.

**Reading a date, lines 69–88.** `toDate` builds a regex from the requested format. It saves the order of the parts as it goes. Each match group becomes a field. `m[i + 1]` starts at one because group zero is the entire match, exactly as in the lexer. The reconstructed parts go through `makeDate` for validation.

`numberToChar` (91–96) counts requested digits after the dot, calls `toFixed`, adds thousands separators if requested and restores the sign and optional currency symbol. These are selected format features. Avoid promising complete Oracle compatibility.

> **Connect the ideas.** The lexer, LIKE and date conversion all use regular expressions for different jobs. In each case, identify which text is being examined and who created the pattern.

## 10. From the browser to the engine

You can understand the database without knowing how to build a website. Now we’ll connect the two. Start with [server.ts](src/api/server.ts), the 76-line program behind Studio.

A **server** listens for requests. The browser is a **client**. **HTTP** is the convention they use for sending requests and responses. An **API** specifies which requests a program accepts and what it returns. `localhost` means this computer. Port `3000` tells the computer which listening program we want.

**Lines 9–20.** The server imports Node’s file and HTTP modules, then our database, lexer and parser. `process.env.PORT ?? 3000` lets a setting override the default. `DB_FILE` selects the database file. The program creates one Database instance shared by requests. This is a single shared session. Two browser tabs can see the same pending work.

**Lines 21–29.** The setup script becomes the first example. For the other two SQL files, the code normalizes line endings and splits before numbered comment headings. It removes the introductory block, separates each heading from its SQL and adds them to the example list.

**Lines 32–41.** `send` sets the status and content type. Objects travel as JSON text. `readJson` receives the body in chunks. `for await` waits for each piece, concatenates them and parses the result when the request ends.

**Lines 43–76.** `http.createServer` registers a function to run on each request. A GET for the home page, stylesheet or script reads a file. Other routes are described on the next page. An unknown route gets HTTP 404. An unexpected server failure gets 500. `listen` starts accepting requests.

> **Find the boundaries.** There is one import direction. The API imports the engine. The engine has no idea which button you clicked. The browser never opens the database file.

### Four requests and two ways to read SQL

The browser’s `api` helper in [studio.js](web/studio.js#L2-L4) calls `fetch`. With no body it requests data using GET. With SQL text it sends POST and a JSON object. The server returns JSON that the browser converts back into objects.

| Route | When and why |
|---|---|
| `GET /api/examples` | On startup, fill the library with SQL from the three scripts. |
| `GET /api/schema` | After a run, refresh tables, column details, row counts and pending status. |
| `POST /api/query` | Execute the script and return results and trace steps. |
| `POST /api/explain` | Read tokens and build a tree for inspection. Leaves database rows unchanged. |

For a tiny request, the body might be this JSON object.

```json
{ "sql": "SELECT 2 + 3 AS Total FROM DUAL;" }
```

[Lines 53–56](src/api/server.ts#L53-L56) run it.

```ts
if (req.method === 'POST' && req.url === '/api/query') {
  const { sql = '' } = await readJson(req);
  const results = db.execute(sql, true);
  return send(res, 200, { results, pending: db.pending });
```

`const { sql = '' }` extracts the text and defaults to an empty string if the property is absent. `true` requests tracing. The response includes columns `["Total"]`, rows `[[5]]`, a message, elapsed time and the recorded stages. One array holds all the rows. Each inner array holds the cells of a single row.

For explain, `input.slice(0, -1)` leaves out the internal eof marker for the browser. The parser still gets the complete input, including eof. If grammar checking fails after successful tokenization the server can return tokens and an error together. That’s why you can still study the Lexer tab on a malformed statement.

An ordinary SQL error can arrive with HTTP status 200. The server answered the request successfully and the result describes the SQL problem. Look inside the result before deciding which part failed.

### How the SQL editor works

[web/index.html](web/index.html) defines the elements. The browser turns them into a tree of objects called the **DOM**. JavaScript can look them up by ID, listen to clicks and change what they contain.

| HTML lines | What appears |
|---|---|
| 1–15 | A document, a linked stylesheet, a deferred script and the header. Deferred means execute after the HTML has been parsed. |
| 17–32 | Sidebar buttons, search field and containers filled with queries or tables. |
| 33–55 | Editor controls, line numbers, colored text, editable text and pending changes. |
| 56–66 | Results, Lexer, Parser and Executor buttons, run status and one shared output container. |
| 68–79 | A dialog for a table’s current definition. |

In [studio.js, lines 2–46](web/studio.js#L2-L46), `$` is a short name for finding a DOM element by ID. `esc` replaces special HTML characters with representations that display as text. A book title containing `<` must remain a title. `icons` stores SVG drawing instructions, and `icon` wraps them in a small vector image.

The editor uses **two layers**. A textarea receives the actual keystrokes and shows the caret. A preformatted block behind it displays colored text. `highlight` matches comments, strings, numbers, words and other characters. `KW` helps decide which words get keyword color. This browser helper only handles appearance. The engine lexer makes the actual token decisions.

`sync` (49–63) draws the colored layer. A temporary element measures each line’s wrapped height to align its number. `syncScroll` copies the scroll position. A ResizeObserver repeats the measurements when the editor changes size.

Lines 64–83 register keyboard and editing events. Ctrl or Cmd with Enter runs the query. Tab inserts two spaces. Editing clears stale results. The clear button empties the textarea and gives it focus again.

### How the four tabs stay in sync

[studio.js, lines 85–260](web/studio.js#L85-L260), contain two different tasks. Some functions **draw** information already in memory. Others **request** new information.

**Drawing results.** `cell` handles NULL, booleans and ordinary values. `table` maps column names to headers and arrays of values to cells. `trace` calculates the largest stage count and uses it as the width reference for bars. A bar half as long means half as many rows, not half the time. `render` handles one statement. `runStatus` summarizes success or errors and adds up the statement timers.

**Choosing a view.** `show` remembers the tab and updates which button is pressed. For Lexer and Parser, it cancels an older timer and waits 140 milliseconds before calling `explain`. This avoids a separate request for every fast keystroke. `explain` remembers both the submitted text and tab. If you switch while waiting, the old reply can be discarded.

**Drawing a tree.** `astNode` calls itself on object fields or array elements. A primitive becomes a leaf. A nonempty object becomes a collapsible branch using HTML details and summary. The depth starts at zero and increases with each recursive call. `renderParser` creates the tree and a JSON view, then hides whichever one you aren’t using. Because the tree remains in the page, its open branches survive toggling formats.

`expandTree` changes the layout. `highlightJson` colors values without changing the underlying JSON. `copyText` asks the clipboard to write the plain text and briefly shows success or failure.

**Running SQL.** `run` ignores a duplicate request while busy, disables Run, sends the SQL, waits with `await` and refreshes the schema. An optional command lets the transaction buttons submit COMMIT or ROLLBACK without replacing your editor text. The `finally` block re-enables the button on either success or failure.

At the bottom of the file, `sync()` and `run()` draw and execute the starter query on page load.

### Sidebar, styles and project files

[studio.js, lines 263–383](web/studio.js#L263-L383), handle the rest of the controls. `expand` changes the editor’s available space. `sidebar` shows or hides the explorer. A media query detects narrow windows. Escape restores the workspace unless a dialog is handling the key.

`choose` loads a selected example and runs it. `showDefinition` displays a table’s generated CREATE statement without executing it. `loadSchema` remembers the names of expanded tables, rebuilds the list from the response, then attaches separate actions for the arrow, table name and View rows.

`renderExamples` searches titles and SQL. It extracts a question or bonus number, groups matches in a Map and renders one collapsible section per topic. The index on each button points back to the original SQL, so filtering doesn’t change what a button runs.

[styles.css](web/styles.css) is the human-written stylesheet. A CSS selector identifies elements. A rule tells the browser how to draw them. Tailwind’s `@apply` combines existing utility styles into one rule.

| Lines | Purpose |
|---|---|
| 1–27 | Find utility classes in HTML and JS. Define fonts, theme colors, buttons and common defaults. |
| 28–53 | Lay out the sidebar, labels, table details and modal. |
| 54–79 | Divide editor and output space. Align both editor layers and position controls. |
| 80–120 | Style the tree, tables, token chips and trace bars. Container queries react to available panel width. |
| 121–139 | Adapt to smaller screens using viewport dimensions. |

[package.json](package.json) names commands. `npm start` and `npm run web` run the API. `npm ci` installs development tools at versions recorded in the lockfile. `npm run css` generates `web/studio.css`. Edit the source styles and regenerate. [tsconfig.json](tsconfig.json) tells TypeScript to check the source and tests strictly without producing JavaScript files. `.gitignore` keeps installed dependencies and your saved data out of Git.

## 11. Prove you understand it

The best test of a mental model is a prediction. Open [engine.test.ts](test/engine.test.ts) and look at the test starting at line 183. It creates a table called t with one column n and just three rows. Their values are **1, 2, 2**. Label the rows A, B and C on paper.

This is a **paper exercise**. The automated test creates its own table. You don’t need to create one in Studio.

```sql
SELECT a.n, COUNT(*)
FROM t a JOIN t b ON a.n = b.n
WHERE a.n > 1
GROUP BY a.n
HAVING COUNT(*) > 1
ORDER BY a.n
FETCH FIRST 1 ROW ONLY;
```

We are joining a table to itself. Think of two copies of the same list, labeled a and b. Which of the nine possible pairs have equal values? Write them down before reading the answer.

| Left row | Right rows that match | Pairs |
|---|---|---:|
| A, value 1 | A | 1 |
| B, value 2 | B and C | 2 |
| C, value 2 | B and C | 2 |

The join produces **five** pairs. WHERE removes A–A. GROUP BY puts the remaining four in **one** group, because the four left values are all 2. HAVING keeps that group. SELECT returns `[2, 4]`. Sorting one row and keeping the first one leave it unchanged.

The test expects counts `3 → 5 → 4 → 1 → 1 → 1 → 1 → 1`. Then a second statement divides by zero and a third rolls back. Each gets its own trace. The failed statement completed only FROM.

> **Change one line in your head.** Replace `COUNT(*)` in SELECT with `COUNT(DISTINCT a.n)`. Keep HAVING unchanged. Four joined rows still reach the group, but they contain one distinct left value. The answer becomes `[2, 1]`.

### How to read the tests and assignment

Run `npm test` from the project root. A **test** is a small program that makes a claim and fails if the observed answer disagrees. In a typical test, first prepare data, then perform an operation, then compare the outcome with a prediction.

[Lines 1–23](test/engine.test.ts#L1-L23) set up helpers. `bookstore` makes a fresh in-memory database. `query` checks for errors and pairs column headers with the last result’s cells. `one` extracts a single value. `errorOf` makes an expected failure easy to inspect. `assert.equal` compares individual values. `assert.deepEqual` checks nested content. `assert.match` compares text to a pattern.

| Test lines | What a passing test tells you |
|---|---|
| 24–46 | Assignment statements execute. The bonus script produces the expected failures. Category numbers start at 200. |
| 47–72 | Bad key and column values produce the expected errors. Precision and rounding are checked. |
| 73–114 | Transactions, failed writes, cascading deletes and reopening a saved file behave as expected in these examples. |
| 115–150 | Sequences and built-in expressions return known answers. |
| 151–182 | Joins, grouping, subqueries, ordering, catalog queries and syntax errors are exercised. |
| 183–219 | Trace sizes match the intermediate results. Generated schema SQL can rebuild the tables in an empty engine. |

[Script 1](sql/1-schema-and-data.sql) establishes the five tables, then inserts parent rows before rows that reference them. [Script 2](sql/2-queries.sql) starts with filters, moves through string and date operations and ends with joins and grouped calculations. [Script 3](sql/3-oracle-features.sql) includes deliberate errors and transaction examples.

**A useful limit of the tests.** A query running without an error doesn’t prove that it returned the right books. Choose one question and add an assertion for the expected rows. Predict the answer from the seed data first. That independent prediction makes the test valuable.

### Locate a bug by asking where it first appears

Try each of these statements separately. All are read-only. The first three are intentionally wrong. Look at the indicated part of Studio before reading the explanation.

```sql
SELECT @ FROM DUAL;
```

**Lexer.** No pattern recognizes the at sign. The error points at position 7. SELECT used six characters, the space used one and the index now points to the eighth character. The parser has no complete token list to work with.

```sql
SELECT 1 FROM;
```

**Parser.** Every token is recognizable. After FROM a table name is required, but the next token is the semicolon. Lexer still has tokens to show. A complete statement tree can’t be built.

```sql
SELECT Price / 0 FROM BOOK;
```

**Executor.** The tree is valid and the book table exists. The problem happens when `binary` tries to compute a division. This explains why a valid-looking tree can produce an error rather than rows.

```sql
SELECT COUNT(*) AS Matches FROM BOOK WHERE Price > 999;
```

**No bug.** No prices pass the filter. The aggregate still returns a valid count of zero. The result has one row. Zero matching books, zero result rows and an execution error are three different outcomes.

When a result surprises you, find the **first** place where you and the program disagree. Did you get the words you expected? Did they connect to the right tree? Did the row count change at the expected stage? Are the values actually stored as you assumed?

This method also works when the UI looks wrong. If the server returned the right rows and the browser shows different values, inspect `cell` and `table` in the web code before changing the join algorithm.

### Your first change to the engine

This is an optional coding exercise. You can do it on paper. Suppose the owner wants a function `SQUARE(x)` that multiplies a number by itself. Where should it go?

The lexer already reads SQUARE as a word. The parser already recognizes a name followed by parentheses as a normal function call. The executor already evaluates the arguments. The missing part is the calculation itself.

In a practice copy of [functions.ts](src/engine/functions.ts#L125-L140), add the following property inside `FUNCTIONS` near ABS.

```ts
SQUARE: ([x]) => num(x) * num(x),
```

Square brackets select the first argument. `num` is the local shorthand for `mustNumber`. The registry’s existing NULL rule handles missing values before the function is called. Restart the practice server to load edited TypeScript.

```sql
SELECT SQUARE(4) AS A, SQUARE(2 + 3) AS B,
       SQUARE(NULL) AS C
FROM DUAL;
```

**After your change**, expect 16, 25 and NULL. On the original engine you should see an unknown-function error. The second answer is the important one. The inner addition runs before SQUARE receives its argument.

Here’s a possible test to add to the practice copy of the test file.

```ts
test('SQUARE receives an evaluated argument', () => {
  const db = new Database();
  assert.equal(one(db, 'SELECT SQUARE(2 + 3) FROM DUAL'), 25);
});
```

Run `npm test`. If the test fails, check the function spelling, the registry entry and the argument calculation.

**Think one step further.** Would a new aggregate be equally simple? An aggregate needs a group of rows. You would also need to recognize its name in the parser, describe its type and implement how those rows combine. You can now predict which parts of the system a feature touches.

### What changes at a million rows?

MiniDB’s design favors seeing how things work. That makes it a good place to ask where the cost comes from. Imagine one million books and one thousand categories.

**Finding a book.** A scan may visit every row even if you ask for one ID. An **index** is an extra structure that maps keys to locations. A tree-shaped index can narrow a search without reading every entry. The cost is more space and more work whenever indexed data changes.

**Joining.** Our nested loops might compare a billion book/category pairs. A possible alternative is a **hash join**. Put categories into a lookup table keyed by CatId, then look up each book’s category. For a general join you must retain every match per key. A database **optimizer** estimates which approach is likely to cost less.

**Storage.** MiniDB keeps the tables in memory and copies table state for a snapshot. A large engine usually splits files into fixed-size pages, keeps frequently used pages in memory and logs changes for recovery. A log can help recover committed work after interruption without rewriting every table for each commit.

**Simultaneous users.** Our server shares one database object. Production systems distinguish sessions and coordinate readers and writers. **Isolation** describes which changes one transaction can observe from another.

You may hear the initials **ACID**.

- **Atomicity** means the unit of work succeeds or is undone.
- **Consistency** means rules that define a valid state still hold after successful work.
- **Isolation** governs the interaction of simultaneous transactions.
- **Durability** means committed work survives failures covered by the system’s guarantees.

MiniDB demonstrates several of these ideas with snapshots, constraints and a saved file. It has no separate per-user transactions or full crash recovery protocol. Knowing exactly where the teaching implementation stops is part of understanding the design.

### Close the code and explain it

Try answering aloud. If you hesitate, go back to the chapter in parentheses and use the sample rows again.

1. Why does the lexer start at zero and stop before length? (3)
2. Why must it advance before skipping a space? (3)
3. Why can the lexer accept `SELECT 1 FROM;` while the parser rejects it? (5)
4. What shape makes multiplication happen before addition? (4–5)
5. Why would replacing `[{}]` with `[]` break every ordinary join? (6)
6. What do 154, 14, 11 and 6 mean in the bookstore query? (6)
7. Why can a category have one joined row and zero books? (6–7)
8. Why can an unknown price pass a CHECK and still fail WHERE? (7–8)
9. Which copy restores the data after a failed INSERT? (8)
10. Why can you add SQUARE without rewriting the parser? (9–11)

### Compare your reasoning

1. Positions count what has already been consumed. At length there is nothing unread.
2. Otherwise the next turn sees the same space forever.
3. Every piece is recognizable. The grammar still needs a table name after FROM.
4. The multiplication is a child of the addition. Evaluate the child first.
5. With zero starting rows the outer loop never starts. One empty row supplies the first combination.
6. The engine examines 154 pairs, joins 14 books to categories, keeps 11 qualifying books and forms 6 groups.
7. A left join preserves an unmatched category. COUNT(*) counts it and COUNT(BookId) ignores the missing ID.
8. CHECK rejects false. WHERE accepts only true. Unknown is neither.
9. The snapshot from just before the statement, preserving earlier work.
10. Ordinary function calls already have syntax, an AST shape and an evaluator. The registry supplies the new behavior.

**Final challenge.** Change the bookstore question to “Which authors have at least two books priced above 100?” Draw the links, predict the order of the stages, then write the SQL. Turn the page for one solution.

### Final challenge, worked through

```sql
SELECT a.AuthId, a.Fname, a.Lname, COUNT(*) AS Books
FROM AUTHOR a JOIN BOOK b ON a.AuthId = b.AuthId
WHERE b.Price > 100
GROUP BY a.AuthId, a.Fname, a.Lname
HAVING COUNT(*) >= 2
ORDER BY Books DESC, a.AuthId;
```

The question asks for authors. We need AUTHOR for their names and BOOK for their prices. AuthId connects the two. WHERE checks individual prices. HAVING checks a total we can only know after grouping.

| AuthId | Fname | Lname | Books |
|---:|---|---|---:|
| 1 | Ahmed | Khalil | 3 |
| 3 | Sara | Hassan | 2 |

Verify with the actual rows. Ahmed wrote books 2, 3 and 10. Sara wrote 4 and 13. Each of those prices exceeds 100. Tarek wrote books 11 and 14, but neither qualifies. Grouping by ID as well as the names keeps two authors with identical names separate.

### What you can now demonstrate

Open the same query in four views. In **Lexer**, point to the `>=` token and explain why its two characters stay together. In **Parser**, find WHERE and HAVING and explain why they occupy different fields. In **Executor**, point out where books become groups. In **Results**, pick Sara and prove the count by locating her two book IDs.

If someone asks where the work happens, start at `db.execute`. Follow `parseScript` to the tree. Follow `runSelect` to `runCore` and watch the row count change. Choose a single value and follow `evaluate` back to the stored row.

That last step is the real test. You can take a number on a screen, find the code that produced it and explain why the number had to be two.
