export const lowercase = (name: string) => name.toLowerCase();

export function hasName(names: string[], name: string): boolean {
  return names.some((candidate) => lowercase(candidate) === lowercase(name));
}

export function splitColumnName(name: string): [string | null, string] {
  if (!name.includes(".")) return [null, name];
  const [alias, column] = name.split(".");
  return [alias, column];
}

export function uniqueBy<T>(items: T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function formatRowCount(count: number): string {
  return count === 1 ? "1 row" : `${count} rows`;
}
