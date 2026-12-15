import { highlightSql } from "./highlight.js";
import { emptyMessage, errorMessage, escapeHtml, icon } from "./ui.js";

export function renderRunStatus(results, busy) {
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
  return `${mark}<span>${escapeHtml(message)}</span><time>${elapsed.toFixed(2)} ms</time>`;
}

function renderCell(value) {
  if (value === null) return '<td class="null">NULL</td>';
  if (typeof value === "boolean")
    return `<td>${String(value).toUpperCase()}</td>`;
  if (typeof value === "number") return `<td class="n">${value}</td>`;
  return `<td>${escapeHtml(value)}</td>`;
}
function renderTable(result) {
  if (!result.columns.length) return "";
  return `<div class="overflow-auto"><table><thead><tr><th class="index">#</th>
    ${result.columns.map((column) => `<th>${escapeHtml(column)}</th>`).join("")}</tr></thead>
    <tbody>${result.rows.map((row, index) => `<tr><td class="index">${index + 1}</td>${row.map(renderCell).join("")}</tr>`).join("")}</tbody></table></div>`;
}
function renderTrace(result) {
  if (!result.trace) return emptyMessage("Parsing stopped before execution.");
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
  return `<div class="step"><span class="badge">${position}</span><b>${escapeHtml(stage)}</b><span>${escapeHtml(detail)}</span><strong>${summary}</strong></div>`;
}

export function renderResult(result, tab, multiple) {
  const parts = [];
  if (multiple) {
    parts.push(`<pre class="sql">${highlightSql(result.sql)}</pre>`);
    if (!result.error)
      parts.push(
        `<div class="msg">${escapeHtml(result.message)}<time>${result.timeMs.toFixed(2)} ms</time></div>`,
      );
  }
  if (tab === "executor") parts.push(renderTrace(result));
  else parts.push(renderTable(result));
  if (result.error) parts.push(errorMessage(result.error));
  return `<div class="card">${parts.join("")}</div>`;
}
