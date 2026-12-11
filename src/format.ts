/** Draws query results as a box table for the terminal. */
import type { Value } from './ast.ts';
import type { Result } from './database.ts';
import { toText } from './values.ts';

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: string) => (s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
export const c = { dim: paint('2'), bold: paint('1'), red: paint('31'), green: paint('32'), cyan: paint('36'), yellow: paint('33') };

export function cell(v: Value): string {
  if (v === null) return 'NULL';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number' && !Number.isInteger(v)) return String(Math.round(v * 100) / 100);
  return toText(v);
}

/** A column is right-aligned when it holds numbers (and maybe NULLs), like in Oracle. */
function isNumberColumn(rows: Value[][], i: number): boolean {
  return rows.some((r) => typeof r[i] === 'number') && rows.every((r) => r[i] === null || typeof r[i] === 'number');
}

export function formatTable(columns: string[], rows: Value[][]): string {
  const text = rows.map((r) => r.map(cell));
  const widths = columns.map((header, i) => Math.max(header.length, ...text.map((r) => r[i].length)));
  const border = (left: string, middle: string, right: string) => c.dim(left + widths.map((w) => '─'.repeat(w + 2)).join(middle) + right);
  const line = (cells: string[]) => c.dim('│') + cells.map((s) => ` ${s} `).join(c.dim('│')) + c.dim('│');

  const out = [border('┌', '┬', '┐'), line(columns.map((h, i) => c.bold(h.padEnd(widths[i])))), border('├', '┼', '┤')];
  for (const r of text) {
    out.push(line(r.map((v, i) => {
      const padded = isNumberColumn(rows, i) ? v.padStart(widths[i]) : v.padEnd(widths[i]);
      return v === 'NULL' ? c.dim(padded) : padded;
    })));
  }
  out.push(border('└', '┴', '┘'));
  return out.join('\n');
}

export function formatResult(r: Result): string {
  const time = c.dim(` (${r.timeMs.toFixed(1)} ms)`);
  if (r.error) return c.red(`✗ Error: ${r.error}`);
  if (r.columns.length) return formatTable(r.columns, r.rows) + '\n' + c.green(r.message) + time;
  return c.green(`✓ ${r.message}`) + time;
}
