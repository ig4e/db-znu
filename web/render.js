const esc = (text) =>
  String(text).replace(
    /[&<>"]/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character],
  );
const SQL_KEYWORDS = new Set(
  (
    "SELECT FROM WHERE GROUP BY HAVING ORDER ASC DESC NULLS FIRST LAST FETCH NEXT ROWS ROW ONLY JOIN INNER LEFT RIGHT FULL OUTER CROSS ON AND OR NOT AS IN IS NULL " +
    "LIKE BETWEEN DISTINCT CASE WHEN THEN ELSE END EXISTS UNION ALL INTERSECT MINUS INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE SEQUENCE DROP TRUNCATE IF " +
    "CASCADE CONSTRAINTS PRIMARY FOREIGN KEY REFERENCES UNIQUE CHECK DEFAULT CONSTRAINT GENERATED ALWAYS IDENTITY START WITH INCREMENT COMMIT ROLLBACK SAVEPOINT TO " +
    "DESC DESCRIBE NUMBER VARCHAR2 CHAR DATE INTEGER SYSDATE ROWNUM DUAL NEXTVAL CURRVAL"
  ).split(" "),
);

// SQL highlighting

function highlight(sql) {
  return (
    sql.replace(
      /(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:[^']|'')*'?)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)(\s*\()?|([\s\S])/g,
      (match, cmt, str, num, word, paren, other) => {
        if (cmt) return `<span class="t-cmt">${esc(cmt)}</span>`;
        if (str) return `<span class="t-str">${esc(str)}</span>`;
        if (num) return `<span class="t-num">${num}</span>`;
        if (word) {
          const keyword = word.toUpperCase();
          if (SQL_KEYWORDS.has(keyword))
            return `<span class="t-kw">${word}</span>${paren || ""}`;
          if (paren) return `<span class="t-fn">${word}</span>${paren}`;
          return word;
        }
        return esc(other);
      },
    ) + "\n"
  );
}

const empty = (text) => `<div class="empty">${esc(text)}</div>`;
const failure = (text) =>
  `<div class="msg err" role="alert">${esc(text)}</div>`;
function cell(value) {
  if (value === null) return '<td class="null">NULL</td>';
  if (typeof value === "boolean")
    return `<td>${String(value).toUpperCase()}</td>`;
  if (typeof value === "number") return `<td class="n">${value}</td>`;
  return `<td>${esc(value)}</td>`;
}
function table(result) {
  if (!result.columns.length) return "";
  return `<div class="overflow-auto"><table><thead><tr><th class="index">#</th>
    ${result.columns.map((column) => `<th>${esc(column)}</th>`).join("")}</tr></thead>
    <tbody>${result.rows.map((row, index) => `<tr><td class="index">${index + 1}</td>${row.map(cell).join("")}</tr>`).join("")}</tbody></table></div>`;
}
function trace(result) {
  if (!result.trace) return empty("Parsing stopped before execution.");
  let peak = 1;
  for (const step of result.trace) {
    if (step.count > peak) peak = step.count;
  }
  return result.trace
    .map((step, index) => renderStep(step, index + 1, peak))
    .join("");
}

function renderStep({ stage, detail, count }, position, peak) {
  let summary = "";
  if (count !== undefined) {
    let unit = "row";
    if (["GROUP BY", "AGGREGATE", "HAVING"].includes(stage)) unit = "group";
    if (count !== 1) unit += "s";
    const width = (100 * count) / peak;
    summary = `<i aria-hidden="true"><i style="width:${width}%"></i></i>${count} ${unit}`;
  }
  return `<div class="step"><span class="badge">${position}</span><b>${esc(stage)}</b><span>${esc(detail)}</span><strong>${summary}</strong></div>`;
}

function render(result, tab, multiple) {
  const parts = [];
  if (multiple) {
    parts.push(`<pre class="sql">${highlight(result.sql)}</pre>`);
    if (!result.error)
      parts.push(
        `<div class="msg">${esc(result.message)}<time>${result.timeMs.toFixed(2)} ms</time></div>`,
      );
  }
  if (tab === "executor") parts.push(trace(result));
  else parts.push(table(result));
  if (result.error) parts.push(failure(result.error));
  return `<div class="card">${parts.join("")}</div>`;
}

function astNode(key, value, depth = 0) {
  const label = `<span>${esc(key)}</span>`;
  if (value === null || typeof value !== "object") {
    let color = "kw";
    if (typeof value === "string") color = "str";
    if (typeof value === "number") color = "num";
    return `<div class="leaf">${label}: <span class="t-${color}">${esc(JSON.stringify(value))}</span></div>`;
  }
  const items = Object.entries(value);
  const list = Array.isArray(value);
  if (!items.length)
    return `<div class="leaf">${label}: ${JSON.stringify(value)}</div>`;
  let hint = value.kind || value.type || "{…}";
  if (list) hint = `[${items.length}]`;
  let expanded = "";
  if (depth < 2) expanded = "open";
  const branches = [];
  for (const [childKey, childValue] of items) {
    let name = childKey;
    if (list) name = `[${childKey}]`;
    branches.push(astNode(name, childValue, depth + 1));
  }
  return `<details ${expanded}>
 <summary>${label}<span class="badge">${esc(hint)}</span></summary>
 <div class="branches">${branches.join("")}</div>
  </details>`;
}

function highlightJson(json) {
  return json.replace(
    /"(?:\\.|[^"\\])*":?|true|false|null|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/g,
    (token) => {
      if (token.endsWith(":")) return esc(token);
      let color = "kw";
      if (token.startsWith('"')) color = "str";
      else if (/^[-\d]/.test(token)) color = "num";
      return `<span class="t-${color}">${esc(token)}</span>`;
    },
  );
}

function renderColumn(column) {
  const badges = [];
  if (column.pk) badges.push('<span class="badge pk">PK</span>');
  if (column.fk)
    badges.push('<span class="badge">FK → ' + esc(column.fk) + "</span>");
  return (
    '<div class="col">' +
    esc(column.name) +
    badges.join("") +
    '<span class="type">' +
    esc(column.type) +
    "</span></div>"
  );
}

export {
  esc,
  highlight,
  empty,
  failure,
  render,
  astNode,
  highlightJson,
  renderColumn,
};
