import fs from "node:fs";
import http from "node:http";
import { Database } from "../engine/database.ts";
import { tokenize } from "../engine/lexer.ts";
import { parseScript } from "../engine/parser.ts";

const { PORT: port = "3000", DB_FILE: databaseFile = "data/bookstore.json" } =
  process.env;
const PORT = Number(port);
const db = new Database(databaseFile);

const setup = fs.readFileSync("sql/1-schema-and-data.sql", "utf8").trim();
if (db.schema().length === 0) db.execute(setup);

const examples = [{ title: "Rebuild database (Q1 + Q2)", sql: setup }];
for (const file of ["sql/2-queries.sql", "sql/3-oracle-features.sql"]) {
  const text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  for (const block of text.split(/\n(?=-- [QB]\d+:)/).slice(1)) {
    const [heading, ...lines] = block.split("\n");
    const sql = lines
      .join("\n")
      .split(/\n\/\*/)[0]
      .trim();
    examples.push({ title: heading.slice(3), sql });
  }
}

function send(
  res: http.ServerResponse,
  status: number,
  body: unknown,
  type = "application/json",
) {
  res.writeHead(status, { "Content-Type": `${type}; charset=utf-8` });
  if (type === "application/json") res.end(JSON.stringify(body));
  else res.end(body as string);
}

async function readJson(req: http.IncomingMessage): Promise<{ sql?: string }> {
  let body = "";
  for await (const chunk of req) body += chunk;
  return JSON.parse(body || "{}");
}

// 1. Serve the fixed Studio assets.
const assets = new Map([
  ["/", ["web/index.html", "text/html"]],
  ["/slides", ["web/slides.html", "text/html"]],
  ["/index.html", ["web/index.html", "text/html"]],
  ["/studio.css", ["web/studio.css", "text/css"]],
  ["/render.js", ["web/render.js", "text/javascript"]],
  ["/studio.js", ["web/studio.js", "text/javascript"]],
]);

// 2. Return the tokens even when the grammar fails.
function explain(sql: string) {
  let tokens;
  try {
    const input = tokenize(sql);
    tokens = input.slice(0, -1).map((token) => ({
      kind: token.kind,
      text: sql.slice(token.start, token.end),
    }));
    const ast = parseScript(sql, input).map((statement) => statement.stmt);
    return { tokens, ast };
  } catch (error) {
    return { tokens, error: (error as Error).message };
  }
}

// 3. Dispatch one request.
const server = http.createServer(async (req, res) => {
  try {
    const asset = assets.get(req.url || "");
    if (req.method === "GET" && asset) {
      const [file, type] = asset;
      return send(res, 200, fs.readFileSync(file, "utf8"), type);
    }
    if (req.method === "GET" && req.url === "/api/schema")
      return send(res, 200, { tables: db.schema(), pending: db.pending });
    if (req.method === "GET" && req.url === "/api/examples")
      return send(res, 200, examples);
    if (req.method === "POST" && req.url === "/api/query") {
      const { sql = "" } = await readJson(req);
      const results = db.execute(sql, true);
      return send(res, 200, { results, pending: db.pending });
    }
    if (req.method === "POST" && req.url === "/api/explain") {
      const { sql = "" } = await readJson(req);
      return send(res, 200, explain(sql));
    }
    send(res, 404, { error: "Not found" });
  } catch (error) {
    send(res, 500, { error: (error as Error).message });
  }
});

server.listen(PORT, () =>
  console.log(`MiniDB Studio running at http://localhost:${PORT}`),
);
