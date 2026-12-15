export const elementById = (id) => document.getElementById(id);

export const escapeHtml = (text) =>
  String(text).replace(
    /[&<>"]/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character],
  );
export const emptyMessage = (text) =>
  `<div class="empty">${escapeHtml(text)}</div>`;
export const errorMessage = (text) =>
  `<div class="msg err" role="alert">${escapeHtml(text)}</div>`;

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

export function icon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="${icons[name]}"/></svg>`;
}

export function insertIcons() {
  document
    .querySelectorAll("[data-icon]")
    .forEach((el) =>
      el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon)),
    );
}

export async function copyText(button, text) {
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

export function setExpandButton(button, expanded, target) {
  button.title = (expanded ? "Restore " : "Expand ") + target;
  button.innerHTML = icon(expanded ? "restore" : "expand");
  button.setAttribute("aria-label", button.title);
  button.setAttribute("aria-pressed", expanded);
}
