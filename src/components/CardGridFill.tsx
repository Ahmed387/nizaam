import { useEffect } from "react";
import { fillColumns, fitScale } from "@/lib/cardGridFill";

/** The grid that holds a KPI card (the card itself, or the box a permission switch wraps it in). */
function gridOf(card: HTMLElement): HTMLElement | null {
  let el = card.parentElement;
  for (let i = 0; i < 3 && el; i++, el = el.parentElement) {
    if (getComputedStyle(el).display === "grid") return el;
  }
  return null;
}

function pass() {
  const grids = new Set<HTMLElement>();
  document.querySelectorAll<HTMLElement>("[data-stat-card]").forEach((c) => { const g = gridOf(c); if (g) grids.add(g); });
  grids.forEach((g) => {
    if (g.closest("[data-no-fill]")) return;
    if (g.dataset.cardFill) g.style.removeProperty("grid-template-columns");
    const columns = getComputedStyle(g).gridTemplateColumns.split(" ").filter(Boolean).length;
    const shown = Array.from(g.children).filter((ch) => getComputedStyle(ch).display !== "none");
    // only a row made of cards alone (a chart or a wide box beside them keeps the page's own layout)
    const onlyCards = shown.every((ch) => ch.matches("[data-stat-card]") || !!ch.querySelector("[data-stat-card]"));
    const n = onlyCards ? fillColumns(shown.length, columns) : null;
    if (n) { g.style.setProperty("grid-template-columns", `repeat(${n}, minmax(0, 1fr))`); g.dataset.cardFill = "1"; }
    else delete g.dataset.cardFill;
  });
  document.querySelectorAll<HTMLElement>("[data-stat-card] [data-fit]").forEach((box) => {
    const child = box.firstElementChild as HTMLElement | null;
    if (!child) return;
    child.style.transform = "";
    const s = fitScale(child.scrollWidth, box.clientWidth);
    if (s < 1) { child.style.transform = `scale(${s})`; child.style.transformOrigin = "center"; }
  });
}

/** Mounted once (App): keeps every KPI row filled and every value inside its card. */
export function CardGridFill() {
  useEffect(() => {
    let raf = 0;
    const run = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(pass); };
    const mo = new MutationObserver((m) => {
      if (m.some((r) => (r.target as HTMLElement).closest?.("[data-stat-card]") || Array.from(r.addedNodes).concat(Array.from(r.removedNodes))
        .some((n) => n instanceof HTMLElement && (n.matches("[data-stat-card]") || !!n.querySelector?.("[data-stat-card]"))))) run();
    });
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    window.addEventListener("resize", run);
    run();
    return () => { mo.disconnect(); window.removeEventListener("resize", run); cancelAnimationFrame(raf); };
  }, []);
  return null;
}
