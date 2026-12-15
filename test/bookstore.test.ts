import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { createBookstore } from "./helpers.ts";

test("every assignment query (Q3–Q44) runs without errors", () => {
  const db = createBookstore();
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
  const db = createBookstore();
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
