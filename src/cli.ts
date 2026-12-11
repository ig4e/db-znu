/**
 * Interactive SQL shell in the style of Oracle SQL*Plus.
 *   node src/cli.ts                       open the shell (database file: data/bookstore.json)
 *   node src/cli.ts a.sql b.sql           run scripts, print every result, then exit
 *   node src/cli.ts --db other.json       use another database file
 * Like SQL*Plus, pending changes are committed when you exit normally.
 */
import fs from 'node:fs';
import readline from 'node:readline';
import { Database } from './database.ts';
import { c, formatResult } from './format.ts';

const args = process.argv.slice(2);
const dbFlag = args.indexOf('--db');
const dbFile = dbFlag >= 0 ? args.splice(dbFlag, 2)[1] : 'data/bookstore.json';
const db = new Database(dbFile);

function run(sql: string, echo: boolean): void {
  for (const r of db.execute(sql)) {
    if (echo) console.log('\n' + c.cyan(r.sql.replace(/^/gm, 'SQL> ')));
    console.log(formatResult(r));
  }
}

function exit(): never {
  if (db.pending) { db.commit(); console.log(c.dim('Pending changes committed.')); }
  process.exit(0);
}

if (args.length) {
  for (const file of args) run(fs.readFileSync(file, 'utf8'), true);
  exit();
}

const HELP = `
${c.bold('Shell commands')}
  @file.sql        run a script            DESC table       describe a table
  help             this help               exit             commit and quit
Statements end with ${c.bold(';')} and may span several lines.
Try:  SELECT table_name, num_rows FROM user_tables;`;

console.log(c.bold('MiniDB') + c.dim(` — an Oracle-style SQL engine written from scratch. Database: ${dbFile}. Type help`));
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: c.cyan('SQL> ') });
let buffer = '';
rl.prompt();
rl.on('line', (line) => {
  const trimmed = line.trim().replace(/;$/, '');
  if (!buffer) {
    if (/^(exit|quit)$/i.test(trimmed)) return rl.close();
    if (/^help$/i.test(trimmed)) { console.log(HELP); return rl.prompt(); }
    if (trimmed.startsWith('@')) {
      try { run(fs.readFileSync(trimmed.slice(1), 'utf8'), true); } catch (e) { console.log(c.red(String(e))); }
      return rl.prompt();
    }
    if (/^desc(ribe)?\s+\w+$/i.test(trimmed)) { run(trimmed, false); return rl.prompt(); } // SQL*Plus: DESC needs no ';'
  }
  buffer += line + '\n';
  if (line.trim().endsWith(';') || line.trim() === '/') {
    run(buffer, false);
    buffer = '';
    rl.setPrompt(c.cyan('SQL> '));
  } else rl.setPrompt(c.cyan(`${String(buffer.split('\n').length).padStart(3)}  `));
  rl.prompt();
});
rl.on('close', exit);
