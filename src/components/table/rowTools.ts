/**
 * Row tools of the «الصفوف» tab that need to look at the rows themselves (owner 2026-12-02): the date line, the status colours,
 * hiding the cancelled, «المحدد فقط», Shift-range ticking, arrow keys and the double-click that opens a row's whole text.
 * They only ever set `data-cr-*` attributes on rows — React keeps the cells — and clean them up when the tool is off.
 */
import { useEffect } from "react";
import type { TableView } from "@/lib/tableView";

const ATTRS = ["data-cr-split", "data-cr-state", "data-cr-sel", "data-cr-open"];
const bodyRows = (table: HTMLElement) => Array.from(table.querySelectorAll<HTMLTableRowElement>(":scope > tbody > tr:not([data-xf-detail]):not([data-xf-keep])"));
const shown = (r: HTMLElement) => getComputedStyle(r).display !== "none";
const setAttr = (el: HTMLElement, name: string, on: string | null) => {
  if (on === null) { if (el.hasAttribute(name)) el.removeAttribute(name); } else if (el.getAttribute(name) !== on) el.setAttribute(name, on);
};
export const CHECKBOX = 'input[type="checkbox"], [role="checkbox"]';
export const isTicked = (cb: Element) => (cb as HTMLInputElement).checked === true || cb.getAttribute("aria-checked") === "true" || cb.getAttribute("data-state") === "checked";
const rowTick = (r: Element) => { const cb = r.querySelector(CHECKBOX); return !!cb && isTicked(cb); };
/** the state a row is in, read from the text of its «الحالة» cell */
export const stateOf = (text: string): "cancelled" | "late" | null => (/ملغ|ألغ|الغ/.test(text) ? "cancelled" : /متأخر/.test(text) ? "late" : null);

/** marks rows for the date line / status colours / hiding / «المحدد فقط» and keeps the marks fresh while the rows change */
export function useRowMarks(table: HTMLTableElement | null, v: TableView, cols: { status?: number; date?: number; bars?: number }) {
  const need = v.split || v.state || v.cancelled !== "all" || v.selOnly || (v.bars && !!cols.bars);
  useEffect(() => {
    if (!table || !need) return;
    let raf = 0;
    const mark = () => {
      let prevDate = "";
      if (v.bars && cols.bars) {
        const cells = bodyRows(table).filter(shown).map((r) => r.children[cols.bars! - 1] as HTMLElement | undefined);
        const vals = cells.map((c) => Math.abs(parseFloat((c?.textContent ?? "").replace(/[^\d.\-]/g, "")) || 0));
        const max = Math.max(0, ...vals);
        cells.forEach((c, i) => {
          if (!c) return;
          if (!max || !vals[i]) { c.removeAttribute("data-cr-bar"); c.style.removeProperty("--crbar"); return; }
          c.setAttribute("data-cr-bar", ""); c.style.setProperty("--crbar", `${Math.round((vals[i] / max) * 100)}%`);
        });
      }
      for (const r of bodyRows(table)) {
        const st = cols.status ? stateOf(r.children[cols.status - 1]?.textContent ?? "") : null;
        setAttr(r, "data-cr-state", v.state || v.cancelled !== "all" ? st : null);
        setAttr(r, "data-cr-sel", v.selOnly && rowTick(r) ? "" : null);
        if (v.split && cols.date) {
          if (!shown(r)) { setAttr(r, "data-cr-split", null); continue; }
          const d = (r.children[cols.date - 1]?.textContent ?? "").trim();
          setAttr(r, "data-cr-split", prevDate && d && d !== prevDate ? "" : null);
          if (d) prevDate = d;
        } else setAttr(r, "data-cr-split", null);
      }
    };
    const later = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(mark); };
    mark();
    const mo = new MutationObserver(later);
    mo.observe(table, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["data-state", "aria-checked", "checked"] });
    table.addEventListener("change", later);
    return () => {
      cancelAnimationFrame(raf); mo.disconnect(); table.removeEventListener("change", later);
      table.querySelectorAll("tr").forEach((r) => ["data-cr-split", "data-cr-state", "data-cr-sel"].forEach((a) => r.removeAttribute(a)));
      table.querySelectorAll("[data-cr-bar]").forEach((c) => { c.removeAttribute("data-cr-bar"); (c as HTMLElement).style.removeProperty("--crbar"); });
    };
  }, [table, need, v.split, v.state, v.cancelled, v.selOnly, v.bars, cols.status, cols.date, cols.bars]);
}

/** Shift-range ticking, arrow keys + Space, and the double-click that shows a row's whole text */
export function useRowGestures(table: HTMLTableElement | null, v: TableView) {
  useEffect(() => {
    if (!table || !v.shiftRange) return;
    let last: Element | null = null, busy = false;
    const onClick = (e: MouseEvent) => {
      if (busy) return;
      const cb = (e.target as HTMLElement).closest?.(CHECKBOX);
      if (!cb || !table.querySelector(":scope > tbody")?.contains(cb)) return;
      const from = last;
      last = cb;
      if (!e.shiftKey || !from || from === cb || !from.isConnected) return;
      setTimeout(() => {
        const rows = bodyRows(table).filter(shown);
        const a = rows.findIndex((r) => r.contains(from)), b = rows.findIndex((r) => r.contains(cb));
        if (a < 0 || b < 0) return;
        const want = isTicked(cb);
        busy = true;
        try {
          for (const r of rows.slice(Math.min(a, b), Math.max(a, b) + 1)) {
            const x = r.querySelector<HTMLElement>(CHECKBOX);
            if (x && x !== cb && isTicked(x) !== want) x.click();
          }
        } finally { busy = false; }
      }, 0);
    };
    table.addEventListener("click", onClick);
    return () => table.removeEventListener("click", onClick);
  }, [table, v.shiftRange]);

  useEffect(() => {
    if (!table || !v.keys) return;
    const set = () => bodyRows(table).forEach((r) => { if (!r.hasAttribute("tabindex")) r.setAttribute("tabindex", "-1"); });
    set();
    const mo = new MutationObserver(set);
    mo.observe(table, { childList: true, subtree: true });
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, button, a, [role=checkbox], [contenteditable=true]")) return;
      const row = el.closest("tbody > tr") as HTMLTableRowElement | null;
      if (!row || !table.contains(row)) return;
      const rows = bodyRows(table).filter(shown);
      const i = rows.indexOf(row);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus(); }
      else if (e.key === " ") { const cb = row.querySelector<HTMLElement>(CHECKBOX); if (cb) { e.preventDefault(); cb.click(); } }
    };
    table.addEventListener("keydown", onKey);
    return () => { mo.disconnect(); table.removeEventListener("keydown", onKey); table.querySelectorAll("tbody > tr[tabindex='-1']").forEach((r) => r.removeAttribute("tabindex")); };
  }, [table, v.keys]);

  useEffect(() => {
    if (!table || !v.dbl) return;
    const onDbl = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("button, a, input, select, textarea, [role=checkbox], [data-cr-grip]")) return;
      const row = el.closest("tbody > tr") as HTMLElement | null;
      if (!row || !table.contains(row) || row.hasAttribute("data-xf-detail")) return;
      setAttr(row, "data-cr-open", row.hasAttribute("data-cr-open") ? null : "");
    };
    table.addEventListener("dblclick", onDbl);
    return () => { table.removeEventListener("dblclick", onDbl); table.querySelectorAll("[data-cr-open]").forEach((r) => r.removeAttribute("data-cr-open")); };
  }, [table, v.dbl]);
}
