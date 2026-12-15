import assert from "node:assert/strict";
import fs from "node:fs";
import { Database } from "../src/engine/database.ts";

export function queryRows(db: Database, sql: string) {
  const results = db.execute(sql);
  for (const result of results) assert.ifError(result.error);
  const { columns, rows } = results.at(-1)!;
  return rows.map((row) =>
    Object.fromEntries(columns.map((column, index) => [column, row[index]])),
  );
}

export const createBookstore = () => {
  const db = new Database();
  queryRows(db, fs.readFileSync("sql/1-schema-and-data.sql", "utf8"));
  return db;
};
export const queryError = (db: Database, sql: string) =>
  db.execute(sql).at(-1)!.error ?? "";
export const queryValue = (db: Database, sql: string) =>
  Object.values(queryRows(db, sql)[0])[0];
