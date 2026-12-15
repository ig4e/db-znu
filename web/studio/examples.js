import { requestJson } from "./api.js";
import { elementById, emptyMessage, errorMessage, escapeHtml } from "./ui.js";

export async function initExamples(chooseQuery) {
  try {
    const examples = await requestJson("/api/examples");
    const updateList = () => renderExamples(examples, chooseQuery);
    elementById("search").oninput = updateList;
    updateList();
  } catch (error) {
    elementById("examples").innerHTML = errorMessage(error.message);
  }
}

function renderExamples(examples, chooseQuery) {
  const searchText = elementById("search").value.toLowerCase().trim();
  const sections = new Map();
  examples.forEach((example, index) => {
    if (!(example.title + " " + example.sql).toLowerCase().includes(searchText))
      return;
    const match = example.title.match(/^([QB](\d+)):?\s*(.*)/);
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
      .push(`<button class="example" data-index="${index}" title="${escapeHtml(title)}">
<b class="${badge}">${id}</b><span>${escapeHtml(title)}</span></button>`);
  });
  const html = [...sections]
    .map(([group, items]) => {
      const open = searchText || group === "Filtering & sorting";
      let state = "";
      if (open) state = "open";
      return `<details ${state}><summary>${group}<small>${items.length}</small></summary>${items.join("")}</details>`;
    })
    .join("");
  elementById("examples").innerHTML =
    html || emptyMessage("No matching queries");
  elementById("examples")
    .querySelectorAll("button")
    .forEach(
      (button) =>
        (button.onclick = () =>
          chooseQuery(examples[button.dataset.index].sql, button)),
    );
}
