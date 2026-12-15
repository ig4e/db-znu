import { requestJson } from "./studio/api.js";
import {
  editor,
  initEditor,
  refreshEditor,
  setEditorExpanded,
} from "./studio/editor.js";
import { initExamples } from "./studio/examples.js";
import {
  renderParser,
  renderTokens,
  setTreeExpanded,
} from "./studio/parser-view.js";
import { renderResult, renderRunStatus } from "./studio/results.js";
import { loadSchema } from "./studio/schema.js";
import { closeMobileSidebar, initSidebar } from "./studio/sidebar.js";
import {
  elementById,
  emptyMessage,
  errorMessage,
  insertIcons,
} from "./studio/ui.js";

let tab = "results";
let results = [];
let busy = false;
let explainTimer;

function handleEdit() {
  refreshEditor();
  results = [];
  const active = document.querySelector(".active");
  if (active) active.classList.remove("active");
  showTab(tab);
}

function showTab(view) {
  if (view !== "parser") setTreeExpanded(false);
  tab = view;
  elementById("status").innerHTML = renderRunStatus(results, busy);
  document
    .querySelectorAll("[data-tab]")
    .forEach((button) =>
      button.setAttribute("aria-pressed", button.dataset.tab === tab),
    );
  const out = elementById("out");
  out.scrollTop = 0;
  clearTimeout(explainTimer);
  if (!editor.value.trim() && !results.length) {
    out.innerHTML = emptyMessage(
      "Write SQL or choose a query from the library.",
    );
    return;
  }
  if (tab === "lexer" || tab === "parser") {
    if (tab === "lexer") out.innerHTML = emptyMessage("Tokenizing…");
    else out.innerHTML = emptyMessage("Parsing…");
    explainTimer = setTimeout(explainQuery, 140);
  } else {
    let placeholder = "Run the query to see this view.";
    if (busy) placeholder = "Running…";
    out.innerHTML =
      results
        .map((result) => renderResult(result, tab, results.length > 1))
        .join("") || emptyMessage(placeholder);
  }
}

async function explainQuery() {
  const sql = editor.value;
  const view = tab;
  const response = await requestJson("/api/explain", sql).catch((error) => ({
    error: error.message,
  }));
  if (tab !== view || sql !== editor.value) return;
  if (response.error && (view === "parser" || !response.tokens)) {
    elementById("out").innerHTML = errorMessage(response.error);
    return;
  }
  if (view === "parser") return renderParser(response.ast);
  renderTokens(response.tokens);
}

async function runQuery(command) {
  const sql = editor.value;
  if (busy || (!command && !sql.trim())) return;
  setEditorExpanded(false);
  busy = elementById("run").disabled = true;
  if (!command) results = [];
  if (tab === "executor") showTab(tab);
  else showTab("results");
  try {
    const response = await requestJson("/api/query", command || sql);
    if (response.error) throw new Error(response.error);
    if (editor.value === sql) {
      if (command) results = [...response.results, ...results];
      else results = response.results;
    }
    elementById("pending").hidden = !response.pending;
    await loadSchema(chooseQuery);
  } catch (error) {
    results.push({ sql: command || sql, error: error.message, columns: [] });
  } finally {
    busy = elementById("run").disabled = false;
    showTab(tab);
  }
}

function chooseQuery(sql, button) {
  if (busy) return;
  closeMobileSidebar();
  if (button.classList.contains("definition")) tab = "results";
  editor.value = sql;
  editor.scrollTop = 0;
  handleEdit();
  button.classList.add("active");
  editor.focus();
  runQuery();
}

insertIcons();
initEditor(runQuery, handleEdit);
initSidebar();
initExamples(chooseQuery);
document
  .querySelectorAll("[data-tab]")
  .forEach((button) => (button.onclick = () => showTab(button.dataset.tab)));

elementById("run").onclick = () => runQuery();
document
  .querySelectorAll("[data-sql]")
  .forEach((button) => (button.onclick = () => runQuery(button.dataset.sql)));

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || elementById("tableDialog").open) return;
  setEditorExpanded(false);
  setTreeExpanded(false);
  closeMobileSidebar();
});
runQuery();
