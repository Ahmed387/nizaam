import { useEffect } from "react";
import { fitScale, gridPlan } from "@/lib/cardGridFill";

/** The grid that holds a KPI card (the card itself, or the box a permission switch wraps it in). */
function gridOf(card: HTMLElement): HTMLElement | null {
  let el = card.parentElement;
  for (let i = 0; i < 3 && el; i++, el = el.parentElement) {
    if (getComputedStyle(el).display === "grid") return el;
  }
  return null;
}

/** A KPI card: the ready-made cards (StatCard / MetricCardWithHint) and every hand-made card (`.card-elevated`). */
const CARD = "[data-stat-card], .card-elevated";
const isCard = (el: Element) => el.matches(CARD) || (el.firstElementChild?.matches(CARD) ?? false) || !!el.querySelector("[data-stat-card]");

export function cardGridPass() {
  const grids = new Set<HTMLElement>();
  document.querySelectorAll<HTMLElement>(CARD).forEach((c) => { const g = gridOf(c); if (g) grids.add(g); });
  grids.forEach((g) => {
    if (g.closest("[data-no-fill]")) return;
    // undo the last pass first, so the page's own columns (they change with the screen width) are read again
    if (g.dataset.cardFill) g.style.removeProperty("grid-template-columns");
    Array.from(g.children).forEach((ch) => { if (ch instanceof HTMLElement && ch.dataset.cardSpan) { ch.style.removeProperty("grid-column"); delete ch.dataset.cardSpan; } });
    const columns = getComputedStyle(g).gridTemplateColumns.split(" ").filter(Boolean).length;
    const shown = Array.from(g.children).filter((ch) => getComputedStyle(ch).display !== "none") as HTMLElement[];
    // only a row made of cards alone (a chart or a wide box beside them keeps the page's own layout)
    // a card the page made wider on purpose (col-span-2 …) keeps the page's own layout
    const ownSpan = shown.some((ch) => { const e = getComputedStyle(ch).gridColumnEnd; return /span\s+([2-9]|\d{2,})/.test(e) || getComputedStyle(ch).gridColumnStart === "1" && e === "-1"; });
    const plan = shown.length && !ownSpan && shown.every(isCard) ? gridPlan(shown.length, columns) : null;
    if (!plan) { delete g.dataset.cardFill; return; }
    g.style.setProperty("grid-template-columns", `repeat(${plan.columns}, minmax(0, 1fr))`);
    g.dataset.cardFill = "1";
    plan.spans?.forEach((n, i) => { shown[i].style.setProperty("grid-column", `span ${n} / span ${n}`); shown[i].dataset.cardSpan = "1"; });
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
    const run = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(cardGridPass); };
    const mo = new MutationObserver((m) => {
      if (m.some((r) => (r.target as HTMLElement).closest?.(CARD) || Array.from(r.addedNodes).concat(Array.from(r.removedNodes))
        .some((n) => n instanceof HTMLElement && (n.matches(CARD) || !!n.querySelector?.(CARD))))) run();
    });
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    window.addEventListener("resize", run);
    run();
    return () => { mo.disconnect(); window.removeEventListener("resize", run); cancelAnimationFrame(raf); };
  }, []);
  return null;
}
