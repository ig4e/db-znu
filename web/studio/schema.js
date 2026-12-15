import { requestJson } from "./api.js";
import { highlightSql } from "./highlight.js";
import { copyText, elementById, emptyMessage, escapeHtml, icon } from "./ui.js";

const dialog = elementById("tableDialog");
elementById("closeDialog").onclick = () => dialog.close();
dialog.onclick = (event) => {
  if (event.target === dialog) dialog.close();
};

function renderColumn(column) {
  const badges = [];
  if (column.pk) badges.push('<span class="badge pk">PK</span>');
  if (column.fk)
    badges.push(
      '<span class="badge">FK → ' + escapeHtml(column.fk) + "</span>",
    );
  return (
    '<div class="col">' +
    escapeHtml(column.name) +
    badges.join("") +
    '<span class="type">' +
    escapeHtml(column.type) +
    "</span></div>"
  );
}

function showDefinition(table, button, chooseQuery) {
  elementById("tableTitle").textContent = table.name;
  elementById("tableSql").innerHTML = highlightSql(table.sql);
  elementById("copySql").onclick = () =>
    copyText(elementById("copySql"), table.sql);
  elementById("viewRows").onclick = () => {
    dialog.close();
    chooseQuery(table.selectSql, button);
  };
  dialog.showModal();
  elementById("tableSql").scrollTop = 0;
}

export async function loadSchema(chooseQuery) {
  const { tables, pending } = await requestJson("/api/schema");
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
        <button class="disclosure" data-name="${escapeHtml(table.name)}" aria-label="Columns of ${escapeHtml(table.name)}"
          aria-controls="columns-${index}" aria-expanded="${open.has(table.name)}">${icon("chevron")}</button>
        <button class="definition" title="Show CREATE TABLE" aria-haspopup="dialog">
          ${icon("table")}<span>${escapeHtml(table.name)}</span><small>${table.rows} rows</small>
        </button>
      </div>
<div class="cols" id="columns-${index}" ${visibility}>
${table.columns.map(renderColumn).join("")}
        <button class="rows">View rows</button>
      </div>
</div>`;
      })
      .join("") || emptyMessage("No tables yet");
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
      name.onclick = () => showDefinition(tables[index], name, chooseQuery);
      entry.querySelector(".rows").onclick = () =>
        chooseQuery(tables[index].selectSql, name);
    });
}
