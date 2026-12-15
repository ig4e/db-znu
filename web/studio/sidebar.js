import { elementById } from "./ui.js";

const narrow = matchMedia("(max-width:800px)");

function setSidebarOpen(open) {
  elementById("sidebar").hidden = !open;
  elementById("toggle").setAttribute("aria-expanded", open);
}

export function closeMobileSidebar() {
  if (narrow.matches) setSidebarOpen(false);
}

export function initSidebar() {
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
  setSidebarOpen(!narrow.matches);
  narrow.onchange = () => setSidebarOpen(!narrow.matches);
  elementById("toggle").onclick = () =>
    setSidebarOpen(elementById("sidebar").hidden);
}
