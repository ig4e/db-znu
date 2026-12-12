/**
 * MiniDB Studio runs at http://localhost:3000 with npm start.
 * Uses only Node's built-in http module. The page talks to this tiny JSON API:
 *   POST /api/query   {sql}  -> results of every statement + whether uncommitted changes exist
 *   POST /api/explain {sql}  -> tokens + AST (shows how the engine understood the query)
 *   GET  /api/schema         -> tables, columns, keys + pending flag
 *   GET  /api/examples       -> the assignment queries, read from sql/*.sql
 */
import fs from 'node:fs';
import http from 'node:http';
import { Database } from '../engine/database.ts';
import { tokenize } from '../engine/lexer.ts';
import { parseScript } from '../engine/parser.ts';

const PORT = Number(process.env.PORT ?? 3000);
const db = new Database(process.env.DB_FILE ?? 'data/bookstore.json');

const setup = fs.readFileSync('sql/1-schema-and-data.sql', 'utf8').trim();
if (db.schema().length === 0) db.execute(setup);

// Each "-- Q12: ..." or "-- B3: ..." heading starts a sidebar example.
const examples = [{ title: 'Rebuild database (Q1 + Q2)', sql: setup }];
for (const file of ['sql/2-queries.sql', 'sql/3-oracle-features.sql']) {
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const block of text.split(/\n(?=-- [QB]\d+:)/).slice(1)) {
    const [heading, ...lines] = block.split('\n');
    const sql = lines.join('\n').split(/\n\/\*/)[0].trim();
    examples.push({ title: heading.slice(3), sql });
  }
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
    if (req.method === 'GET' && req.url === '/studio.css')
      return send(res, 200, fs.readFileSync('web/studio.css', 'utf8'), 'text/css');
    if (req.method === 'GET' && req.url === '/studio.js')
      return send(res, 200, fs.readFileSync('web/studio.js', 'utf8'), 'text/javascript');
    if (req.method === 'GET' && req.url === '/api/schema') return send(res, 200, { tables: db.schema(), pending: db.pending });
    if (req.method === 'GET' && req.url === '/api/examples') return send(res, 200, examples);
    if (req.method === 'POST' && req.url === '/api/query') {
      const { sql = '' } = await readJson(req);
      const results = db.execute(sql, true);
      return send(res, 200, { results, pending: db.pending });
    }
    if (req.method === 'POST' && req.url === '/api/explain') {
      const { sql = '' } = await readJson(req);
      // Valid tokens are still useful when the parser rejects the grammar.
      let tokens;
      try {
        const input = tokenize(sql);
        tokens = input.slice(0, -1).map((t) => ({ kind: t.kind, text: sql.slice(t.start, t.end) }));
        return send(res, 200, { tokens, ast: parseScript(sql, input).map((s) => s.stmt) });
      } catch (e) {
        return send(res, 200, { tokens, error: (e as Error).message });
      }
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    send(res, 500, { error: (e as Error).message });
  }
});

server.listen(PORT, () => console.log(`MiniDB Studio running at http://localhost:${PORT}`));
