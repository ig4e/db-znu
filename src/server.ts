/**
 * Web studio: node src/server.ts  ->  http://localhost:3000
 * Uses only Node's built-in http module. The page talks to this tiny JSON API:
 *   POST /api/query   {sql}  -> results of every statement + whether uncommitted changes exist
 *   POST /api/explain {sql}  -> tokens + AST (shows how the engine understood the query)
 *   GET  /api/schema         -> tables, columns, keys + pending flag
 *   GET  /api/examples       -> the assignment queries, read from sql/*.sql
 */
import fs from 'node:fs';
import http from 'node:http';
import { Database } from './database.ts';
import { tokenize } from './lexer.ts';
import { parseScript } from './parser.ts';

const PORT = Number(process.env.PORT ?? 3000);
const db = new Database(process.env.DB_FILE ?? 'data/bookstore.json');

// First run: load the bookstore so the studio is never empty.
if (db.schema().length === 0) db.execute(fs.readFileSync('sql/1-schema-and-data.sql', 'utf8'));

/** Split the .sql files into clickable examples. */
function examples() {
  const out: { group: string; title: string; sql: string }[] = [];
  const files: [string, string][] = [
    ['Part 1 · DDL & Data', 'sql/1-schema-and-data.sql'],
    ['Parts 2–4 · Queries', 'sql/2-queries.sql'],
    ['Bonus · Oracle features', 'sql/3-oracle-features.sql'],
  ];
  for (const [group, file] of files) {
    const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    if (group.startsWith('Part 1')) {
      out.push({ group, title: 'Rebuild the whole database (Q1 + Q2)', sql: text.trim() });
      continue;
    }
    // Each example starts with a "-- Q12: ..." or "-- B3: ..." comment line
    for (const block of text.split(/\n(?=-- [QB]\d+)/).slice(1)) {
      const [first, ...rest] = block.split('\n');
      const sql = rest.join('\n').split(/\n\/\*/)[0].trim();
      out.push({ group, title: first.replace(/^--\s*/, ''), sql });
    }
  }
  return out;
}

function send(res: http.ServerResponse, status: number, body: unknown, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8` });
  res.end(type === 'application/json' ? JSON.stringify(body) : (body as string));
}

async function readJson(req: http.IncomingMessage): Promise<{ sql?: string }> {
  let body = '';
  for await (const chunk of req) body += chunk;
  return JSON.parse(body || '{}');
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html'))
      return send(res, 200, fs.readFileSync('web/index.html', 'utf8'), 'text/html');
    if (req.method === 'GET' && req.url === '/api/schema') return send(res, 200, { tables: db.schema(), pending: db.pending });
    if (req.method === 'GET' && req.url === '/api/examples') return send(res, 200, examples());
    if (req.method === 'POST' && req.url === '/api/query') {
      const { sql = '' } = await readJson(req);
      const results = db.execute(sql);
      return send(res, 200, { results, pending: db.pending });
    }
    if (req.method === 'POST' && req.url === '/api/explain') {
      const { sql = '' } = await readJson(req);
      try {
        const tokens = tokenize(sql).filter((t) => t.kind !== 'eof').map((t) => ({ kind: t.kind, text: sql.slice(t.start, t.end) }));
        return send(res, 200, { tokens, ast: parseScript(sql).map((s) => s.stmt) });
      } catch (e) {
        return send(res, 200, { error: (e as Error).message });
      }
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    send(res, 500, { error: (e as Error).message });
  }
});

server.listen(PORT, () => console.log(`MiniDB Studio running at http://localhost:${PORT}`));
