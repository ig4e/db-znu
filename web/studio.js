import {
  esc,
  highlight,
  empty,
  failure,
  render,
  astNode,
  highlightJson,
  renderColumn,
} from "./render.js";
const elementById = (id) => document.getElementById(id);
async function api(url, sql) {
  const options = {};
  if (sql !== undefined) {
    options.method = "POST";
    options.headers = { "Content-Type": "application/json" };
    options.body = JSON.stringify({ sql });
  }
  const response = await fetch(url, options);
  return response.json();
}

const editor = elementById("sql"),
  highlightLayer = elementById("hl");
const icons = {
  library: "M4 4v16M9 4v16M14 5l5 15",
  expand: "M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5",
  restore: "M9 4v5H4m16 0h-5V4M4 15h5v5m6 0v-5h5",
  database:
    "M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0",
  panel: "M3 4h18v16H3zM9 4v16",
  code: "m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16",
  play: "M6 4v16l13-8z",
  trash: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
  table: "M3 4h18v16H3zM3 10h18M3 15h18M10 10v10",
  close: "M6 6l12 12M18 6L6 18",
  copy: "M9 9h12v12H9zM15 6V3H3v12h3",
  chevron: "m9 6 6 6-6 6",
  tokens: "M3 5h7v5H3zM14 5h7v5h-7zM3 14h4v5H3zM11 14h10v5H11z",
  tree: "M9 3h6v5H9zM12 8v5M5 16v-3h14v3M2 16h6v5H2zM16 16h6v5h-6z",
  steps: "M3 4h9v4H3zM7 10h10v4H7zM12 16h9v4h-9z",
  check: "M4 12l5 5L20 6",
};

function icon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="${icons[name]}"/></svg>`;
}

document
  .querySelectorAll("[data-icon]")
  .forEach((el) => el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon)));

// Wrap long lines in both layers. Measure the painted lines to align the gutter.

// Editor layout and input

function sync() {
  highlightLayer.innerHTML = highlight(editor.value);
  const lines = editor.value.split("\n");
  const mirror = document.createElement("div");
  mirror.innerHTML = lines
    .map((line) => `<div>${esc(line) || "<br>"}</div>`)
    .join("");
  highlightLayer.append(mirror);
  elementById("lines").innerHTML = [...mirror.children]
    .map(
      (line, index) =>
        `<div style="height:${line.offsetHeight}px">${index + 1}</div>`,
    )
    .join("");
  mirror.remove();
  syncScroll();
}
function syncScroll() {
  highlightLayer.scrollTop = elementById("lines").scrollTop = editor.scrollTop;
}
new ResizeObserver(sync).observe(editor);
editor.addEventListener("scroll", syncScroll);
editor.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    run();
  }
  if (event.key === "Tab" && !event.shiftKey) {
    event.preventDefault();
    editor.setRangeText(
      "  ",
      editor.selectionStart,
      editor.selectionEnd,
      "end",
    );
    edited();
  }
});
let tab = "results",
  results = [],
  busy = false;
function edited() {
  sync();
  results = [];
  const active = document.querySelector(".active");
  if (active) active.classList.remove("active");
  show(tab);
}
editor.oninput = edited;
elementById("clear").onclick = () => {
  editor.value = "";
  edited();
  editor.focus();
};

function runStatus() {
  if (busy) return "Running…";
  if (!results.length) return "";
  const errors = results.filter((result) => result.error).length;
  let elapsed = 0;
  for (const result of results) elapsed += result.timeMs || 0;
  let message = `${results.length} statements`;
  let mark = icon("check");
  if (results.length === 1) message = results[0].message;
  if (errors) {
    mark = "";
    message = `${errors} of ${results.length} failed`;
    if (results.length === 1) message = "Failed";
  }
  return `${mark}<span>${esc(message)}</span><time>${elapsed.toFixed(2)} ms</time>`;
}

let explainTimer;
function show(view) {
  if (view !== "parser") expandTree(false);
  tab = view;
  elementById("status").innerHTML = runStatus();
  document
    .querySelectorAll("[data-tab]")
    .forEach((button) =>
      button.setAttribute("aria-pressed", button.dataset.tab === tab),
    );
  const out = elementById("out");
  out.scrollTop = 0;
  clearTimeout(explainTimer);
  if (!editor.value.trim() && !results.length) {
    out.innerHTML = empty("Write SQL or choose a query from the library.");
    return;
  }
  if (tab === "lexer" || tab === "parser") {
    if (tab === "lexer") out.innerHTML = empty("Tokenizing…");
    else out.innerHTML = empty("Parsing…");
    explainTimer = setTimeout(explain, 140);
  } else {
    let placeholder = "Run the query to see this view.";
    if (busy) placeholder = "Running…";
    out.innerHTML =
      results
        .map((result) => render(result, tab, results.length > 1))
        .join("") || empty(placeholder);
  }
}
document
  .querySelectorAll("[data-tab]")
  .forEach((button) => (button.onclick = () => show(button.dataset.tab)));

function expandTree(on) {
  document.querySelector(".work").classList.toggle("tree-expanded", on);
  const button = elementById("resizeTree");
  if (!button) return;
  setExpandButton(button, on, "parser");
  button.setAttribute("aria-label", button.title);
  button.setAttribute("aria-pressed", on);
}
async function copyText(button, text) {
  const original = button.innerHTML;
  button.disabled = true;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
  } catch {
    button.textContent = "Copy failed";
  }
  setTimeout(() => {
    button.innerHTML = original;
    button.disabled = false;
  }, 1400);
}

let astView = "tree";
function renderParser(ast) {
  if (!ast.length) {
    elementById("out").innerHTML = empty("No statements to parse.");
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
  </div><div class="ast" id="astTree">${ast.map((stmt, index) => astNode("Statement " + (index + 1), stmt)).join("")}</div>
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
  expandTree(
    document.querySelector(".work").classList.contains("tree-expanded"),
  );
  resize.onclick = () => expandTree(resize.ariaPressed !== "true");
  toggle.onclick = () => {
    const open = toggle.textContent === "Expand all";
    document
      .querySelectorAll(".ast details")
      .forEach((node) => (node.open = open));
    if (open) toggle.textContent = "Collapse all";
    else toggle.textContent = "Expand all";
  };
}

// Query requests

async function explain() {
  const sql = editor.value;
  const view = tab;
  const response = await api("/api/explain", sql).catch((error) => ({
    error: error.message,
  }));
  if (tab !== view || sql !== editor.value) return;
  if (response.error && (view === "parser" || !response.tokens)) {
    elementById("out").innerHTML = failure(response.error);
    return;
  }
  if (view === "parser") return renderParser(response.ast);
  const colors = { number: "num", string: "str", symbol: "kw" };
  elementById("out").innerHTML =
    `<div class="msg"><b>${response.tokens.length} tokens</b></div>
    <div class="tokens">${response.tokens.map((token) => `<span class="tok t-${colors[token.kind] || "word"}">${esc(token.text)}<b>${esc(token.kind)}</b></span>`).join("")}</div>`;
}

async function run(command) {
  const sql = editor.value;
  if (busy || (!command && !sql.trim())) return;
  expand(false);
  busy = elementById("run").disabled = true;
  if (!command) results = [];
  if (tab === "executor") show(tab);
  else show("results");
  try {
    const response = await api("/api/query", command || sql);
    if (response.error) throw new Error(response.error);
    if (editor.value === sql) {
      if (command) results = [...response.results, ...results];
      else results = response.results;
    }
    elementById("pending").hidden = !response.pending;
    await loadSchema();
  } catch (error) {
    results.push({ sql: command || sql, error: error.message, columns: [] });
  } finally {
    busy = elementById("run").disabled = false;
    show(tab);
  }
}
elementById("run").onclick = () => run();
document
  .querySelectorAll("[data-sql]")
  .forEach((button) => (button.onclick = () => run(button.dataset.sql)));

function expand(on) {
  document.querySelector(".work").classList.toggle("expanded", on);
  const button = elementById("expand");
  setExpandButton(button, on, "editor");
  button.setAttribute("aria-label", button.title);
  button.setAttribute("aria-pressed", on);
}
elementById("expand").onclick = () => {
  expand(elementById("expand").ariaPressed !== "true");
  editor.focus();
};

const sides = document.querySelectorAll("[data-side]");
sides.forEach(
  (button) =>
    (button.onclick = () => {
      for (const side of sides) {
        side.setAttribute("aria-pressed", side === button);
        elementById(side.dataset.side).hidden = side !== button;
      }
    }),
);
const narrow = matchMedia("(max-width:800px)");

// Schema and examples

function sidebar(open) {
  elementById("sidebar").hidden = !open;
  elementById("toggle").setAttribute("aria-expanded", open);
}
sidebar(!narrow.matches);
narrow.onchange = () => sidebar(!narrow.matches);
elementById("toggle").onclick = () => sidebar(elementById("sidebar").hidden);
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || dialog.open) return;
  expand(false);
  expandTree(false);
  if (narrow.matches) sidebar(false);
});
function choose(sql, button) {
  if (busy) return;
  if (narrow.matches) sidebar(false);
  if (button.classList.contains("definition")) tab = "results";
  editor.value = sql;
  editor.scrollTop = 0;
  edited();
  button.classList.add("active");
  editor.focus();
  run();
}
const dialog = elementById("tableDialog");
elementById("closeDialog").onclick = () => dialog.close();
dialog.onclick = (event) => {
  if (event.target === dialog) dialog.close();
};

function showDefinition(table, button) {
  elementById("tableTitle").textContent = table.name;
  elementById("tableSql").innerHTML = highlight(table.sql);
  elementById("copySql").onclick = () =>
    copyText(elementById("copySql"), table.sql);
  elementById("viewRows").onclick = () => {
    dialog.close();
    choose(table.selectSql, button);
  };
  dialog.showModal();
  elementById("tableSql").scrollTop = 0;
}

async function loadSchema() {
  const { tables, pending } = await api("/api/schema");
  elementById("pending").hidden = !pending;
  elementById("tableCount").textContent = tables.length;
  const open = new Set(
    [...elementById("schema").querySelectorAll("[aria-expanded=true]")].map(
      (button) => button.dataset.name,
    ),
  );
  elementById("schema").innerHTML =
    tables
      .map((table, index) => {
        let visibility = "hidden";
        if (open.has(table.name)) visibility = "";
        return `
    <div class="schema-entry">
      <div class="flex items-center">
        <button class="disclosure" data-name="${esc(table.name)}" aria-label="Columns of ${esc(table.name)}"
          aria-controls="columns-${index}" aria-expanded="${open.has(table.name)}">${icon("chevron")}</button>
        <button class="definition" title="Show CREATE TABLE" aria-haspopup="dialog">
          ${icon("table")}<span>${esc(table.name)}</span><small>${table.rows} rows</small>
        </button>
      </div>
<div class="cols" id="columns-${index}" ${visibility}>
${table.columns.map(renderColumn).join("")}
        <button class="rows">View rows</button>
      </div>
</div>`;
      })
      .join("") || empty("No tables yet");
  elementById("schema")
    .querySelectorAll(".schema-entry")
    .forEach((entry, index) => {
      const arrow = entry.querySelector(".disclosure");
      const columns = entry.querySelector(".cols");
      const name = entry.querySelector(".definition");
      arrow.onclick = () => {
        columns.hidden = !columns.hidden;
        arrow.setAttribute("aria-expanded", !columns.hidden);
      };
      name.onclick = () => showDefinition(tables[index], name);
      entry.querySelector(".rows").onclick = () =>
        choose(tables[index].selectSql, name);
    });
}
let examples = [];
function renderExamples() {
  const searchText = elementById("search").value.toLowerCase().trim();
  const sections = new Map();
  examples.forEach((ex, index) => {
    if (!(ex.title + " " + ex.sql).toLowerCase().includes(searchText)) return;
    const match = ex.title.match(/^([QB](\d+)):?\s*(.*)/);
    let id = "Q1–2";
    let title = "Rebuild database";
    let group = "Setup";
    let badge = "";
    if (match) {
      id = match[1];
      title = match[3];
      const number = Number(match[2]);
      if (id.startsWith("B")) {
        group = "Oracle features";
        badge = "bonus";
      } else if (number < 21) group = "Filtering & sorting";
      else if (number < 30) group = "Functions";
      else group = "Joins & grouping";
    }
    if (!sections.has(group)) sections.set(group, []);
    sections.get(group)
      .push(`<button class="example" data-i="${index}" title="${esc(title)}">
<b class="${badge}">${id}</b><span>${esc(title)}</span></button>`);
  });
  const html = [...sections]
    .map(([group, items]) => {
      const open = searchText || group === "Filtering & sorting";
      let state = "";
      if (open) state = "open";
      return `<details ${state}><summary>${group}<small>${items.length}</small></summary>${items.join("")}</details>`;
    })
    .join("");
  elementById("examples").innerHTML = html || empty("No matching queries");
  elementById("examples")
    .querySelectorAll("button")
    .forEach(
      (button) =>
        (button.onclick = () => choose(examples[button.dataset.i].sql, button)),
    );
}
elementById("search").oninput = renderExamples;
api("/api/examples")
  .then((data) => {
    examples = data;
    renderExamples();
  })
  .catch(
    (error) => (elementById("examples").innerHTML = failure(error.message)),
  );
sync();
run();

function setExpandButton(button, expanded, target) {
  if (expanded) {
    button.title = "Restore " + target;
    button.innerHTML = icon("restore");
  } else {
    button.title = "Expand " + target;
    button.innerHTML = icon("expand");
  }
}
