import { highlightSql } from "./highlight.js";
import { elementById, escapeHtml, setExpandButton } from "./ui.js";

export const editor = elementById("sql");
const highlightLayer = elementById("hl");

export function refreshEditor() {
  highlightLayer.innerHTML = highlightSql(editor.value);
  const lines = editor.value.split("\n");
  const mirror = document.createElement("div");
  mirror.innerHTML = lines
    .map((line) => `<div>${escapeHtml(line) || "<br>"}</div>`)
    .join("");
  highlightLayer.append(mirror);
  elementById("lines").innerHTML = [...mirror.children]
    .map(
      (line, index) =>
        `<div style="height:${line.offsetHeight}px">${index + 1}</div>`,
    )
    .join("");
  mirror.remove();
  syncEditorScroll();
}
function syncEditorScroll() {
  highlightLayer.scrollTop = elementById("lines").scrollTop = editor.scrollTop;
}

export function setEditorExpanded(on) {
  document.querySelector(".work").classList.toggle("expanded", on);
  const button = elementById("expand");
  setExpandButton(button, on, "editor");
}

export function initEditor(runQuery, handleEdit) {
  new ResizeObserver(refreshEditor).observe(editor);
  editor.addEventListener("scroll", syncEditorScroll);
  editor.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      runQuery();
    }
    if (event.key === "Tab" && !event.shiftKey) {
      event.preventDefault();
      editor.setRangeText(
        "  ",
        editor.selectionStart,
        editor.selectionEnd,
        "end",
      );
      handleEdit();
    }
  });
  editor.oninput = handleEdit;
  elementById("clear").onclick = () => {
    editor.value = "";
    handleEdit();
    editor.focus();
  };
  elementById("expand").onclick = () => {
    setEditorExpanded(elementById("expand").ariaPressed !== "true");
    editor.focus();
  };
  refreshEditor();
}
