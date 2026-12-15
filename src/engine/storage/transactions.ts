import fs from "node:fs";
import path from "node:path";
import { SqlError } from "../errors.ts";
import { lowercase } from "../utils.ts";
import type { DatabaseCatalog } from "./catalog.ts";
import type { Sequence, Table } from "./model.ts";

export class Transactions {
  private readonly catalog: DatabaseCatalog;
  private committedTables: string;
  private savepoints = new Map<string, string>();
  private readonly file: string | undefined;
  pending = false;

  constructor(catalog: DatabaseCatalog, file?: string) {
    this.catalog = catalog;
    this.file = file;
    if (file && fs.existsSync(file)) {
      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      for (const table of saved.tables as Table[])
        this.catalog.tables.set(lowercase(table.schema.name), table);
      for (const sequence of saved.sequences as Sequence[])
        this.catalog.sequences.set(lowercase(sequence.name), {
          ...sequence,
          current: null,
        });
      this.catalog.nextConstraintId = saved.nextConstraintId;
    }
    this.committedTables = this.snapshot();
  }

  // Named sequences survive rollback. Table identity counters do not.
  snapshot(): string {
    return JSON.stringify([...this.catalog.tables.values()]);
  }

  restore(snapshot: string): void {
    const tables = JSON.parse(snapshot) as Table[];
    this.catalog.tables = new Map(
      tables.map((table) => [lowercase(table.schema.name), table]),
    );
  }

  commit(): void {
    this.committedTables = this.snapshot();
    this.savepoints.clear();
    this.pending = false;
    this.save();
  }

  savepoint(name: string): void {
    this.savepoints.set(lowercase(name), this.snapshot());
  }

  rollback(savepoint: string | null): void {
    if (savepoint === null) {
      this.restore(this.committedTables);
      this.savepoints.clear();
      this.pending = false;
      return;
    }
    const snapshot = this.savepoints.get(lowercase(savepoint));
    if (!snapshot)
      throw new SqlError(
        `ORA-01086: savepoint '${savepoint.toUpperCase()}' never established`,
      );
    this.restore(snapshot);
  }

  private save(): void {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const data = {
      tables: JSON.parse(this.committedTables),
      sequences: [...this.catalog.sequences.values()],
      nextConstraintId: this.catalog.nextConstraintId,
    };
    const temporaryFile = this.file + ".tmp";
    fs.writeFileSync(temporaryFile, JSON.stringify(data, null, 1));
    fs.renameSync(temporaryFile, this.file);
  }
}
