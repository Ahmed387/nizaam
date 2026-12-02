import { exportToExcel, printReport } from "@/lib/export";

/**
 * «تصدير» of every filter (owner 2026-12-02): when a screen does not hand its own exporter to the filter, the filter exports
 * the table it filters AS SHOWN (the rows on the screen, the visible columns). A screen that holds the whole filtered list
 * (vouchers, invoices, the till…) passes its own exporter, which covers every page.
 */
export interface TableSheet { headers: string[]; rows: string[][] }

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** is the element hidden (a hidden column, a collapsed row)? */
function hidden(el: Element): boolean {
  if (typeof window === "undefined" || !window.getComputedStyle) return false;
  return window.getComputedStyle(el).display === "none";
}

/** the headers and rows of a table as plain text; columns with no header (tick boxes, row menus) and rows that are one wide cell (a detail row) are left out */
export function readTable(table: HTMLTableElement): TableSheet {
  const headCells = Array.from(table.querySelectorAll<HTMLTableCellElement>("thead tr:last-child th"));
  const keep = headCells.map((th) => !hidden(th) && clean(th.getAttribute("data-export-label") ?? th.textContent) !== "");
  const headers = headCells.filter((_, i) => keep[i]).map((th) => clean(th.getAttribute("data-export-label") ?? th.textContent));
  const rows: string[][] = [];
  table.querySelectorAll<HTMLTableRowElement>("tbody tr").forEach((tr) => {
    if (hidden(tr) || tr.hasAttribute("data-no-export")) return;
    const cells = Array.from(tr.children).filter((c): c is HTMLTableCellElement => c instanceof HTMLTableCellElement);
    if (cells.length < headCells.length) return;
    rows.push(cells.filter((_, i) => keep[i]).map((c) => clean(c.textContent)));
  });
  return { headers, rows };
}

/** the table a filter belongs to: the first one after it on the page (a column-resize table first) */
export function tableAfter(el: Element): HTMLTableElement | null {
  const all = Array.from(document.querySelectorAll<HTMLTableElement>("table"))
    .filter((t) => !el.contains(t) && (el.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING));
  return all.find((t) => t.hasAttribute("data-cr")) ?? all[0] ?? null;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function sheetRows(sheet: TableSheet): Record<string, string>[] {
  return sheet.rows.map((r) => Object.fromEntries(sheet.headers.map((h, i) => [h || `عمود ${i + 1}`, r[i] ?? ""])));
}

export function sheetHtml(sheet: TableSheet): string {
  const head = sheet.headers.map((h) => `<th>${esc(h)}</th>`).join("");
  const body = sheet.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("");
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

/** false when there is no table on the page to export */
export function exportShownExcel(from: Element, title: string): boolean {
  const t = tableAfter(from); if (!t) return false;
  const sheet = readTable(t); if (!sheet.rows.length) return false;
  exportToExcel(title, [{ name: title, rows: sheetRows(sheet) }]);
  return true;
}
export function exportShownPdf(from: Element, title: string): boolean {
  const t = tableAfter(from); if (!t) return false;
  const sheet = readTable(t); if (!sheet.rows.length) return false;
  printReport(title, `<h1>${esc(title)}</h1><div class="meta">${sheet.rows.length} صف — الصفوف الظاهرة في الجدول</div>${sheetHtml(sheet)}`, { landscape: sheet.headers.length > 6 });
  return true;
}
