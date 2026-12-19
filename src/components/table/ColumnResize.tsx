import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { ChevronDown, ChevronUp, MoreHorizontal, Printer, Trash2 } from "lucide-react";
import { avgLen, colKind, fixedWidth, isEssential, KIND_MIN, matchCol, pickFlex, pinOffsets, scaleWidths, shortView, TABLE_MODES, tableMinWidth, type ColKind } from "@/lib/tableLayout";
import { DEFAULT_VIEW, DENSITIES, LINES, isDefaultView, parseView, viewCss, type TableView } from "@/lib/tableView";
import { useRowGestures, useRowMarks } from "@/components/table/rowTools";
import { selectionToolsFor, subscribeSelectionTools } from "@/components/table/selectionTools";
import { RowActionsLayer } from "@/components/table/RowActions";
import { setColumnTools } from "@/components/table/columnTools";
import { headLabel, holderOf } from "@/components/table/holder";
import { announceLayout, subscribeTableFeatures, tableFeaturesOf } from "@/components/table/tableFeatures";
import { applyLayout, currentLayout, deleteLayout, layoutsKey, loadLayouts, MAX_LAYOUTS, saveLayout, type TableLayout } from "@/lib/tableLayouts";
import { PrintPreview } from "@/components/table/PrintPreview";
export { holderOf };

/**
 * Resizable table columns (owner 2026-11-11 «Column Resizing»), mounted once by DataTable and PermTable so every table
 * of the system gets it with no setup. A thin handle sits on the END edge of each header cell of the last header row:
 *   - drag it → that column gets wider / narrower (the page is RTL: dragging LEFT widens);
 *   - double-click it → the column goes back to its natural width.
 * Until a column is resized the table is untouched. From the first resize the widths of ALL columns are frozen at what
 * they measure, the table switches to `table-layout: fixed` with width = Σ columns (its scroll box scrolls sideways),
 * so only the dragged column changes. Double-click on the handle OR anywhere on a resized column's title = natural width again.
 * «الأعمدة» (owner 2026-11-12): a small button above the table lists its columns with ✓ — untick to hide a column for
 * yourself, tick to show it again (localStorage `colh:v1:path:tableId`, by title; print and Excel are not affected). Widths are remembered per person's browser, per page path and table id
 * (localStorage `colw:v1:<path>:<id of the table>`), keyed by the column's title; a column whose title is not saved keeps its
 * natural width. Applied with a <style> of nth-child rules (like PermTable's hidden columns), never by editing cells,
 * so React re-renders do not lose it. Nothing is sent to the server.
 * Look and feel = the ETA portal's table (owner video 2026-11-27 «اعمل زيها بالظبط»): nothing shows at rest; near the border
 * between two titles a THIN line appears with the ↔ cursor, grabbable from both sides of the border (the end of one title and
 * the start of the next); it stays lit while dragging and the column follows the pointer live; the other columns keep their
 * widths and just move; once a table was resized its cells stay on ONE line and cut with «…» (the full text on hover).
 * PDF decisions (owner 2026-11-28 «نفذ كل اللى فى PDF»): ONE flexible column (the text column with the longest content)
 * fills what the frame leaves, so a resized table never shows an empty space; each column's minimum follows its kind
 * (`KIND_MIN`); widths saved on a wider frame shrink in proportion on a narrower one (option ج, saved with `__box`); the
 * row-height handle is gone (rows have one fixed height); «الأعمدة» has search, «أساسي / تفاصيل» groups with switches and
 * «مختصر / الكل»; every title has a ⋯ menu (تثبيت العمود / ملاءمة المحتوى / إخفاء العمود / إعادة ضبط المقاس; pins in
 * `colp:v1:…`); the «إجراءات» column becomes one ⋮ menu per row (`RowActionsLayer`, every table; opt out with `data-no-row-menu` — DataTable `rowMenu={false}`).
 */
type Head = { el: HTMLTableCellElement; idx: number; label: string };

const labelOf = headLabel;

function readHeads(t: HTMLTableElement): Head[] {
  const rows = t.querySelectorAll(":scope > thead > tr");
  const row = rows[rows.length - 1];
  const out: Head[] = [];
  if (!row) return out;
  let idx = 0;
  Array.from(row.children).forEach((cell) => {
    const th = cell as HTMLTableCellElement;
    idx += 1;
    const span = th.colSpan || 1;
    if (span === 1) out.push({ el: th, idx, label: labelOf(th) || `#${idx}` });
    idx += span - 1;
  });
  return out;
}

/** the kind of each column, from its title and the first rows' text (check box, actions, number, date, text) */
function readKinds(t: HTMLTableElement, heads: Head[]): Record<string, { kind: ColKind; avg: number }> {
  const rows = Array.from(t.querySelectorAll(":scope > tbody > tr")).slice(0, 30) as HTMLTableRowElement[];
  const out: Record<string, { kind: ColKind; avg: number }> = {};
  heads.forEach((h) => {
    const cells = rows.map((r) => r.children[h.idx - 1] as HTMLElement | undefined).filter((c): c is HTMLElement => !!c && (c as HTMLTableCellElement).colSpan === 1);
    const texts = cells.map((c) => (c.innerText ?? c.textContent ?? ""));
    const hasCheckbox = !!h.el.querySelector("input[type=checkbox],[role=checkbox]") || (cells.length > 0 && cells.every((c) => !!c.querySelector("input[type=checkbox],[role=checkbox]") && !(c.innerText ?? "").trim()));
    const kind = h.el.hasAttribute("data-actions") ? "actions" : colKind(h.label, texts, { hasCheckbox });
    out[h.label] = { kind, avg: avgLen(texts) };
  });
  return out;
}

const load = (key: string): Record<string, number> => {
  try { const v = JSON.parse(localStorage.getItem(key) || "{}") || {}; delete v.__row; return v; } catch { return {}; }
};
const save = (key: string, v: Record<string, number>) => {
  try { if (Object.keys(v).some((k) => k !== BOX)) localStorage.setItem(key, JSON.stringify(v)); else localStorage.removeItem(key); } catch { /* private mode */ }
};
const loadList = (key: string): string[] => { try { return JSON.parse(localStorage.getItem(key) || "[]") || []; } catch { return []; } };
const saveList = (key: string, v: string[]) => { try { if (v.length) localStorage.setItem(key, JSON.stringify(v)); else localStorage.removeItem(key); } catch { /* private mode */ } };
/** the width of the table's box when the widths were saved (option ج: a smaller screen scales them down) */
const BOX = "__box";

export function ColumnResizeLayer({ table, storageId }: { table: HTMLTableElement | null; storageId?: string }) {
  const pathname = typeof window === "undefined" ? "" : window.location.pathname;
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [heads, setHeads] = useState<Head[]>([]);
  const [tick, setTick] = useState(0);
  const sig = heads.map((h) => h.label).join("|");
  const key = `colw:v1:${pathname}:${storageId ?? "t"}`;
  const [widths, setWidths] = useState<Record<string, number>>({});
  const drag = useRef<{ label: string; startX: number; startW: number; rtl: boolean; min: number } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  // personal hide / show and pinning of columns
  const hideKey = `colh:v1:${pathname}:${storageId ?? "t"}`;
  const pinKey = `colp:v1:${pathname}:${storageId ?? "t"}`;
  const [hidden, setHidden] = useState<string[]>([]);
  // display mode of this table (owner 2026-12-02): «تلقائي» (the page's own widths) / «عرض ثابت» (every column has a ceiling, titles
  // and cells are cut with «…» the same way) / «التفاف النص»; and compact rows. Saved per table in the browser like the widths.
  const modeKey = `colm:v1:${pathname}:${storageId ?? "t"}`;
  const [view, setView] = useState<TableView>(DEFAULT_VIEW);
  useEffect(() => {
    try { setView(parseView(JSON.parse(localStorage.getItem(modeKey) || "{}"))); } catch { setView(DEFAULT_VIEW); }
  }, [modeKey]);
  const saveView = (patch: Partial<TableView>) => {
    const n = { ...view, ...patch };
    setView(n);
    try { if (isDefaultView(n)) localStorage.removeItem(modeKey); else localStorage.setItem(modeKey, JSON.stringify(n)); } catch { /* private mode */ }
  };
  const mode = view.mode;
  const fixedOn = mode === "fixed";
  // the ⋯ menu also offers «تحديد كل الصفحة / كل النتائج» of the bar above the table
  const [, setSelTick] = useState(0);
  useEffect(() => subscribeSelectionTools(() => setSelTick((n) => n + 1)), []);
  // what the table's own component offers (DataTable: column order, folded groups, row grouping — tableFeatures.ts)
  const [, setFeatTick] = useState(0);
  useEffect(() => subscribeTableFeatures(() => setFeatTick((n) => n + 1)), []);
  const [preview, setPreview] = useState(false);
  // named layouts of this table (tableLayouts.ts)
  const layKey = layoutsKey(pathname, storageId ?? "t");
  const [layouts, setLayouts] = useState<TableLayout[]>([]);
  const [layName, setLayName] = useState("");
  useEffect(() => { setLayouts(loadLayouts(layKey)); }, [layKey]);
  const [pinned, setPinned] = useState<string[]>([]);
  useEffect(() => { setHidden(loadList(hideKey)); }, [hideKey]);
  useEffect(() => { setPinned(loadList(pinKey)); }, [pinKey]);
  const setHiddenSaved = (n: string[]) => { setHidden(n); saveList(hideKey, n); };
  const toggleHidden = (label: string) => setHiddenSaved(hidden.includes(label) ? hidden.filter((x) => x !== label) : [...hidden, label]);
  const togglePinned = (label: string) => { const n = pinned.includes(label) ? pinned.filter((x) => x !== label) : [...pinned, label]; setPinned(n); saveList(pinKey, n); };
  const [menu, setMenu] = useState<{ top: number; right: number; maxH?: number } | null>(null);
  const [colMenu, setColMenu] = useState<{ label: string; top: number; right: number } | null>(null);
  // the columns button (owner 2026-11-29: an icon ⋯ inside the title row, not a «الأعمدة» button above the table): a
  // zero-height strip right before the table, as wide as the table, holds it at the table's end; the button is sticky
  // on the end edge, so while the table scrolls sideways it stays on the visible edge of the title row
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!table?.parentElement) { setHost(null); return; }
    const el = document.createElement("div");
    el.setAttribute("data-no-print", ""); el.setAttribute("data-xf-ignore", ""); el.setAttribute("data-cols-host", "");
    // sticky to the top of the table's scroll box: while the rows scroll the button stays on the (also sticky) title row, so it is
    // reachable from anywhere and its menu opens right under it (owner video 2026-12-02: scrolled down, the ⋯ was gone and
    // its list opened off-screen at the top)
    el.className = "print:hidden sticky top-0 z-30 flex justify-end h-0 overflow-visible";
    table.parentElement.insertBefore(el, table);
    const fit = () => {
      el.style.width = `${Math.max(table.offsetWidth, 1)}px`;
      // measured against the table itself (the strip sits right on the table's top edge): `offsetTop` counted from
      // whatever positioned box held the table and put the ⋯ 300px down, in the middle of the rows (owner screenshot
      // 2026-11-29, invoices page)
      const row = table.querySelector(":scope > thead > tr:last-child") as HTMLElement | null;
      const rr = row?.getBoundingClientRect();
      const tr = table.getBoundingClientRect();
      const top = rr && rr.height > 0 ? rr.top - tr.top + rr.height / 2 - 16 : 4;
      el.style.setProperty("--cols-top", `${Math.max(0, Math.round(top))}px`);
    };
    fit();
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") { ro = new ResizeObserver(fit); ro.observe(table); }
    setHost(el);
    return () => { ro?.disconnect(); el.remove(); setHost(null); };
  }, [table]);

  // the width of the frame the table sits in (the flexible column fills it; option ج scales to it)
  const [box, setBox] = useState(0);
  useEffect(() => {
    const el = table?.parentElement;
    if (!el) return;
    setBox(Math.round(el.clientWidth));
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setBox(Math.round(el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [table]);

  // header cells: re-read whenever the header changes (columns shown / hidden, other data); kinds from the first rows
  const [kinds, setKinds] = useState<Record<string, { kind: ColKind; avg: number }>>({});
  // a layout effect (owner 2026-12-19): the header is read before the screen is painted, so the «إجراءات» column is known —
  // and its ⋮ drawn — from the first frame
  useLayoutEffect(() => {
    if (!table) { setHeads([]); return; }
    let timer: number | undefined;
    const scan = () => {
      const next = readHeads(table);
      next.forEach((h) => holderOf(h.el));   // put a dropped holder back (the title's text was rewritten)
      setHeads((prev) => (prev.length === next.length && prev.every((h, i) => h.el === next[i].el && h.label === next[i].label) ? prev : next));
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const k = readKinds(table, next);
        setKinds((prev) => (JSON.stringify(prev) === JSON.stringify(k) ? prev : k));
      }, 250);
    };
    scan();
    // our own handles, menus and ⋮ buttons change inside the table too: those changes are not a new header
    const ours = (n: Node) => !!(n.nodeType === 1 ? (n as HTMLElement) : n.parentElement)?.closest?.("[data-cr-holder],[data-ra-holder]");
    const mo = new MutationObserver((list) => { if (list.some((m) => !ours(m.target) && !(m.type === "childList" && [...Array.from(m.addedNodes), ...Array.from(m.removedNodes)].every(ours)))) scan(); });
    mo.observe(table, { childList: true, subtree: true, characterData: true });
    return () => { mo.disconnect(); window.clearTimeout(timer); };
  }, [table]);

  useEffect(() => { setWidths(load(key)); }, [key]);
  useLayoutEffect(() => {
    if (!table) return;
    table.setAttribute("data-cr", uid);
    return () => table.removeAttribute("data-cr");
  }, [table, uid]);
  // owner 2026-11-29 «الطول بين الصفوف ثابت»: every row is one line (CSS below); a cell cut with «…» shows its whole
  // text when the mouse rests on it (only the title attribute is touched — React owns the cell's children)
  useEffect(() => {
    if (!table) return;
    const onOver = (e: Event) => {
      const td = (e.target as HTMLElement | null)?.closest?.("td") as HTMLTableCellElement | null;
      if (!td || td.closest("table") !== table || td.hasAttribute("title")) return;
      if (td.scrollWidth > td.clientWidth + 1) {
        const t = (td.innerText || "").replace(/\s+/g, " ").trim();
        if (t) { td.setAttribute("title", t); td.setAttribute("data-cut-title", ""); }
      }
    };
    table.addEventListener("mouseover", onOver);
    return () => table.removeEventListener("mouseover", onOver);
  }, [table]);

  // the «إجراءات» column is told by its title right away; the other kinds wait for the first rows to be read
  const kindOf = (label: string): ColKind => kinds[label]?.kind ?? (colKind(label, []) === "actions" || heads.find((h) => h.label === label)?.el.hasAttribute("data-actions") ? "actions" : "text");
  const minOf = (label: string) => KIND_MIN[kindOf(label)];
  // columns the row tools read: the «الحالة» column, the first date column, the first column that can carry a running number
  const statusIdx = heads.find((h) => /^\s*(ال)?حالة\s*$/.test(h.label))?.idx;
  const dateIdx = heads.find((h) => kindOf(h.label) === "date")?.idx;
  const hasTick = heads.some((h) => kindOf(h.label) === "check");
  const hasHash = heads.some((h) => h.label === "#" || /^#\d+$/.test(h.label));
  const numCol = hasHash ? undefined : heads.find((h) => !["check", "actions"].includes(kindOf(h.label)) && !hidden.includes(h.label))?.idx;
  const numberHeads = heads.filter((h) => kindOf(h.label) === "number");
  const barIdx = (numberHeads.find((h) => /مبلغ|إجمالي|اجمالي|قيمة|رصيد|داخل|خارج|الصافي|مدين|دائن/.test(h.label)) ?? numberHeads[0])?.idx;
  const actionsIdx = heads.filter((h) => kindOf(h.label) === "actions").map((h) => h.idx);
  const hasFoot = !!table?.tFoot;
  // «العمود الأول»: the tick-box column and the first text column stick at the start edge, like a column pinned by hand
  const firstLabels = view.stickyFirst
    ? [...heads.filter((h) => kindOf(h.label) === "check").map((h) => h.label), heads.find((h) => !["check", "actions"].includes(kindOf(h.label)) && !hidden.includes(h.label))?.label ?? ""].filter((l, i, a) => a.indexOf(l) === i)
    : [];
  const pinnedEff = firstLabels.length ? [...firstLabels.filter((l) => !pinned.includes(l)), ...pinned] : pinned;
  useRowMarks(table, view, { status: statusIdx, date: dateIdx, bars: barIdx });
  useRowGestures(table, view);
  const active = heads.some((h) => widths[h.label] != null);
  const sized = active || fixedOn;   // our sheet is on: a column was resized, or «عرض ثابت»
  // natural widths of the columns that were not resized: ALWAYS measured with our widths switched off for a moment (auto
  // layout, as the page made them) — measuring under our own sheet froze whatever it showed, e.g. a reload before the rows
  // arrived cut every number with «…» (owner PDF review 2026-11-28). Re-measured whenever the rows / header change.
  const natural = useRef<Record<string, number>>({});
  const styleRef = useRef<HTMLStyleElement | null>(null);
  const measureAll = useCallback(() => {
    const sheet = styleRef.current?.sheet;
    if (sheet) sheet.disabled = true;
    heads.forEach((h) => {
      const w = Math.ceil(h.el.getBoundingClientRect().width);
      if (w >= 1) natural.current[h.label] = Math.max(16, w);   // a hidden column keeps what it had
    });
    if (sheet) sheet.disabled = false;
  }, [heads]);
  const measure = useCallback(() => {
    if (heads.some((h) => natural.current[h.label] == null)) measureAll();
  }, [heads, measureAll]);
  useEffect(() => { natural.current = {}; }, [sig]);
  useEffect(() => {
    if (!sized || !heads.length) return;
    measureAll();
    setTick((t) => t + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kinds, sig, hidden.join("|"), mode]);
  const naturalAgain = (label: string) => {
    const sheet = styleRef.current?.sheet;
    if (sheet) sheet.disabled = true;
    const h = heads.find((x) => x.label === label);
    if (h) { const w = Math.ceil(h.el.getBoundingClientRect().width); if (w >= 1) natural.current[label] = Math.max(16, w); }
    if (sheet) sheet.disabled = false;
  };

  // the flexible column: the text column with the longest content fills what is left of the frame (owner decision 1)
  const flex = useMemo(() => fixedOn ? null : pickFlex(heads.map((h) => ({ label: h.label, kind: kindOf(h.label), avg: kinds[h.label]?.avg ?? 0, hidden: hidden.includes(h.label), resized: widths[h.label] != null }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sig, kinds, hidden, widths, fixedOn]);
  // option ج: widths saved on a wider frame shrink in proportion on a narrower one
  const shown = useMemo(() => {
    const stored: Record<string, number> = {};
    heads.forEach((h) => { if (widths[h.label] != null) stored[h.label] = widths[h.label]; });
    const mins: Record<string, number> = {};
    heads.forEach((h) => { mins[h.label] = minOf(h.label); });
    return scaleWidths(stored, widths[BOX], box, mins);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widths, box, sig, kinds]);
  const widthOf = (h: Head) => {
    const own = shown[h.label];
    if (own != null) return Math.max(16, Math.round(own));
    const nat = natural.current[h.label] ?? h.el.getBoundingClientRect().width;
    return Math.max(16, Math.round(fixedOn ? fixedWidth(kindOf(h.label), nat) : nat));
  };

  const css = useMemo(() => {
    if (!sized) return "";
    const order = heads.map((h) => h.label);
    const total = tableMinWidth(order, (l) => widthOf(heads.find((h) => h.label === l)!), hidden);
    const rules = heads.map((h) => {
      const px = widthOf(h);
      const cell = `[data-cr="${uid}"] > * > tr > :nth-child(${h.idx}):not([colspan])`;
      // the flexible column has no width of its own: it takes what the frame leaves (its own width is its floor in the total)
      const size = h.label === flex ? "max-width: none !important; " : `width: ${px}px !important; min-width: ${px}px !important; max-width: ${px}px !important; `;
      // a table with a title row over grouped columns sizes its columns from its <col>s (DataTable `headGroup`)
      const col = h.label === flex ? "" : `[data-cr="${uid}"] > colgroup > col:nth-child(${h.idx}) { width: ${px}px !important; }\n`;
      return `${col}${cell} { ${size}overflow: hidden; text-overflow: ellipsis; white-space: nowrap !important; }
${cell} > div:not([class*="flex"]), ${cell} > p, ${cell} > a, ${cell} > [data-perm-label] { overflow: hidden; text-overflow: ellipsis; white-space: nowrap !important; max-width: 100%; }`;
    });
    const tableWidth = flex ? `width: 100% !important; min-width: ${total}px !important;` : `width: ${total}px !important; min-width: ${total}px !important;`;
    return `[data-cr="${uid}"] { table-layout: fixed !important; ${tableWidth} max-width: none !important; }\n${rules.join("\n")}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sized, shown, sig, uid, tick, hidden, flex]);
  const hideCss = heads.filter((h) => hidden.includes(h.label))
    .map((h) => `[data-cr="${uid}"] > * > tr > :nth-child(${h.idx}):not([colspan]) { display: none !important; }
[data-cr="${uid}"] > colgroup > col:nth-child(${h.idx}) { visibility: collapse; width: 0 !important; }`).join("\n");
  // pinned columns stick at the start edge (RTL: the right), each after the pinned ones before it
  const pinCss = useMemo(() => {
    const live = heads.filter((h) => pinnedEff.includes(h.label) && !hidden.includes(h.label));
    if (!live.length) return "";
    const offs = pinOffsets(heads.map((h) => h.label), pinnedEff, (l) => { const h = heads.find((x) => x.label === l)!; return active ? widthOf(h) : Math.round(h.el.getBoundingClientRect().width); }, hidden);
    return live.map((h) => `[data-cr="${uid}"] > * > tr > :nth-child(${h.idx}):not([colspan]) { position: sticky !important; inset-inline-start: ${offs[h.label]}px; z-index: 3; background: hsl(var(--card)); box-shadow: inset -1px 0 0 hsl(var(--border)); }
[data-cr="${uid}"] > thead > tr > :nth-child(${h.idx}):not([colspan]) { z-index: 21; background: hsl(var(--muted)); }`).join("\n");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinnedEff.join("|"), hidden, sig, shown, active, tick, uid]);

  // owner 2026-11-30: «رجّع المقاسات الافتراضية» in the ⋯ menu — every column of this table back to the page's own width
  // (widths only: hidden / pinned columns and the order stay as they are)
  const putAllBack = () => {
    const sheet = styleRef.current?.sheet;
    if (sheet) sheet.disabled = true;
    for (const h of heads) { const w = Math.ceil(h.el.getBoundingClientRect().width); if (w >= 1) natural.current[h.label] = Math.max(16, w); }
    if (sheet) sheet.disabled = false;
    setWidths({}); save(key, {});
    setTick((t) => t + 1);
  };
  const putBack = (label: string) => {
    naturalAgain(label);
    setWidths((w) => { if (w[label] == null) return w; const n = { ...w }; delete n[label]; save(key, n); return n; });
    setTick((t) => t + 1);
  };
  // double-click anywhere on a RESIZED column's title puts it back (the thin handle alone was hard to hit)
  useEffect(() => {
    const offs = heads.map((h) => {
      const fn = (e: MouseEvent) => {
        if ((e.target as HTMLElement).closest?.("button,input,a,[role=separator]")) return;
        putBack(h.label);
      };
      h.el.addEventListener("dblclick", fn);
      return () => h.el.removeEventListener("dblclick", fn);
    });
    return () => offs.forEach((off) => off());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heads, key]);

  // a cell cut with «…» shows its whole text on hover (only cells with no title of their own)
  useEffect(() => {
    if (!table || !sized) return;
    const over = (e: MouseEvent) => {
      const cell = (e.target as HTMLElement).closest?.("td, th") as HTMLElement | null;
      if (!cell || !table.contains(cell)) return;
      const cut = [cell, ...Array.from(cell.children)].some((x) => (x as HTMLElement).scrollWidth > (x as HTMLElement).clientWidth + 1);
      if (cut && !cell.hasAttribute("title")) { cell.setAttribute("title", (cell.innerText || "").replace(/\s+/g, " ").trim()); cell.setAttribute("data-cr-title", ""); }
      else if (!cut && cell.hasAttribute("data-cr-title")) { cell.removeAttribute("title"); cell.removeAttribute("data-cr-title"); }
    };
    table.addEventListener("mouseover", over);
    return () => table.removeEventListener("mouseover", over);
  }, [table, sized]);

  const saveWidths = (w: Record<string, number>) => { const n = { ...w, [BOX]: box || w[BOX] || 0 }; save(key, n); return n; };
  const start = (h: Head, e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation();
    measure();
    const rtl = getComputedStyle(h.el).direction === "rtl";
    drag.current = { label: h.label, startX: e.clientX, startW: Math.round(h.el.getBoundingClientRect().width), rtl, min: minOf(h.label) };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    setDragging(h.label);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const next = Math.max(d.min, d.startW + (d.rtl ? -dx : dx));
    // a drag on a scaled-down screen is saved at THIS frame's width (the others keep their proportion)
    setWidths((w) => (w[d.label] === next && w[BOX] === box ? w : { ...w, ...shown, [d.label]: next, [BOX]: box }));
  };
  const end = () => {
    if (!drag.current) return;
    drag.current = null;
    document.body.style.cursor = ""; document.body.style.userSelect = "";
    setDragging(null);
    setWidths((w) => saveWidths(w));
  };
  const reset = (h: Head, e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); putBack(h.label); };
  /** «ملاءمة المحتوى»: the column gets the width of its widest cell */
  const fitContent = (label: string) => {
    const h = heads.find((x) => x.label === label);
    if (!h || !table) return;
    measure();
    const cells = Array.from(table.querySelectorAll(`:scope > * > tr > :nth-child(${h.idx}):not([colspan])`)) as HTMLElement[];
    const wide = Math.max(minOf(label), ...cells.map((c) => c.scrollWidth + 2));
    setWidths((w) => saveWidths({ ...w, ...shown, [label]: Math.min(800, Math.ceil(wide)), [BOX]: box }));
  };
  /** «ملاءمة الكل»: every shown column gets the width of its widest cell */
  const fitAll = () => {
    if (!table) return;
    measure();
    const next: Record<string, number> = {};
    heads.forEach((h) => {
      const k = kindOf(h.label);
      if (hidden.includes(h.label) || k === "check" || k === "actions") return;
      const cells = Array.from(table.querySelectorAll(`:scope > * > tr > :nth-child(${h.idx}):not([colspan])`)) as HTMLElement[];
      next[h.label] = Math.min(800, Math.ceil(Math.max(minOf(h.label), ...cells.map((c) => c.scrollWidth + 2))));
    });
    setWidths((w) => saveWidths({ ...w, ...shown, ...next, [BOX]: box }));
  };

  // The menu stays open until «تم», Escape or a click outside it. Scrolling (inside it, the page or the table — a touchpad
  // sends tiny scrolls just by resting a hand on it, owner 2026-11-12) only moves it so it stays under its button.
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const place = useCallback(() => {
    const el = btnRef.current;
    if (!el || !el.isConnected) { setMenu(null); return; }
    const r = el.getBoundingClientRect();
    // the button sits on the table's end edge: the 288px list opens from it toward the inside of the page
    // 2026-11-30: never past the bottom of the screen — little room below → it opens above the button
    const below = window.innerHeight - r.bottom - 10, above = r.top - 10;
    const up = below < 220 && above > below;
    const maxH = Math.max(160, Math.min(320, up ? above : below));
    const next = { top: Math.round(Math.min(Math.max(8, up ? r.top - 2 - maxH : r.bottom + 2), window.innerHeight - 168)), maxH: Math.round(maxH),
      right: Math.round(Math.min(Math.max(4, window.innerWidth - r.left - 288), Math.max(4, window.innerWidth - r.right))) };
    setMenu((m) => (m && m.top === next.top && m.right === next.right && m.maxH === next.maxH ? m : next));
  }, []);
  const open = !!menu || !!colMenu;
  useEffect(() => {
    if (!open) return;
    let raf = 0;
    const follow = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (menu) place(); setColMenu(null); }); };
    const away = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("[data-cols-menu],[data-col-menu],[data-cr-more]")) return;
      if (t !== btnRef.current && !btnRef.current?.contains(t)) setMenu(null);
      setColMenu(null);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setMenu(null); setColMenu(null); } };
    window.addEventListener("scroll", follow, true); window.addEventListener("resize", follow);
    document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", esc);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("scroll", follow, true); window.removeEventListener("resize", follow); document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc); };
  }, [open, place, menu]);
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<"selection" | "rows" | "columns" | "layouts">("columns");
  if (!table || heads.length === 0) return null;
  const feat = tableFeaturesOf(table);
  const layoutKeys = [key, hideKey, pinKey, modeKey, ...(feat.storageKeys ?? []), ...(table.dataset.xfKey ? [table.dataset.xfKey] : [])];
  const layNow = currentLayout(layouts, layoutKeys);
  const pickLayout = (l: TableLayout) => {
    const changed = applyLayout(l, layoutKeys);
    setWidths(load(key)); setHidden(loadList(hideKey)); setPinned(loadList(pinKey));
    try { setView(parseView(JSON.parse(localStorage.getItem(modeKey) || "{}"))); } catch { setView(DEFAULT_VIEW); }
    natural.current = {};
    setTick((t) => t + 1);
    announceLayout(changed);
  };
  const keepLayout = () => { if (!layName.trim()) return; setLayouts(saveLayout(layKey, layName, layoutKeys)); setLayName(""); };
  // the keys of the columns the person sees now (▲ / ▼ jump over hidden ones)
  const visibleKeys = heads.filter((h) => !hidden.includes(h.label)).map((h) => h.el.dataset.xfCol).filter((k): k is string => !!k);
  const labels = heads.filter((h) => kindOf(h.label) !== "check" && !/^#\d*$/.test(h.label)).map((h) => h.label);
  // a check-box or «#» column (no title) is not a column anyone hides
  const listed = heads.filter((h) => kindOf(h.label) !== "check" && !/^#\d*$/.test(h.label));
  const essential = listed.filter((h) => isEssential(h.label));
  const details = listed.filter((h) => !isEssential(h.label));
  const isShort = hidden.length > 0 && JSON.stringify([...hidden].sort()) === JSON.stringify([...shortView(labels)].sort());
  const Switch = ({ h }: { h: Head }) => {
    const on = !hidden.includes(h.label);
    const ck = h.el.dataset.xfCol;
    // ▲ / ▼ only where the table's own component can move its columns (DataTable); a folded group moves as one
    const movable = !!feat.order && !!ck && on && (feat.order.keys.includes(ck) || ck.startsWith("__fold_"));
    const at = ck ? visibleKeys.indexOf(ck) : -1;
    return (
      <div className="flex items-center gap-0.5">
        <button type="button" role="switch" aria-checked={on} onClick={() => toggleHidden(h.label)} data-testid={`col-switch-${h.label}`}
          className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded px-2 py-1 text-right hover:bg-muted">
          <span className="truncate">{h.label}{pinned.includes(h.label) ? <span className="text-[10px] text-primary ms-1">مثبّت</span> : null}</span>
          <span aria-hidden className={`relative inline-flex h-4 w-7 shrink-0 rounded-full transition-colors ${on ? "bg-primary" : "bg-muted-foreground/40"}`}>
            <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white shadow transition-all ${on ? "right-0.5" : "right-3.5"}`} />
          </span>
        </button>
        {movable && (<>
          <button type="button" data-testid={`col-up-${h.label}`} aria-label={`انقل عمود ${h.label} للأمام`} title="للأمام (يمين)" disabled={at <= 0}
            onClick={() => feat.order!.move(ck!, -1, visibleKeys)} className="rounded p-0.5 hover:bg-muted disabled:opacity-25"><ChevronUp className="h-3.5 w-3.5" aria-hidden /></button>
          <button type="button" data-testid={`col-down-${h.label}`} aria-label={`انقل عمود ${h.label} للخلف`} title="للخلف (يسار)" disabled={at < 0 || at >= visibleKeys.length - 1}
            onClick={() => feat.order!.move(ck!, 1, visibleKeys)} className="rounded p-0.5 hover:bg-muted disabled:opacity-25"><ChevronDown className="h-3.5 w-3.5" aria-hidden /></button>
        </>)}
      </div>
    );
  };
  const group = (title: string, list: Head[]) => {
    const f = list.filter((h) => !q.trim() || matchCol(h.label, q));
    if (!f.length) return null;
    return (
      <div>
        <div className="px-2 pt-1.5 pb-0.5 text-[10px] font-bold text-muted-foreground">{title}</div>
        {f.map((h) => <Switch key={`${h.idx}-${h.label}`} h={h} />)}
      </div>
    );
  };
  const menuHead = colMenu ? heads.find((h) => h.label === colMenu.label) : undefined;
  const sel = selectionToolsFor(table);
  const hasSel = !!(sel && (sel.onSelectPage || sel.onSelectAll));
  const tabs: { id: "selection" | "rows" | "columns" | "layouts"; label: string }[] = [...(hasSel ? [{ id: "selection" as const, label: "التحديد" }] : []), { id: "rows", label: "الصفوف" }, { id: "columns", label: "الأعمدة" }, { id: "layouts", label: "التخطيطات" }];
  const tabNow = tabs.some((x) => x.id === tab) ? tab : "columns";
  const chip = (on: boolean, label: string, hint: string, id: string, run: () => void) => (
    <button key={id} type="button" data-testid={id} title={hint} aria-pressed={on} onClick={run}
      className={`rounded-md border px-2 py-0.5 text-[11px] ${on ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{label}</button>
  );
  const resetAll = () => { saveView(DEFAULT_VIEW); if (active) putAllBack(); };
  return (
    <>
      {css && <style ref={styleRef}>{css}</style>}
      {hideCss && <style>{hideCss}</style>}
      {pinCss && <style>{pinCss}</style>}
      {host && heads.length > 1 && createPortal(
        <div className="sticky h-0" style={{ insetInlineEnd: 0 }}>
          <button type="button" ref={btnRef} aria-expanded={!!menu} data-testid="cols-button"
            aria-label={hidden.length ? `الأعمدة والصفوف (${hidden.length} مخفي)` : "الأعمدة والصفوف"} title={hidden.length ? `الأعمدة والصفوف — ${hidden.length} مخفي` : "الأعمدة والصفوف"}
            onClick={() => { if (menu) setMenu(null); else place(); }}
            style={{ marginTop: "var(--cols-top, 4px)", marginInlineEnd: 6 }}
            // owner 2026-11-29 «زي اللي في كلود»: a 32px rounded square raised over the last title (opaque, thin border,
            // soft shadow), three bold dots in the text colour
            className={`dots-btn relative h-8 w-8 ${hidden.length ? "!border-primary/60" : ""}`}>
            <MoreHorizontal className="h-4 w-4" strokeWidth={3} aria-hidden="true" />
            {hidden.length > 0 && (
              <span aria-hidden className="absolute -top-1.5 -end-1.5 min-w-[14px] rounded-full bg-primary px-0.5 text-[9px] font-bold leading-[14px] text-primary-foreground after:content-[attr(data-n)]" data-n={hidden.length} />
            )}
          </button>
          {menu && createPortal(
            <div className="fixed z-[100] max-h-80 w-72 overflow-y-auto overscroll-contain rounded-lg border bg-popover p-1.5 text-[13px] shadow-lg" dir="rtl" style={{ top: menu.top, right: menu.right, maxHeight: menu.maxH }} data-testid="cols-menu" data-cols-menu data-xf-ignore onPointerDown={(e) => e.stopPropagation()}>
              <div role="tablist" data-testid="cols-tabs" className="mb-1.5 flex gap-1 border-b pb-1">
                {tabs.map((x) => (
                  <button key={x.id} type="button" role="tab" aria-selected={tabNow === x.id} data-testid={`cols-tab-${x.id}`} onClick={() => setTab(x.id)}
                    className={`flex-1 whitespace-nowrap rounded-md px-1.5 py-1 text-xs ${tabNow === x.id ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{x.label}</button>
                ))}
              </div>
              {tabNow === "selection" && sel && (
                <div data-testid="cols-selection">
                  <div className="px-2 pt-0.5 pb-0.5 text-[10px] font-bold text-muted-foreground">{sel.selectedCount ? `المحدد ${sel.selectedCount.toLocaleString("en-US")}` : "لا يوجد محدد"}</div>
                  {sel.onSelectPage && <button type="button" data-testid="cols-select-page" onClick={() => sel.onSelectPage?.()} className="block w-full rounded px-2 py-1 text-right hover:bg-muted">تحديد كل الصفحة</button>}
                  {sel.onSelectAll && (sel.totalCount ?? 0) > 0 && <button type="button" data-testid="cols-select-all" onClick={() => { void sel.onSelectAll?.(); }} className="block w-full rounded px-2 py-1 text-right hover:bg-muted">تحديد كل النتائج ({(sel.totalCount ?? 0).toLocaleString("en-US")})</button>}
                  {!!sel.selectedCount && sel.onClear && <button type="button" data-testid="cols-select-clear" onClick={() => sel.onClear?.()} className="block w-full rounded px-2 py-1 text-right hover:bg-muted">إلغاء التحديد</button>}
                </div>
              )}
              {tabNow === "rows" && (
                <div data-testid="cols-rows">
                  <div className="px-2 pt-0.5 pb-0.5 text-[10px] font-bold text-muted-foreground">كثافة الصف</div>
                  <div className="flex flex-wrap gap-1 px-0.5 pb-1.5">{DENSITIES.map((d) => chip(view.density === d.id, d.label, d.hint, `cols-density-${d.id}`, () => saveView({ density: d.id })))}</div>
                  <div className="px-2 pt-0.5 pb-0.5 text-[10px] font-bold text-muted-foreground">خطوط الفصل</div>
                  <div className="flex flex-wrap gap-1 px-0.5 pb-1.5">{LINES.map((l) => chip(view.lines === l.id, l.label, l.hint, `cols-lines-${l.id}`, () => saveView({ lines: l.id })))}</div>
                  <div className="px-2 pt-0.5 pb-0.5 text-[10px] font-bold text-muted-foreground">مظهر الصفوف</div>
                  <div className="flex flex-wrap gap-1 px-0.5 pb-1.5">
                    {chip(view.zebra, "تظليل متناوب", "لون مختلف لكل صف زوجي", "cols-zebra", () => saveView({ zebra: !view.zebra }))}
                    {chip(view.hover, "إبراز عند التمرير", "يظلّل الصف تحت المؤشر", "cols-hover", () => saveView({ hover: !view.hover }))}
                    {numCol !== undefined && chip(view.numbering, "ترقيم الصفوف", "رقم تسلسلي قبل أول عمود", "cols-numbering", () => saveView({ numbering: !view.numbering }))}
                    {dateIdx !== undefined && chip(view.split, "فاصل عند تغيّر التاريخ", "خط بين يوم ويوم", "cols-split", () => saveView({ split: !view.split }))}
                    {statusIdx !== undefined && chip(view.state, "تلوين حسب الحالة", "الملغي باهت والمتأخر مظلّل", "cols-state", () => saveView({ state: !view.state }))}
                    {chip(view.dbl, "توسيع بنقرتين", "نقرتان على الصف تعرضان نصّه كاملاً", "cols-dbl", () => saveView({ dbl: !view.dbl }))}
                  </div>
                  {statusIdx !== undefined && (<>
                    <div className="px-2 pt-0.5 pb-0.5 text-[10px] font-bold text-muted-foreground">الصفوف الملغاة</div>
                    <div className="flex flex-wrap gap-1 px-0.5 pb-1.5">
                      {chip(view.cancelled === "all", "الكل", "إظهار الملغي مع غيره", "cols-cancelled-all", () => saveView({ cancelled: "all" }))}
                      {chip(view.cancelled === "hide", "إخفاء الملغي", "يخفي الصفوف الملغاة من العرض فقط", "cols-cancelled-hide", () => saveView({ cancelled: "hide" }))}
                      {chip(view.cancelled === "only", "الملغي فقط", "يعرض الصفوف الملغاة وحدها", "cols-cancelled-only", () => saveView({ cancelled: "only" }))}
                    </div>
                  </>)}
                  {hasTick && (<>
                    <div className="px-2 pt-0.5 pb-0.5 text-[10px] font-bold text-muted-foreground">التحديد</div>
                    <div className="flex flex-wrap gap-1 px-0.5 pb-1.5">
                      {chip(view.selOnly, "المحدد فقط", "يعرض الصفوف المحددة وحدها لمراجعتها", "cols-selonly", () => saveView({ selOnly: !view.selOnly }))}
                      {chip(view.shiftRange, "نطاق بالشيفت", "Shift + نقرة على مربع التحديد يحدّد ما بينه وبين آخر مربع", "cols-shift", () => saveView({ shiftRange: !view.shiftRange }))}
                      {chip(view.keys, "لوحة المفاتيح", "الأسهم للتنقل بين الصفوف والمسافة للتحديد", "cols-keys", () => saveView({ keys: !view.keys }))}
                    </div>
                  </>)}
                  {feat.rowGroup && feat.rowGroup.options.length > 0 && (<>
                    <div className="px-2 pt-0.5 pb-0.5 text-[10px] font-bold text-muted-foreground">تجميع الصفوف حسب</div>
                    <div className="flex items-center gap-1 px-0.5 pb-1.5">
                      <select data-testid="cols-group-by" value={feat.rowGroup.current ?? ""} onChange={(e) => feat.rowGroup!.set(e.target.value || null)}
                        aria-label="تجميع الصفوف حسب عمود" className="h-7 min-w-0 flex-1 rounded-md border bg-background px-1.5 text-xs">
                        <option value="">بدون تجميع</option>
                        {feat.rowGroup.options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
                      </select>
                    </div>
                    {feat.rowGroup.current && feat.rowGroup.count > 0 && (
                      <div className="flex flex-wrap gap-1 px-0.5 pb-1.5">
                        {chip(feat.rowGroup.closed === 0, "افتح الكل", "كل المجموعات مفتوحة", "cols-groups-open", () => feat.rowGroup!.foldAll(false))}
                        {chip(feat.rowGroup.closed === feat.rowGroup.count, "اقفل الكل", "يظهر عنوان كل مجموعة وإجمالياتها فقط", "cols-groups-close", () => feat.rowGroup!.foldAll(true))}
                        <span className="self-center text-[10px] text-muted-foreground">{feat.rowGroup.count.toLocaleString("en-US")} مجموعة</span>
                      </div>
                    )}
                  </>)}
                </div>
              )}
              {tabNow === "layouts" && (
                <div data-testid="cols-layouts">
                  <div className="px-2 pt-0.5 pb-1 text-[10px] leading-4 text-muted-foreground">احفظ شكل الجدول الحالي (الأعمدة والمقاسات والترتيب والصفوف والفلاتر) باسم، وارجع له بضغطة.</div>
                  {layouts.length === 0 && <div className="px-2 pb-1.5 text-xs text-muted-foreground">لا توجد تخطيطات محفوظة لهذا الجدول.</div>}
                  {layouts.map((l) => (
                    <div key={l.name} className="flex items-center gap-1">
                      <button type="button" data-testid={`cols-layout-${l.name}`} onClick={() => pickLayout(l)} aria-pressed={layNow === l.name}
                        title={`تطبيق «${l.name}»`}
                        className={`min-w-0 flex-1 truncate rounded px-2 py-1 text-right ${layNow === l.name ? "bg-primary/10 font-bold text-primary" : "hover:bg-muted"}`}>
                        {layNow === l.name ? "✓ " : ""}{l.name}
                      </button>
                      <button type="button" data-testid={`cols-layout-del-${l.name}`} aria-label={`حذف التخطيط ${l.name}`} title="حذف"
                        onClick={() => setLayouts(deleteLayout(layKey, l.name))} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive"><Trash2 className="h-3.5 w-3.5" aria-hidden /></button>
                    </div>
                  ))}
                  <form className="mt-1.5 flex gap-1 border-t px-0.5 pt-1.5" onSubmit={(e) => { e.preventDefault(); keepLayout(); }}>
                    <input value={layName} onChange={(e) => setLayName(e.target.value)} maxLength={40} placeholder="اسم التخطيط" aria-label="اسم التخطيط" data-testid="cols-layout-name"
                      className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs outline-none focus:ring-1 focus:ring-primary" />
                    <button type="submit" data-testid="cols-layout-save" disabled={!layName.trim()}
                      className="rounded-md border px-2 text-[11px] hover:bg-muted disabled:opacity-40">حفظ الحالي</button>
                  </form>
                  {layouts.length >= MAX_LAYOUTS && <div className="px-2 pt-1 text-[10px] text-muted-foreground">الحد {MAX_LAYOUTS} تخطيطاً — الجديد يحل محل الأقدم.</div>}
                </div>
              )}
              {tabNow === "columns" && (
                <div data-testid="cols-columns">
                  <div className="px-2 pt-0.5 pb-0.5 text-[10px] font-bold text-muted-foreground">نمط العرض</div>
                  <div className="flex flex-wrap gap-1 px-0.5 pb-1.5" data-testid="cols-modes">
                    {TABLE_MODES.map((m) => chip(mode === m.id, m.label, m.hint, `cols-mode-${m.id}`, () => saveView({ mode: m.id })))}
                    <button type="button" data-testid="cols-fit-all" title="كل عمود بعرض أعرض خلية فيه" onClick={fitAll} className="rounded-md border px-2 py-0.5 text-[11px] hover:bg-muted">ملاءمة الكل</button>
                  </div>
                  <div className="px-2 pt-0.5 pb-0.5 text-[10px] font-bold text-muted-foreground">التثبيت</div>
                  <div className="flex flex-wrap gap-1 px-0.5 pb-1.5" data-testid="cols-sticky">
                    {chip(view.stickyHead, "الترويسة", "صف العناوين يبقى ظاهراً أثناء التمرير (الجدول يتمرّر داخل إطاره)", "cols-sticky-head", () => saveView({ stickyHead: !view.stickyHead }))}
                    {chip(view.stickyFirst, "العمود الأول", "أول عمود يبقى ظاهراً عند التمرير الأفقي", "cols-sticky-first", () => saveView({ stickyFirst: !view.stickyFirst }))}
                    {hasFoot && chip(view.stickyFoot, "صف الإجماليات", "يبقى صف الإجماليات ظاهراً أسفل الجدول", "cols-sticky-foot", () => saveView({ stickyFoot: !view.stickyFoot }))}
                    {actionsIdx.length > 0 && chip(view.stickyActions, "عمود الإجراءات", "يبقى عمود الإجراءات ظاهراً في الطرف", "cols-sticky-actions", () => saveView({ stickyActions: !view.stickyActions }))}
                  </div>
                  <div className="px-2 pt-0.5 pb-0.5 text-[10px] font-bold text-muted-foreground">التنسيق</div>
                  <div className="flex flex-wrap gap-1 px-0.5 pb-1.5" data-testid="cols-format">
                    {barIdx !== undefined && chip(view.bars, "أشرطة بيانات", "شريط خلف كل مبلغ بقدر حجمه", "cols-bars", () => saveView({ bars: !view.bars }))}
                    {chip(view.tabular, "أرقام موحّدة العرض", "أرقام بعرض واحد فتصطف المبالغ تحت بعضها", "cols-tabular", () => saveView({ tabular: !view.tabular }))}
                    {chip(view.reading, "قراءة مريحة", "خط أكبر وتباعد أوسع", "cols-reading", () => saveView({ reading: !view.reading }))}
                  </div>
                  {feat.fold && (<>
                    <div className="px-2 pt-0.5 pb-0.5 text-[10px] font-bold text-muted-foreground">طي مجموعات الأعمدة</div>
                    <div className="flex flex-wrap gap-1 px-0.5 pb-1.5" data-testid="cols-fold">
                      {feat.fold.groups.map((g) => chip(g.folded, `${g.label} (${g.members.length})`, g.folded ? `أعمدة ${g.label} مطوية في عمود واحد — اضغط لفتحها` : `اطوِ أعمدة ${g.label} في عمود واحد يعرض ما فيه قيمة`, `cols-fold-${g.id}`, () => feat.fold!.toggle(g.id)))}
                    </div>
                  </>)}
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث عن عمود" data-testid="cols-search"
                className="mb-1 h-7 w-full rounded-md border bg-background px-2 text-xs outline-none focus:ring-1 focus:ring-primary" />
              <div className="flex gap-1 px-0.5 pb-1">
                <button type="button" data-testid="cols-short" onClick={() => setHiddenSaved(shortView(labels))}
                  className={`rounded-md border px-2 py-0.5 text-[11px] ${isShort ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>مختصر</button>
                <button type="button" data-testid="cols-all" onClick={() => setHiddenSaved([])}
                  className={`rounded-md border px-2 py-0.5 text-[11px] ${hidden.length === 0 ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>الكل</button>
              </div>
              {feat.order ? group("بترتيب الجدول — ▲▼ لنقل العمود", listed) : (<>
                {group("أساسي", essential)}
                {group("تفاصيل", details)}
              </>)}
              {feat.order?.changed && (
                <button type="button" data-testid="cols-reset-order" onClick={() => feat.order!.reset()}
                  className="mt-1 block w-full rounded-md border-t px-2 py-1.5 text-right text-xs hover:bg-muted">أعد ترتيب الأعمدة الأصلي</button>
              )}
              <button type="button" data-testid="cols-reset-widths" disabled={!active} onClick={putAllBack}
                title={active ? "تعود كل الأعمدة إلى عرضها الأصلي — ويبقى المخفي مخفيًا" : "لم يتغيّر مقاس أي عمود"}
                className="mt-1 block w-full rounded-md border-t px-2 py-1.5 text-right text-xs hover:bg-muted disabled:opacity-40 disabled:hover:bg-transparent">
                أعد المقاسات الافتراضية
              </button>
                </div>
              )}
              <button type="button" data-testid="cols-reset-all" disabled={isDefaultView(view) && !active} onClick={resetAll}
                title="يعيد نمط العرض والصفوف والمقاسات — وتبقى الأعمدة المخفية والمثبّتة كما هي"
                className="mt-1 block w-full rounded-md border-t px-2 py-1.5 text-right text-xs hover:bg-muted disabled:opacity-40 disabled:hover:bg-transparent">
                إعادة ضبط الكل
              </button>
              <div className="mt-1 flex items-center justify-between border-t px-2 pt-1 text-xs">
                <button type="button" data-testid="cols-print-preview" onClick={() => { setMenu(null); setPreview(true); }}
                  className="inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-muted"><Printer className="h-3.5 w-3.5" aria-hidden />معاينة الطباعة</button>
                <button type="button" className="underline" onClick={() => setMenu(null)}>تم</button>
              </div>
            </div>, document.body)}
        </div>, host)}
      <style>{`[data-cr="${uid}"] > thead > tr:last-child > *:not(.sticky) { position: relative; }
@media (min-width: 768px) {
  [data-cr="${uid}"] > tbody > tr:not([data-xf-detail]) > td:not([colspan]) { white-space: nowrap; max-width: 22rem; overflow: hidden; text-overflow: ellipsis; }
  [data-cr="${uid}"] > tbody > tr:not([data-xf-detail]) > td:not([colspan]) :is(div, p):not([class*="flex"]):not([class*="grid"]):not([class*="hidden"]):not([hidden]):not(.sr-only):not([data-ra-holder]):not([data-cr-holder]) { display: inline; }
  [data-cr="${uid}"] > tbody > tr:not([data-xf-detail]) > td:not([colspan]) :is(div, p):not([class*="flex"]):not([class*="grid"]):not([class*="hidden"]) + :is(div, p, span) { margin-inline-start: 0.4rem; }
  [data-cr="${uid}"] > tbody > tr:not([data-xf-detail]) > td:not([colspan]) [class*="flex-col"] { flex-direction: row !important; align-items: center; gap: 0.4rem; }
  [data-cr="${uid}"] > tbody > tr:not([data-xf-detail]) > td:not([colspan]) [class*="flex-wrap"] { flex-wrap: nowrap !important; }
  [data-cr="${uid}"] > tbody > tr:not([data-xf-detail]) > td:not([colspan]) :is([class*="whitespace-normal"], [class*="whitespace-pre"], [class*="break-words"], [class*="break-all"], [class*="line-clamp"]) { white-space: nowrap !important; display: inline !important; -webkit-line-clamp: unset !important; overflow: visible !important; }
}
[data-cr="${uid}"] > thead > tr:last-child > *:hover [data-cr-more], [data-cr="${uid}"] [data-cr-more][aria-expanded="true"] { opacity: 1; }
@media (hover: none) { [data-cr="${uid}"] [data-cr-more] { opacity: .6; } }${sized || pinnedEff.length ? `\n*:has(> [data-cr="${uid}"]) { overflow-x: auto !important; }` : ""}${viewCss(uid, view, { numCol, actions: actionsIdx })}`}</style>
      {heads.map((h, i) => {
        // the border between this title and the one before it is grabbable from this side too (it resizes the one before)
        const prev = heads.slice(0, i).reverse().find((x) => !hidden.includes(x.label));
        const grip = (target: Head, side: "end" | "start", w: number) => (
          <span
            role="separator" aria-orientation="vertical" aria-label={`تغيير عرض عمود ${target.label}`} title="اسحب لتغيير عرض العمود — انقر مرتين لإعادته"
            data-xf-ignore="" data-no-print="" data-cr-grip={side}
            onPointerDown={(e) => start(target, e)} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
            onDoubleClick={(e) => reset(target, e)} onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.preventDefault()} draggable={false}
            className="group/cr print:hidden absolute top-0 bottom-0 z-10 cursor-col-resize select-none touch-none"
            style={side === "end" ? { insetInlineEnd: 0, width: w } : { insetInlineStart: 0, width: w }}
          >
            <span aria-hidden className={`pointer-events-none absolute top-0 bottom-0 w-[2px] rounded-full bg-primary transition-opacity duration-75 ${dragging === target.label ? "opacity-100" : "opacity-0 group-hover/cr:opacity-90"}`}
              style={side === "end" ? { insetInlineEnd: 0 } : { insetInlineStart: -1 }} />
          </span>
        );
        const k = kindOf(h.label);
        const withMenu = k !== "check" && k !== "actions" && h.label !== "#" && !/^#\d+$/.test(h.label);
        // the same tools at the bottom of the Excel filter's «⋯» menu when the column has one (columnTools.ts)
        if (withMenu) setColumnTools(h.el, () => [
          { id: "pin", label: pinned.includes(h.label) ? "إلغاء التثبيت" : "تثبيت العمود", run: () => togglePinned(h.label) },
          { id: "fit", label: "ملاءمة المحتوى", run: () => fitContent(h.label) },
          { id: "hide", label: "إخفاء العمود", run: () => toggleHidden(h.label) },
          { id: "reset", label: "إعادة ضبط المقاس", run: () => putBack(h.label) },
        ]);
        return createPortal(
          <>
            {/* the tag and the ⋯ are drawn by CSS: a title's text (copied, exported, read by tests) stays the column's name */}
            {pinned.includes(h.label) && <span aria-label="مثبّت" className="ms-1 align-middle text-[10px] font-semibold text-primary after:content-['مثبّت']" data-cr-pin-tag="" />}
            {withMenu && (
              <button type="button" data-cr-more="" aria-label={`خيارات عمود ${h.label}`} aria-expanded={colMenu?.label === h.label}
                onClick={(e) => {
                  e.stopPropagation(); e.preventDefault();
                  if (colMenu?.label === h.label) { setColMenu(null); return; }
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setColMenu({ label: h.label, top: Math.round(r.bottom + 2), right: Math.round(Math.max(4, window.innerWidth - r.right)) });
                }}
                onMouseDown={(e) => e.stopPropagation()} draggable={false}
                className="dots-btn print:hidden absolute top-1/2 -translate-y-1/2 z-[11] h-7 w-7 !rounded-[9px] opacity-0"
                style={{ insetInlineEnd: 9 }}><MoreHorizontal className="h-4 w-4" strokeWidth={3} aria-hidden="true" /></button>
            )}
            {grip(h, "end", 7)}
            {prev && grip(prev, "start", 5)}
          </>,
          holderOf(h.el),
          `cr-${h.idx}-${h.label}`,
        );
      })}
      {colMenu && menuHead && createPortal(
        <div role="menu" dir="rtl" data-col-menu="" data-xf-ignore="" data-testid="col-menu" onPointerDown={(e) => e.stopPropagation()}
          className="fixed z-[100] w-44 rounded-lg border bg-popover p-1 text-[13px] shadow-lg" style={{ top: colMenu.top, right: colMenu.right }}>
          {[
            { t: pinned.includes(menuHead.label) ? "إلغاء التثبيت" : "تثبيت العمود", id: "pin", fn: () => togglePinned(menuHead.label) },
            { t: "ملاءمة المحتوى", id: "fit", fn: () => fitContent(menuHead.label) },
            { t: "إخفاء العمود", id: "hide", fn: () => toggleHidden(menuHead.label) },
            { t: "إعادة ضبط المقاس", id: "reset", fn: () => putBack(menuHead.label) },
          ].map((it) => (
            <button key={it.id} type="button" role="menuitem" data-testid={`col-menu-${it.id}`} onClick={() => { it.fn(); setColMenu(null); }}
              className="block w-full rounded px-2 py-1.5 text-right hover:bg-muted">{it.t}</button>
          ))}
        </div>, document.body)}
      {preview && <PrintPreview table={table} onClose={() => setPreview(false)} />}
      {/* every table (owner 2026-11-28 «عممها على الكل»); a table opts out with `data-no-row-menu` */}
      {!table.closest("[data-no-row-menu]") && heads.some((h) => kindOf(h.label) === "actions") && (
        <RowActionsLayer table={table} uid={uid} cols={heads.filter((h) => kindOf(h.label) === "actions").map((h) => h.idx)} />
      )}
    </>
  );
}

/**
 * Every OTHER table of the app (hand-written plain tables / shadcn `<Table>` — 81 of them on 2026-11-11) gets the same
 * resizing without touching its file: mounted once in App, it watches the page and gives a `ColumnResizeLayer` to each
 * table that has a header row and is not already served by DataTable / PermTable (they mark their table with `data-cr`
 * first — the scan waits a moment for that). Opt out with `data-no-resize` on the table or any parent (print layouts).
 * A table is told apart on its page by its order among the unserved tables.
 */
export function GlobalColumnResize() {
  const [tables, setTables] = useState<HTMLTableElement[]>([]);
  const mine = useRef(new Set<HTMLTableElement>());
  useEffect(() => {
    let timer: number | undefined;
    const scan = () => {
      const next = Array.from(document.querySelectorAll<HTMLTableElement>("table")).filter((t) =>
        t.isConnected && t.querySelector(":scope > thead > tr > th") && !t.closest("[data-no-resize]")
        && (mine.current.has(t) || !t.hasAttribute("data-cr")));
      mine.current = new Set(next);
      return next;
    };
    const same = (prev: HTMLTableElement[], next: HTMLTableElement[]) => prev.length === next.length && prev.every((t, i) => t === next[i]);
    const later = () => { window.clearTimeout(timer); timer = window.setTimeout(() => { const next = scan(); setTables((prev) => (same(prev, next) ? prev : next)); }, 400); };
    // owner 2026-12-19 «اول ما تفتح الشاشة … وبعدا ينضموا كله فى الزرار ⋮»: a table that appeared is served right away, before
    // the screen is painted (DataTable / PermTable mark their own tables in a layout effect, which has run by now), so its
    // ⋮ column shows from the first frame; the late scan stays for anything that is marked later
    const now = () => {
      const next = scan();
      setTables((prev) => {
        if (same(prev, next)) return prev;
        return next;
      });
    };
    const quick = () => {
      const before = mine.current;
      const next = scan();
      mine.current = before;
      if (next.some((t) => !before.has(t))) { try { flushSync(now); } catch { now(); } }
      later();
    };
    later();
    const mo = new MutationObserver(quick);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => { mo.disconnect(); window.clearTimeout(timer); };
  }, []);
  return <>{tables.map((t, i) => <ColumnResizeLayer key={i} table={t} storageId={`auto${i}`} />)}</>;
}
