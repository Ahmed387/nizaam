import { useCardLabels } from "@/components/table/MobileCards";
import { useMemo, Fragment, forwardRef, ReactNode, Ref, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { ExcelLayer, FilterBar, type ServerAdapter } from "@/components/table/ExcelFilter";
import { ColumnResizeLayer } from "@/components/table/ColumnResize";
import { isActive, isSummable, parseCell, type CellKind } from "@/lib/tableFilter";
import { findFoldGroups, moveKey, notifyTableFeatures, onLayoutApplied, setTableFeatures, type TableFeatures } from "@/components/table/tableFeatures";
import { Loader2, Eye, EyeOff } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useCurrentPermPage, usePermCustomize } from "@/contexts/PermCustomize";
import { partKey } from "@/lib/permissionCatalog";

type Align = "right" | "left" | "center";

interface DataTableProps<T> {
  columns: {
    key: string;
    header: string;
    render?: (row: T) => ReactNode;
    className?: string;
    align?: Align;
    width?: string;
    numeric?: boolean;
    sticky?: boolean;
    /** Excel filter of this column: false = no arrow; a kind forces how its values are read */
    filter?: false | CellKind;
    /** totals row: true / false forces adding (or not) this column; by default number columns that are amounts */
    total?: boolean;
    /** a control shown in the title cell before its text (e.g. «تحديد الكل» box); not part of the column's name */
    headerExtra?: ReactNode;
    /** columns with the same group can be folded into one column from «الأعمدة والصفوف» (payment-method columns
     *  next to each other fold as «طرق الدفع» without it) */
    group?: string;
    /** a title over several columns next to each other («الرصيد الحالى» over «مدين» / «دائن», owner 2026-12-13): drawn in a
     *  slim row ABOVE the titles, so the filters / widths / order (they read the last title row) are untouched */
    headGroup?: string;
  }[];
  rows: T[];
  loading?: boolean;
  empty?: string;
  onRowClick?: (row: T) => void;
  title?: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  getRowKey?: (row: T, index: number) => string;
  isRowExpanded?: (row: T) => boolean;
  renderExpandedRow?: (row: T) => ReactNode;
  /** Optional client-side pagination (rows per page). */
  pageSize?: number;
  /** Optional numeric index column, generated centrally from the visible row order. */
  indexColumn?: boolean | { offset?: number; width?: string };
  /** Optional table-level sizing for wide, column-dense tables. */
  tableClassName?: string;
  /** Floor width for column-dense tables: enables horizontal scroll, auto layout and one-line cells. */
  minTableWidth?: string;
  /**
   * Permissions page key (migration 0114): every column becomes a part «part.<page>.col_<column key>.view» the
   * owner can hide per person / per branch; in «افتح الصفحة وظبطها» each header gets a show / hide button.
   */
  permPage?: string;
  /** When one page has several tables, a short id per table so their columns don't share a switch («col_<table>_<key>»). */
  permTable?: string;
  /**
   * Excel-like filters (owner 2026-10-26): on by default for every table. `false` turns them off (forms, previews);
   * `server` when the table shows one page of a bigger list — the host filters in the database.
   */
  excel?: false | { id?: string; server?: ServerAdapter };
  /**
   * The rows the column filters leave, in the order shown (null = no column filter / sort): Excel / PDF / print of the
   * screen read them, so they export what the person sees (owner 2026-10-26).
   */
  onView?: (rows: T[] | null) => void;
  /** Below 768 px show each row as a card (src/components/table/MobileCards.tsx); desktop unchanged. */
  mobileCards?: boolean;
  /** «⋮» per row: the «إجراءات» buttons of a row (two or more) become one menu on every table (owner 2026-11-28
   *  «عممها على الكل»); `false` keeps the buttons in the row */
  rowMenu?: boolean;
}

function DataTableInner<T>(
  {
    columns: columnsProp,
    rows,
    loading,
    empty = "لا توجد بيانات",
    onRowClick,
    title,
    description,
    footer,
    getRowKey,
    isRowExpanded,
    renderExpandedRow,
    pageSize,
    indexColumn,
    tableClassName,
    minTableWidth,
    permTable,
    excel,
    onView,
    mobileCards,
    rowMenu,
  }: DataTableProps<T>,
  ref: Ref<HTMLDivElement>
) {
  const isActionsColumn = (c: { key: string; header: any }) =>
    c.key === "actions" || (typeof c.header === "string" && c.header.includes("إجراءات"));
  const [page, setPage] = useState(0);
  const [tableEl, setTableEl] = useState<HTMLTableElement | null>(null);
  useCardLabels(tableEl, !!mobileCards);
  // column order (owner 2026-11-11 «انقل عمود مكان عمود عن طريق السحب»): drag a header onto another header; the order is
  // remembered per person's browser, per page and table (localStorage `colo:v1:<path>:<table>`), by column key.
  const tail = `${typeof window === "undefined" ? "" : window.location.pathname}:${permTable ?? (excel ? excel.id : undefined) ?? "t"}`;
  const orderKey = `colo:v1:${tail}`;
  // batches 4 / 5 (owner 2026-12-03): folded column groups («طرق الدفع» in one column) and the column the rows are grouped by
  const foldKey = `colf:v1:${tail}`;
  const groupKey = `colg:v1:${tail}`;
  const readList = (k: string): string[] => { try { const v = JSON.parse(localStorage.getItem(k) || "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; } };
  const readGroup = (k: string): string | null => { try { return localStorage.getItem(k) || null; } catch { return null; } };
  const store = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } };
  const [order, setOrder] = useState<string[]>(() => readList(orderKey));
  const [folded, setFolded] = useState<string[]>(() => readList(foldKey));
  const [groupBy, setGroupBy] = useState<string | null>(() => readGroup(groupKey));
  useEffect(() => { setOrder(readList(orderKey)); setFolded(readList(foldKey)); setGroupBy(readGroup(groupKey)); }, [orderKey, foldKey, groupKey]);
  // a named layout was applied from the ⋯ menu: read our keys again
  useEffect(() => onLayoutApplied(() => [orderKey, foldKey, groupKey], () => { setOrder(readList(orderKey)); setFolded(readList(foldKey)); setGroupBy(readGroup(groupKey)); }), [orderKey, foldKey, groupKey]);
  const ordered = useMemo(() => {
    if (!order.length) return columnsProp;
    const pos = new Map(order.map((k, i) => [k, i]));
    return columnsProp.map((c, i) => ({ c, i })).sort((a, b) => (pos.get(a.c.key) ?? 1000 + a.i) - (pos.get(b.c.key) ?? 1000 + b.i)).map((x) => x.c);
  }, [columnsProp, order]);
  const foldGroups = useMemo(() => findFoldGroups(ordered), [ordered]);
  const toggleFold = (id: string) => {
    const n = folded.includes(id) ? folded.filter((x) => x !== id) : [...folded, id];
    setFolded(n); store(foldKey, n.length ? JSON.stringify(n) : null);
  };
  // the columns drawn: a folded group becomes ONE column where its first member was, showing the members that have a value
  const columns = useMemo(() => {
    const live = foldGroups.filter((g) => folded.includes(g.id));
    const open = foldGroups.filter((g) => !folded.includes(g.id));
    if (!live.length && !open.length) return ordered;
    const out: typeof ordered = [];
    for (const c of ordered) {
      const g = live.find((x) => x.members.includes(c.key));
      if (g) {
        if (out.some((x) => x.key === `__fold_${g.id}`)) continue;
        const members = g.members.map((k) => ordered.find((x) => x.key === k)!).filter(Boolean);
        out.push({
          key: `__fold_${g.id}`, header: g.label, filter: false, total: false,
          headerExtra: (
            <button type="button" data-fold-toggle="" onClick={(e) => { e.stopPropagation(); toggleFold(g.id); }}
              aria-label={`افتح أعمدة ${g.label}`} title={`افتح أعمدة ${g.label} (${members.length})`}
              className="rounded px-1 text-xs text-primary hover:bg-primary/10">▸ {members.length}</button>
          ),
          render: (row: T) => (
            <span data-fold-cell="" className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              {members.map((m) => (
                <span key={m.key} data-gm="">
                  <span className="text-[11px] font-normal text-muted-foreground">{typeof m.header === "string" ? m.header : m.key}</span>{" "}
                  <span data-gm-val="">{m.render ? m.render(row) : ((row as any)[m.key] ?? "—")}</span>
                </span>
              ))}
              <span data-gm-none="" className="text-muted-foreground">—</span>
            </span>
          ),
        });
        continue;
      }
      const og = open.find((x) => x.members[0] === c.key);
      out.push(og ? {
        ...c,
        headerExtra: (
          <>
            {c.headerExtra}
            <button type="button" data-fold-toggle="" onClick={(e) => { e.stopPropagation(); toggleFold(og.id); }}
              aria-label={`اطوِ أعمدة ${og.label} في عمود واحد`} title={`اطوِ أعمدة ${og.label} في عمود واحد`}
              className="rounded px-1 text-xs text-muted-foreground opacity-0 transition-opacity hover:bg-muted group-hover/th:opacity-100 focus:opacity-100">◂</button>
          </>
        ),
      } : c);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ordered, foldGroups, folded]);
  const dragCol = useRef<string | null>(null);
  const [overCol, setOverCol] = useState<string | null>(null);
  const dropCol = (dropped: string) => {
    let target = dropped;
    const from = dragCol.current; dragCol.current = null; setOverCol(null);
    // a folded group stands for its first column
    const real = (k: string) => (k.startsWith("__fold_") ? foldGroups.find((g) => `__fold_${g.id}` === k)?.members[0] ?? k : k);
    target = real(target);
    if (!from || from === target) return;
    // dropped on a column that comes AFTER it → goes after that column; on one BEFORE it → goes before it
    // (always inserting «before» made a move toward the end do nothing on the next column — owner 2026-11-12)
    const all = ordered.map((c) => c.key);
    const forward = all.indexOf(from) < all.indexOf(target);
    const keys = all.filter((k) => k !== from);
    keys.splice(keys.indexOf(target) + (forward ? 1 : 0), 0, from);
    setOrder(keys);
    try { localStorage.setItem(orderKey, JSON.stringify(keys)); } catch { /* private mode */ }
  };
  const resetOrder = () => { setOrder([]); try { localStorage.removeItem(orderKey); } catch { /* private mode */ } };
  /** ▲ / ▼ in the «الأعمدة» list; `visible` = the keys of the columns the person sees (a folded group moves as one) */
  const moveCol = (key: string, dir: -1 | 1, visible?: string[]) => {
    const units = (visible ?? columns.map((c) => c.key)).map((k) => foldGroups.find((g) => `__fold_${g.id}` === k)?.members ?? [k]);
    const all = ordered.map((c) => c.key);
    const own = foldGroups.find((g) => `__fold_${g.id}` === key)?.members[0] ?? key;
    const keys = moveKey(all, own, dir, units);
    if (keys === all) return;
    setOrder(keys); store(orderKey, JSON.stringify(keys));
  };

  // rows grouped by one column (owner 2026-12-03 «التجميع»): the text each row SHOWS in that column is read from the page
  // after a render (a date column groups by its day), the rows of a group follow each other in the order they had, each
  // group under a title row with its count and the totals of its amount columns, and a group can be closed
  const groupCol = groupBy && columns.some((c) => c.key === groupBy) ? groupBy : null;
  const [groupText, setGroupText] = useState<Map<string, string>>(new Map());
  const [closedGroups, setClosedGroups] = useState<Set<string>>(new Set());
  const setGroupCol = (k: string | null) => { setGroupBy(k); store(groupKey, k); setClosedGroups(new Set()); };
  useEffect(() => { if (!groupCol) setGroupText((m) => (m.size ? new Map() : m)); }, [groupCol]);
  const server = excel ? excel.server : undefined;
  useEffect(() => { setPage(0); }, [rows.length]);
  const pageCount = pageSize ? Math.max(1, Math.ceil(rows.length / pageSize)) : 1;
  const safePage = Math.min(page, pageCount - 1);
  const visibleRows = pageSize ? rows.slice(safePage * pageSize, (safePage + 1) * pageSize) : rows;
  const keyOf = (row: T, i: number) => getRowKey?.(row, i) ?? String(i);
  // the index of a column's cell in a row = the index of its title in the header row (the «#» column counts)
  const cellIndex = (key: string) => (tableEl ? Array.from(tableEl.querySelectorAll(":scope > thead > tr:last-child > th")).findIndex((th) => (th as HTMLElement).dataset.xfCol === key) : -1);
  // read what each row shows in the grouping column (after every render; only a change re-renders)
  useLayoutEffect(() => {
    if (!groupCol || !tableEl) return;
    const idx = cellIndex(groupCol);
    if (idx < 0) return;
    const next = new Map<string, string>();
    tableEl.querySelectorAll<HTMLTableRowElement>(":scope > tbody > tr[data-dt-key]").forEach((tr) => {
      const cell = tr.cells[idx] as HTMLElement | undefined;
      const clone = cell?.cloneNode(true) as HTMLElement | undefined;
      clone?.querySelectorAll("[data-xf-ui],[data-ra-holder],[data-cr-holder]").forEach((n) => n.remove());
      const text = (clone?.textContent ?? "").replace(/\s+/g, " ").trim();
      const c = parseCell(text);
      next.set(tr.dataset.dtKey as string, c.day ? c.day.split("-").reverse().join("/") : c.blank ? "بدون قيمة" : text);
    });
    setGroupText((prev) => (prev.size === next.size && [...next].every(([k, v]) => prev.get(k) === v) ? prev : next));
  });
  // the groups, in the order their first row comes
  const groups = useMemo(() => {
    if (!groupCol || !groupText.size) return null;
    const out = new Map<string, { row: T; i: number }[]>();
    visibleRows.forEach((row, i) => {
      const g = groupText.get(keyOf(row, i)) ?? "…";
      if (!out.has(g)) out.set(g, []);
      out.get(g)!.push({ row, i });
    });
    return [...out].map(([label, list]) => ({ label, list }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupCol, groupText, visibleRows]);
  // each group's title: how many of its rows are shown (the Excel filters hide rows) and the totals of its amount columns
  // the same rule as the Excel totals row: a balance («الرصيد بعد الحركة») is never added up; signed amounts add as signed
  const sumCols = columns.filter((c) => !c.key.startsWith("__fold_") && (c.total === true || (c.numeric && c.total !== false && isSummable(String(c.header), "number", [{ text: "1", blank: false }]))));
  useLayoutEffect(() => {
    if (!groups || !tableEl) return;
    const idx = sumCols.map((c) => ({ c, i: cellIndex(c.key) })).filter((x) => x.i >= 0);
    const fill = () => {
      tableEl.querySelectorAll<HTMLTableSectionElement>(":scope > tbody[data-dt-gbody]").forEach((tb) => {
        const shownRows = Array.from(tb.rows).filter((tr) => tr.dataset.dtKey !== undefined && !tr.hidden);
        const parts = [`${shownRows.length.toLocaleString("en-US")} ${shownRows.length === 1 ? "صف" : "صفوف"}`];
        for (const { c, i } of idx) {
          let sum = 0, any = false;
          for (const tr of shownRows) { const n = parseCell(tr.cells[i]?.textContent ?? "").num; if (n !== undefined) { sum += n; any = true; } }
          if (any) parts.push(`${typeof c.header === "string" ? c.header : c.key} ${sum.toLocaleString("en-US", { maximumFractionDigits: 2 })}`);
        }
        const head = tb.previousElementSibling?.querySelector("[data-dt-gsum]");
        const text = parts.join(" · ");
        if (head && head.textContent !== text) head.textContent = text;
      });
    };
    fill();
    // the Excel filters hide / show rows after our render
    const mo = new MutationObserver(fill);
    mo.observe(tableEl, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
    return () => mo.disconnect();
  });
  // a folded group's members with no value are left out of its cell («—» when none has one)
  useLayoutEffect(() => {
    if (!tableEl || !folded.length) return;
    tableEl.querySelectorAll<HTMLElement>("[data-gm-val]").forEach((v) => {
      const empty = !/[1-9]/.test((v.textContent ?? "").replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)));
      const gm = v.parentElement as HTMLElement;
      if (empty) { if (!gm.hasAttribute("data-gm-empty")) gm.setAttribute("data-gm-empty", ""); }
      else if (gm.hasAttribute("data-gm-empty")) gm.removeAttribute("data-gm-empty");
    });
  });

  // what the «⋯» menu of the column layer may do with this table
  const features: TableFeatures = {
    order: { keys: ordered.map((c) => c.key), move: moveCol, changed: order.length > 0, reset: resetOrder },
    fold: foldGroups.length ? { groups: foldGroups.map((g) => ({ ...g, folded: folded.includes(g.id) })), toggle: toggleFold } : undefined,
    rowGroup: {
      options: columns.filter((c) => !c.key.startsWith("__fold_") && typeof c.header === "string" && c.header.trim() !== "" && !isActionsColumn(c) && !c.numeric && c.header !== "#").map((c) => ({ key: c.key, label: c.header as unknown as string })),
      current: groupCol,
      set: setGroupCol,
      count: groups?.length ?? 0,
      closed: groups ? groups.filter((g) => closedGroups.has(g.label)).length : 0,
      foldAll: (closed) => setClosedGroups(closed && groups ? new Set(groups.map((g) => g.label)) : new Set()),
    },
    storageKeys: [orderKey, foldKey, groupKey],
  };
  const featRef = useRef(features);
  featRef.current = features;
  useEffect(() => {
    if (!tableEl) return;
    setTableFeatures(tableEl, () => featRef.current);
    return () => setTableFeatures(tableEl, null);
  }, [tableEl]);
  const featSig = `${featRef.current.order?.keys.join("|")}|${order.length}|${folded.join("|")}|${foldGroups.map((g) => g.id).join("|")}|${groupCol}|${groups?.length ?? 0}|${closedGroups.size}|${columns.length}`;
  useEffect(() => { notifyTableFeatures(); }, [featSig]);
  // tell the host what the column filters leave (only when it changed, or the rows were reloaded)
  const viewRef = useRef<{ sig: string; rows: T[] | null }>({ sig: "", rows: null });
  const reportView = (nat: number[] | null) => {
    if (!onView) return;
    const sig = nat ? nat.join(",") : "-";
    if (viewRef.current.sig === sig && viewRef.current.rows === rows) return;
    viewRef.current = { sig, rows };
    onView(nat ? nat.filter((x) => x % 2 === 0).map((x) => visibleRows[x / 2]).filter((r): r is T => r !== undefined) : null);
  };
  useEffect(() => { if (!rows.length) reportView(null); });
  // a title row over grouped columns («الرصيد الحالى» over مدين / دائن): the first row is that title row, and a fixed layout
  // takes its widths from the first row — so such a table carries a <colgroup> with the columns' own widths
  const hasHeadGroups = columns.some((c) => c.headGroup);
  const indexOffset = typeof indexColumn === "object" ? (indexColumn.offset ?? 0) : 0;
  const indexWidth = typeof indexColumn === "object" ? (indexColumn.width ?? "4rem") : "4rem";
  const alignClass = (a?: Align) =>
    a === "right" ? "text-right" : a === "left" ? "text-left" : "text-center";

  /** Wide mode: content-driven columns inside a horizontal scroll region, never character-wrapped. */
  const wide = Boolean(minTableWidth);
  // On desktop (lg+) a wide table fits the page: compact padding and wrapped text, no horizontal bar.
  // Below lg it keeps its floor width and scrolls inside its own box.
  const headPad = wide ? "px-4 py-3 lg:px-2 lg:py-2.5" : "px-2 md:px-3 py-3.5";
  const cellPad = wide ? "px-4 py-3 lg:px-2 lg:py-2.5" : "px-2 md:px-3 py-3 md:py-3.5";
  const textMode = wide ? "whitespace-nowrap lg:whitespace-normal lg:break-words" : "break-words whitespace-normal";


  const Header =
    title || description ? (
      <div className="px-5 py-4 border-b border-border bg-gradient-to-b from-surface-2/60 to-transparent text-center">
        {title && (
          <h3 className="font-extrabold text-base md:text-lg text-foreground tracking-tight">{title}</h3>
        )}
        {description && (
          <p className="mt-1 text-xs md:text-sm text-muted-foreground leading-relaxed max-w-2xl mx-auto">
            {description}
          </p>
        )}
      </div>
    ) : null;

  const Body = (() => {
    if (loading) {
      return (
        <div className="p-12 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
        </div>
      );
    }
    if (!rows.length) {
      return (
        <>
          {server && isActive(server.state) && (
            <FilterBar state={server.state} labels={new Map([
              ...Object.entries(server.columns).map(([k, sc]) => [k, sc.label ?? k] as [string, string]),
              ...columns.filter((c) => !server.columns[c.key]?.label).map((c) => [c.key, typeof c.header === "string" ? c.header : c.key] as [string, string]),
            ])}
              shown={0} total={server.total} onChange={server.onChange} />
          )}
          <div className="p-12 text-center text-muted-foreground">{server && isActive(server.state) ? "لا يوجد صفوف بالفلاتر هذه" : empty}</div>
        </>
      );
    }
    return (
      <>
      {excel !== false && <ExcelLayer table={tableEl} storageId={excel?.id ?? permTable} server={server} onVisibleChange={server ? undefined : reportView} />}
      <ColumnResizeLayer table={tableEl} storageId={excel ? excel.id ?? permTable : permTable} />
      {(groups || folded.length > 0) && (
        <style>{`tbody[data-dt-closed] > tr { display: none !important; }
[data-fold-cell] > [data-gm][data-gm-empty] { display: none; }
[data-fold-cell]:has(> [data-gm]:not([data-gm-empty])) > [data-gm-none] { display: none; }
@media print { tbody[data-dt-ghead] button span[aria-hidden] { display: none; } }`}</style>
      )}
      {order.length > 0 && (
        <div className="px-3 py-1 text-xs text-muted-foreground print:hidden" data-no-print="">
          ترتيب الأعمدة متغيّر — <button type="button" className="underline hover:text-foreground" onClick={resetOrder}>أعد الترتيب الأصلي</button>
        </div>
      )}
      {/* Wide tables scroll inside a viewport-high box: the horizontal bar stays on screen and the header sticks. */}
      <div className={wide ? "w-full overflow-auto lg:overflow-x-hidden max-h-[calc(100vh-8rem)]" : "w-full overflow-x-auto"} data-wide={wide ? "" : undefined}>
        <table
          ref={setTableEl}
          data-mcard={mobileCards ? "" : undefined}
          data-no-row-menu={rowMenu === false ? "" : undefined}
          className={`w-full text-sm ${wide ? "lg:text-[13px]" : "md:text-base"} border-collapse ${wide ? "table-auto max-lg:[min-width:var(--dt-min-w)]" : "table-fixed"} ${tableClassName ?? ""}`}
          style={wide ? ({ ["--dt-min-w" as any]: minTableWidth } as CSSProperties) : undefined}
        >
          {/* with a title row over grouped columns the FIRST row is that row, so a fixed layout takes the widths from <col>s */}
          {hasHeadGroups && (
            <colgroup>
              {indexColumn && <col style={{ width: indexWidth }} />}
              {columns.map((c) => <col key={c.key} className={c.className?.match(/\bw-\[[^\]]+\]/)?.[0]} style={c.width && !(isActionsColumn(c) && rowMenu !== false) ? { width: c.width } : isActionsColumn(c) && rowMenu === false ? { width: "3.5rem" } : undefined} />)}
            </colgroup>
          )}
          <thead>
            {hasHeadGroups && (
              <tr data-head-group="" className="bg-surface-2">
                {indexColumn && <th aria-hidden colSpan={1} className="p-0" />}
                {headGroupCells(columns).map((g, gi) => g.label
                  ? <th key={gi} colSpan={g.span} data-xf-ignore="" className="border-b border-border px-2 pt-2 pb-1 text-center text-xs md:text-sm font-extrabold text-foreground">{g.label}</th>
                  : <th key={gi} colSpan={g.span} aria-hidden className="p-0" />)}
              </tr>
            )}
            <tr className={`bg-surface-2 border-b-2 border-border ${wide ? "sticky top-0 z-20 shadow-sm" : ""}`}>
              {indexColumn && (
                <th style={{ width: indexWidth }} className="px-2 py-3.5 text-center text-xs font-extrabold text-foreground">#</th>
              )}
              {columns.map((c, idx) => (
                <th
                  key={c.key}
                  data-xf-col={c.key}
                  data-actions={isActionsColumn(c) ? "" : undefined}
                  /* the actions column holds one «⋮» (or one button) per row: no fixed width, it takes what its cells need */
                  onDragOver={(e) => { if (dragCol.current && dragCol.current !== c.key) { e.preventDefault(); if (overCol !== c.key) setOverCol(c.key); } }}
                  onDragLeave={() => { if (overCol === c.key) setOverCol(null); }}
                  onDrop={(e) => { e.preventDefault(); dropCol(c.key); }}
                  onDragEnd={() => { dragCol.current = null; setOverCol(null); }}
                  data-xf-kind={typeof c.filter === "string" ? c.filter : undefined}
                  data-xf-nofilter={c.filter === false || isActionsColumn(c) ? "" : undefined}
                  data-xf-sum={c.total === undefined ? undefined : c.total ? "1" : "0"}
                  style={{ ...(isActionsColumn(c) && rowMenu !== false ? {} : c.width ? { width: c.width } : isActionsColumn(c) ? { width: "3.5rem" } : {}), ...(overCol === c.key ? { boxShadow: "inset 3px 0 0 hsl(var(--primary)), inset -3px 0 0 hsl(var(--primary))" } : {}) }}
                  className={`group/th ${headPad} font-extrabold text-xs md:text-sm uppercase tracking-wider text-foreground ${textMode} ${alignClass(c.align)} ${c.className ?? ""}`}
                >
                  {/* «مقبض النقل»: a small pill above the title moves the column (the title itself no longer drags); its ⠿ is drawn
                      by CSS so the column's name (read from the title's text by the filter and the widths) stays clean */}
                  {!isActionsColumn(c) && !c.key.startsWith("__fold_") && (
                    <span draggable data-col-pill="" data-xf-ignore="" data-no-print="" aria-label={`انقل العمود`} title="اسحب لأن تنقل العمود"
                      onDragStart={(e) => { e.stopPropagation(); dragCol.current = c.key; e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", c.key); } catch { /* ignore */ } }}
                      onDragEnd={() => { dragCol.current = null; setOverCol(null); }}
                      onClick={(e) => e.stopPropagation()}
                      className="print:hidden absolute left-1/2 top-0 -translate-x-1/2 z-[12] cursor-grab select-none rounded-b px-1.5 text-[9px] leading-[10px] tracking-[-1px] text-muted-foreground opacity-0 transition-opacity hover:bg-muted group-hover/th:opacity-80 before:content-['⠿']" />
                  )}
                  {c.headerExtra && <span data-xf-ui="" data-xf-ignore="" className="inline-flex align-middle ml-1">{c.headerExtra}</span>}
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          {(() => {
            const renderRow = (row: T, i: number) => {
              const rowKey = keyOf(row, i);
              const expanded = Boolean(isRowExpanded?.(row));
              return (
                <Fragment key={rowKey}>
                  <tr
                    data-xf-nat={2 * i}
                    data-dt-key={rowKey}
                    onClick={() => onRowClick?.(row)}
                    aria-expanded={renderExpandedRow ? expanded : undefined}
                    className={`border-b border-border/60 transition-colors hover:bg-primary/5 group ${onRowClick ? "cursor-pointer" : ""} ${i % 2 === 1 ? "bg-surface-2/30" : "bg-card"}`}
                  >
                    {indexColumn && (
                      <td className="px-2 py-3 text-center align-middle font-semibold text-muted-foreground">
                        {indexOffset + safePage * (pageSize ?? rows.length) + i + 1}
                      </td>
                    )}
                    {columns.map((c, idx) => (
                      <td
                        key={c.key}
                        className={`${cellPad} align-middle ${textMode} ${c.numeric ? "tabular-nums font-semibold whitespace-nowrap" : ""} ${isActionsColumn(c) ? "[&>div]:flex-wrap [&>div]:justify-center [&>div]:gap-1 [&_button]:h-8 [&_button]:min-w-8 [&_button]:px-2 [&_button]:whitespace-nowrap [&_button]:shrink-0" : ""} ${alignClass(c.align)} ${c.className ?? ""}`}
                      >
                        {c.render ? c.render(row) : ((row as any)[c.key] ?? "—")}
                      </td>
                    ))}
                  </tr>
                  {expanded && renderExpandedRow && (
                    <tr data-xf-detail="" data-xf-nat={2 * i + 1} className="border-b border-border bg-muted/20">
                      <td colSpan={columns.length + (indexColumn ? 1 : 0)} className="p-0">
                        {renderExpandedRow(row)}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            };
            if (!groups) return <tbody>{visibleRows.map(renderRow)}</tbody>;
            const span = columns.length + (indexColumn ? 1 : 0);
            return groups.map((g) => {
              const closed = closedGroups.has(g.label);
              const flip = () => setClosedGroups((s) => { const n = new Set(s); if (n.has(g.label)) n.delete(g.label); else n.add(g.label); return n; });
              return (
                <Fragment key={`g:${g.label}`}>
                  {/* the title of a group lives in its own body (the Excel sort moves rows inside a body) and is never a data row (data-xf-keep) */}
                  <tbody data-dt-ghead="">
                    <tr data-xf-keep="" data-dt-group="" className="border-b border-border bg-surface-2">
                      <td colSpan={span} className="px-3 py-1.5 text-sm" style={{ background: "hsl(var(--muted))" }}>
                        {/* a block as wide as its words sits at the start edge whatever the tables' centring rule says; sticky keeps
                            it on the visible edge while a wide table scrolls sideways */}
                        <div className="sticky flex w-max max-w-[85vw] items-center gap-2" style={{ insetInlineStart: 12 }}>
                        <button type="button" onClick={flip} aria-expanded={!closed} data-testid="dt-group-toggle"
                          className="inline-flex items-center gap-1.5 rounded px-1 font-bold hover:bg-muted">
                          <span aria-hidden className="w-3 text-xs">{closed ? "▸" : "▾"}</span>{g.label}
                        </button>
                        <span className="truncate text-xs text-muted-foreground tabular-nums" data-dt-gsum="" />
                        </div>
                      </td>
                    </tr>
                  </tbody>
                  <tbody data-dt-gbody="" data-dt-closed={closed ? "" : undefined}>{g.list.map(({ row, i }) => renderRow(row, i))}</tbody>
                </Fragment>
              );
            });
          })()}
          {footer && (
            <tfoot className="bg-surface-2 border-t-2 border-border font-extrabold">
              {footer}
            </tfoot>
          )}
        </table>
      </div>
        {pageCount > 1 && (
          <div className="flex items-center justify-center gap-3 border-t border-border p-3 text-sm">
            <button type="button" className="rounded-md border border-border px-3 py-1 disabled:opacity-40" disabled={safePage <= 0} onClick={() => setPage(safePage - 1)}>السابق</button>
            <span className="tabular-nums text-muted-foreground">صفحة {safePage + 1} من {pageCount} ({rows.length})</span>
            <button type="button" className="rounded-md border border-border px-3 py-1 disabled:opacity-40" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>التالي</button>
          </div>
        )}
      </>
    );
  })();

  return (
    <div ref={ref} className="card-elevated overflow-hidden">
      {Header}
      {Body}
    </div>
  );
}

const DataTableBase = forwardRef(DataTableInner) as <T>(
  props: DataTableProps<T> & { ref?: Ref<HTMLDivElement> }
) => JSX.Element;

/** Columns as the signed-in user (or the person being set up) may see them. */
function PermColumnsTable<T>({ permPage, permTable, columns, ...rest }: DataTableProps<T> & { permPage: string; innerRef?: Ref<HTMLDivElement> }) {
  const { can } = useAuth();
  const c = usePermCustomize();
  // part ids must match the database rule [a-z0-9_] — column keys like «paidRemaining» are normalised
  const norm = (k: string) => k.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase().replace(/[^a-z0-9_]/g, "_");
  const pid = (k: string) => `col_${permTable ? `${norm(permTable)}_` : ""}${norm(k)}`;
  const text = (h: unknown) => (typeof h === "string" || typeof h === "number" ? String(h) : "بدون اسم");
  // «__sel» (the ✓ box) and friends are plumbing, not data: always shown
  const fixed = (k: string) => k.startsWith("__");
  const keys = columns.map((col) => (fixed(col.key) ? "" : partKey(permPage, pid(col.key))));
  const { active, register } = c;
  const sig = keys.join("|") + "|" + columns.map((col) => text(col.header)).join("|");
  useEffect(() => {
    if (!active) return;
    const offs = columns.map((col, i) => (keys[i] ? register(keys[i], { page: permPage, part: pid(col.key), label: `عمود «${text(col.header)}»` }) : () => {}));
    return () => offs.forEach((off) => off());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, register, sig]);
  let cols = columns;
  if (!active) cols = columns.filter((_, i) => !keys[i] || can(keys[i]));
  else if (c.preview) cols = columns.filter((_, i) => !keys[i] || c.isVisible(keys[i]));
  else cols = columns.map((col, i) => {
    if (!keys[i]) return col;
    const v = c.isVisible(keys[i]);
    return {
      ...col,
      className: `${col.className ?? ""} ${v ? "" : "opacity-30"}`,
      header: (
        <span className="inline-flex items-center gap-1">
          {col.header}
          <button type="button" aria-pressed={v} aria-label={`${v ? "إخفاء" : "إظهار"} عمود ${text(col.header)} عن ${c.targetName}`}
            onClick={(e) => { e.stopPropagation(); c.toggle(keys[i]); }}
            className={`inline-flex items-center justify-center w-7 h-7 rounded-full border ${v ? "bg-emerald-50 text-emerald-700 border-emerald-300" : "bg-white text-rose-600 border-rose-300"}`}>
            {v ? <Eye className="w-3.5 h-3.5" aria-hidden="true" /> : <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />}
          </button>
        </span>
      ) as any,
    };
  });
  const table = <DataTableBase {...(rest as any)} permTable={permTable} columns={cols} ref={(rest as any).innerRef} />;
  // an empty table shows no header — in «افتح الصفحة وظبطها» list its columns as chips so they can still be set
  if (active && !c.preview && !(rest as any).loading && !((rest as any).rows ?? []).length && keys.some(Boolean)) {
    return (
      <div className="space-y-2">
        <div role="group" aria-label="أعمدة الجدول" className="flex flex-wrap items-center gap-1.5 rounded-lg border border-dashed p-2 text-xs">
          <span className="text-muted-foreground ml-1">الجدول فارغ الآن — أعمدته:</span>
          {columns.map((col, i) => {
            if (!keys[i]) return null;
            const v = c.isVisible(keys[i]);
            return (
              <button key={keys[i]} type="button" aria-pressed={v} aria-label={`${v ? "إخفاء" : "إظهار"} عمود ${text(col.header)} عن ${c.targetName}`} onClick={() => c.toggle(keys[i])}
                className={`inline-flex items-center gap-1 min-h-[32px] rounded-full px-3 font-bold border ${v ? "bg-emerald-50 text-emerald-800 border-emerald-300" : "bg-white text-rose-700 border-rose-300 line-through"}`}>
                {v ? <Eye className="w-3.5 h-3.5" aria-hidden="true" /> : <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />} {text(col.header)}
              </button>
            );
          })}
        </div>
        {table}
      </div>
    );
  }
  return table;
}

export const DataTable = forwardRef(function DataTable(props: any, ref: Ref<HTMLDivElement>) {
  // every table on a catalogue page gets switchable columns; `permPage` only forces / names it
  const autoPage = useCurrentPermPage();
  const permPage = props.permPage ?? autoPage;
  return permPage ? <PermColumnsTable {...props} permPage={permPage} innerRef={ref} /> : <DataTableBase {...props} ref={ref} />;
}) as <T>(props: DataTableProps<T> & { ref?: Ref<HTMLDivElement> }) => JSX.Element;

/** the slim title row over grouped columns: consecutive columns with the same `headGroup` share one cell, others an empty one */
export function headGroupCells(columns: { key: string; headGroup?: string }[]): { label: string | null; span: number }[] {
  const out: { label: string | null; span: number }[] = [];
  for (const c of columns) {
    const label = c.headGroup ?? null;
    const last = out[out.length - 1];
    if (last && label && last.label === label) last.span += 1;
    else if (last && !label && !last.label) last.span += 1;
    else out.push({ label, span: 1 });
  }
  return out;
}
