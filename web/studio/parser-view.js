import {
  copyText,
  elementById,
  emptyMessage,
  escapeHtml,
  setExpandButton,
} from "./ui.js";

export function setTreeExpanded(on) {
  document.querySelector(".work").classList.toggle("tree-expanded", on);
  const button = elementById("resizeTree");
  if (!button) return;
  setExpandButton(button, on, "parser");
}

let astView = "tree";
export function renderParser(ast) {
  if (!ast.length) {
    elementById("out").innerHTML = emptyMessage("No statements to parse.");
    return;
  }
  let tree = ast;
  if (ast.length === 1) tree = ast[0];
  const json = JSON.stringify(tree, null, 2);
  elementById("out").innerHTML = `<div class="tree-tools">
    <b>Abstract syntax tree</b>
    <div class="flex rounded-lg bg-neutral-100 p-0.5 dark:bg-neutral-800" role="group" aria-label="AST format">
      <button data-format="tree">Tree</button><button data-format="json">JSON</button>
    </div>
    <button id="toggleTree">Expand all</button>
    <button id="copyJson">Copy JSON</button>
    <button id="resizeTree"></button>
  </div><div class="ast" id="astTree">${ast.map((stmt, index) => renderAstNode("Statement " + (index + 1), stmt)).join("")}</div>
  <pre class="sql" id="astJson"></pre>`;
  const resize = elementById("resizeTree");
  const toggle = elementById("toggleTree");
  const formats = document.querySelectorAll("[data-format]");
  function setFormat(format) {
    astView = format;
    const isJson = format === "json";
    if (isJson && !elementById("astJson").hasChildNodes())
      elementById("astJson").innerHTML = highlightJson(json);
    elementById("astJson").hidden = elementById("copyJson").hidden = !isJson;
    elementById("astTree").hidden = toggle.hidden = isJson;
    formats.forEach((button) =>
      button.setAttribute("aria-pressed", button.dataset.format === format),
    );
    elementById("out").scrollTop = 0;
  }
  formats.forEach(
    (button) => (button.onclick = () => setFormat(button.dataset.format)),
  );
  setFormat(astView);
  elementById("copyJson").onclick = (event) =>
    copyText(event.currentTarget, json);
  setTreeExpanded(
    document.querySelector(".work").classList.contains("tree-expanded"),
  );
  resize.onclick = () => setTreeExpanded(resize.ariaPressed !== "true");
  toggle.onclick = () => {
    const open = toggle.textContent === "Expand all";
    document
      .querySelectorAll(".ast details")
      .forEach((node) => (node.open = open));
    if (open) toggle.textContent = "Collapse all";
    else toggle.textContent = "Expand all";
  };
}

function renderAstNode(key, value, depth = 0) {
  const label = `<span>${escapeHtml(key)}</span>`;
  if (value === null || typeof value !== "object") {
    let color = "kw";
    if (typeof value === "string") color = "str";
    if (typeof value === "number") color = "num";
    return `<div class="leaf">${label}: <span class="t-${color}">${escapeHtml(JSON.stringify(value))}</span></div>`;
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
    branches.push(renderAstNode(name, childValue, depth + 1));
  }
  return `<details ${expanded}>
 <summary>${label}<span class="badge">${escapeHtml(hint)}</span></summary>
 <div class="branches">${branches.join("")}</div>
  </details>`;
}

function highlightJson(json) {
  return json.replace(
    /"(?:\\.|[^"\\])*":?|true|false|null|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/g,
    (token) => {
      if (token.endsWith(":")) return escapeHtml(token);
      let color = "kw";
      if (token.startsWith('"')) color = "str";
      else if (/^[-\d]/.test(token)) color = "num";
      return `<span class="t-${color}">${escapeHtml(token)}</span>`;
    },
  );
}

export function renderTokens(tokens) {
  const colors = { number: "num", string: "str", symbol: "kw" };
  elementById("out").innerHTML =
    `<div class="msg"><b>${tokens.length} tokens</b></div>
    <div class="tokens">${tokens.map((token) => `<span class="tok t-${colors[token.kind] || "word"}">${escapeHtml(token.text)}<b>${escapeHtml(token.kind)}</b></span>`).join("")}</div>`;
}
