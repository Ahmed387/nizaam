/**
 * «معاينة الطباعة» of any table (owner 2026-12-03, batch 5): the page as it will come out of the printer BEFORE printing —
 * only the columns and rows the person sees (hidden columns, filtered / folded / hidden rows, the ✓ boxes and the
 * «إجراءات» buttons are left out), A4 portrait or landscape, a smaller or normal font, the number of pages, then «اطبع».
 * The table is copied from the page (nothing of it changes) into a frame that carries the app's own styles.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { headLabel } from "@/components/table/holder";

const MM = 96 / 25.4;   // CSS px per mm
const PAGE = { portrait: { w: 210, h: 297 }, landscape: { w: 297, h: 210 } } as const;
const MARGIN = 10;      // mm on every side
export type Orientation = keyof typeof PAGE;

export const pageBox = (o: Orientation) => ({ width: Math.round((PAGE[o].w - 2 * MARGIN) * MM), height: Math.round((PAGE[o].h - 2 * MARGIN) * MM) });
export const pagesFor = (contentHeight: number, o: Orientation) => Math.max(1, Math.ceil((contentHeight - 1) / pageBox(o).height));

const gone = (el: Element) => {
  const h = el as HTMLElement;
  if (h.hidden) return true;
  try { return getComputedStyle(h).display === "none"; } catch { return false; }
};
const UI = "[data-xf-ui],[data-no-print],[data-cr-holder],[data-ra-holder],[data-col-pill],[data-fold-toggle],[data-cr-more],[data-xf-ignore],input,select,textarea,[role=checkbox],svg";

/**
 * a printable copy of `table`: the columns the person sees minus ✓ / «إجراءات», the rows the person sees, no handles,
 * menus or buttons of ours. Exported for tests.
 */
export function printableTable(table: HTMLTableElement): HTMLTableElement {
  const heads = Array.from(table.querySelectorAll<HTMLTableCellElement>(":scope > thead > tr:last-child > th"));
  const drop = new Set<number>();
  const firstRow = Array.from(table.querySelectorAll<HTMLTableRowElement>(":scope > tbody > tr")).find((tr) => tr.cells.length === heads.length);
  heads.forEach((th, i) => {
    const label = headLabel(th);
    const cell = firstRow?.cells[i];
    const boxIn = (el: Element | null | undefined) => !!el?.querySelector('input[type="checkbox"],[role=checkbox]');
    // the ✓ column: a tick box in its title or its cells, and no words of its own
    const isCheck = (boxIn(th) || boxIn(cell)) && label.replace(/[✓☑#]/g, "").trim() === "" && (cell?.textContent ?? "").trim() === "";
    if (gone(th) || th.dataset.actions !== undefined || /إجراء/.test(label) || isCheck) drop.add(i);
  });
  const clone = table.cloneNode(true) as HTMLTableElement;
  // rows: the same walk over the original and the copy (the copy's styles are not computed — it is not in the page)
  const origRows = Array.from(table.rows);
  const copyRows = Array.from(clone.rows);
  origRows.forEach((tr, r) => {
    const copy = copyRows[r];
    if (!copy) return;
    if (gone(tr)) { copy.remove(); return; }
    const cells = Array.from(tr.cells);
    const full = cells.reduce((s, c) => s + (c.colSpan || 1), 0) === heads.length && cells.length === heads.length;
    if (full) {
      Array.from(copy.cells).forEach((c, i) => { if (drop.has(i)) c.remove(); });
    } else if (cells.length === 1) {
      const c = copy.cells[0];
      if (c) c.colSpan = Math.max(1, (cells[0].colSpan || 1) - drop.size);
    }
  });
  // a body / foot left empty goes too
  clone.querySelectorAll(":scope > tbody, :scope > tfoot").forEach((s) => { if (!(s as HTMLTableSectionElement).rows.length) s.remove(); });
  clone.querySelectorAll(UI).forEach((n) => n.remove());
  // our own look / width rules are keyed on data-cr: the copy prints with its own widths
  clone.removeAttribute("data-cr"); clone.removeAttribute("style");
  clone.querySelectorAll("[style]").forEach((n) => (n as HTMLElement).style.removeProperty("width"));
  clone.querySelectorAll("[hidden]").forEach((n) => n.removeAttribute("hidden"));
  return clone;
}

const countRows = (t: HTMLTableElement) => Array.from(t.querySelectorAll(":scope > tbody > tr")).filter((tr) => (tr as HTMLElement).dataset.xfKeep === undefined && (tr as HTMLElement).dataset.xfDetail === undefined).length;

function pageTitle(): string {
  const h = document.querySelector("main h1, h1");
  return (h?.textContent ?? document.title ?? "").replace(/\s+/g, " ").trim();
}

export function PrintPreview({ table, onClose }: { table: HTMLTableElement; onClose: () => void }) {
  const [orient, setOrient] = useState<Orientation>(() => {
    const cols = table.querySelectorAll(":scope > thead > tr:last-child > th").length;
    return cols > 7 ? "landscape" : "portrait";
  });
  const [small, setSmall] = useState(true);
  const [title, setTitle] = useState(pageTitle);
  const [pages, setPages] = useState(1);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const copy = useMemo(() => printableTable(table), [table]);
  const rows = countRows(copy);
  const cols = copy.querySelectorAll(":scope > thead > tr:last-child > th").length;
  const box = pageBox(orient);
  const html = useMemo(() => {
    const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]')).map((n) => n.outerHTML).join("\n");
    const day = new Date().toLocaleDateString("en-GB", { timeZone: "Africa/Cairo" });
    const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><base href="${location.origin}/">${styles}
<style>
@page { size: A4 ${orient}; margin: ${MARGIN}mm; }
html, body { background: #fff !important; margin: 0; padding: 0; direction: rtl; color: #111; }
body { font-size: ${small ? 10.5 : 13}px; width: ${box.width}px; position: relative; }
h1.pv { font-size: 1.35em; font-weight: 800; margin: 0 0 4px; }
.pv-meta { font-size: 0.85em; color: #555; margin: 0 0 8px; }
table { width: 100% !important; min-width: 0 !important; max-width: none !important; table-layout: auto !important; border-collapse: collapse !important; font-size: inherit !important; }
th, td { border: 1px solid #c8c8c8 !important; padding: 3px 5px !important; white-space: normal !important; max-width: none !important; min-width: 0 !important; width: auto !important;
  overflow: visible !important; text-overflow: clip !important; position: static !important; font-size: inherit !important; line-height: 1.45 !important; background-clip: padding-box; }
th { background: #f1f3f5 !important; font-weight: 800; }
thead { display: table-header-group; } tfoot { display: table-footer-group; }
tr { break-inside: avoid; page-break-inside: avoid; }
tbody[data-dt-ghead] td { background: #f6f6f6 !important; font-weight: 700; }
tbody[data-dt-closed] > tr { display: table-row !important; }
tbody[data-dt-ghead] [aria-hidden] { display: none; }
.pv-break { position: absolute; left: -6px; right: -6px; height: 0; border-top: 2px dashed #e5484d; }
.pv-break span { position: absolute; top: -9px; left: 0; background: #e5484d; color: #fff; font-size: 9px; padding: 0 4px; border-radius: 3px; }
@media print { .pv-break { display: none; } body { width: auto; } }
</style></head><body>${title ? `<h1 class="pv">${esc(title)}</h1>` : ""}<div class="pv-meta">${esc(day)} — ${rows.toLocaleString("en-US")} صف</div>${copy.outerHTML}</body></html>`;
  }, [copy, orient, small, title, rows, box.width]);

  // after the frame drew the page: count the pages and mark where each one ends
  const measure = () => {
    const doc = frame.current?.contentDocument;
    if (!doc?.body) return;
    doc.querySelectorAll(".pv-break").forEach((n) => n.remove());
    const h = doc.body.scrollHeight;
    const n = pagesFor(h, orient);
    setPages(n);
    for (let p = 1; p < n; p += 1) {
      const line = doc.createElement("div");
      line.className = "pv-break";
      line.style.top = `${p * box.height}px`;
      line.innerHTML = `<span>نهاية صفحة ${p}</span>`;
      doc.body.appendChild(line);
    }
    if (frame.current) frame.current.style.height = `${Math.max(h + 24, 200)}px`;
  };
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);

  const chip = (on: boolean, label: string, id: string, run: () => void) => (
    <button type="button" data-testid={id} aria-pressed={on} onClick={run}
      className={`rounded-md border px-2.5 py-1 text-xs ${on ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}>{label}</button>
  );
  return createPortal(
    <div className="fixed inset-0 z-[200] flex flex-col bg-black/50 print:hidden" dir="rtl" role="dialog" aria-modal="true" aria-label="معاينة الطباعة" data-testid="print-preview" data-xf-ignore="">
      <div className="flex flex-wrap items-center gap-2 border-b bg-background px-4 py-2.5 text-sm">
        <strong className="me-2">معاينة الطباعة</strong>
        {chip(orient === "portrait", "طولي", "pv-portrait", () => setOrient("portrait"))}
        {chip(orient === "landscape", "عرضي", "pv-landscape", () => setOrient("landscape"))}
        <span className="mx-1 h-5 w-px bg-border" />
        {chip(small, "خط صغير", "pv-small", () => setSmall(true))}
        {chip(!small, "خط عادي", "pv-normal", () => setSmall(false))}
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="عنوان الورقة" aria-label="عنوان الورقة"
          className="h-8 min-w-[10rem] flex-1 rounded-md border bg-background px-2 text-xs" />
        <span className="text-xs text-muted-foreground tabular-nums" data-testid="pv-info">
          {pages.toLocaleString("en-US")} {pages === 1 ? "صفحة" : "صفحات"} — {cols} عمود — {rows.toLocaleString("en-US")} صف
        </span>
        <button type="button" data-testid="pv-print" onClick={() => frame.current?.contentWindow?.print()}
          className="rounded-md bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground hover:opacity-90">اطبع</button>
        <button type="button" data-testid="pv-close" onClick={onClose} className="rounded-md border px-3 py-1.5 text-xs hover:bg-muted">إغلاق</button>
      </div>
      <div className="flex-1 overflow-auto p-6" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="mx-auto bg-white shadow-xl" style={{ width: box.width + 2 * MARGIN * MM, padding: MARGIN * MM }}>
          <iframe ref={frame} title="معاينة الطباعة" srcDoc={html} onLoad={measure} style={{ width: box.width, height: 400, border: 0, display: "block" }} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
