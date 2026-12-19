import { Eye, EyeOff, MoreVertical } from "lucide-react";
import { useAuthMaybe } from "@/contexts/AuthContext";
import { autoPartId, usePermCustomize, useCurrentPermPage } from "@/contexts/PermCustomize";
import { partKey } from "@/lib/permissionCatalog";
import { shownBackground } from "@/lib/opaqueBg";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { holderOf } from "@/components/table/holder";

/**
 * «إجراءات الصف: قائمة ⋮» (owner PDF 2026-11-28, decision 3): on every table, the buttons of the «إجراءات» column become ONE
 * ⋮ button per row that opens a menu (a row with ONE button keeps it as it is). Nothing is rewritten per table: the row's own buttons stay mounted (hidden), so the
 * same permissions, branch rules and dialogs apply — a menu item clicks the real button, and its dialog opens outside the
 * menu. Dangerous items (إلغاء / حذف) come last, in red, and ask «تأكيد …؟» first. Below 768 px (mobile cards) the row keeps
 * its own buttons. Print never shows the ⋮.
 */
export type Item = { el: HTMLElement; label: string; icon: string; danger: boolean; disabled: boolean; ownConfirm: boolean };

const ICON_LABEL: [RegExp, string][] = [
  [/lucide-(printer)/, "طباعة"], [/lucide-(pencil|pen|square-pen|edit)/, "تعديل"], [/lucide-(eye)\b/, "عرض"],
  [/lucide-(ban|circle-x|x-circle|x\b)/, "إلغاء"], [/lucide-(trash)/, "حذف"], [/lucide-(file-text|external-link|arrow-up-left|square-arrow-out)/, "فتح"],
  [/lucide-(paperclip)/, "المرفقات"], [/lucide-(copy)/, "نسخ"], [/lucide-(download)/, "تحميل"], [/lucide-(rotate-ccw|undo)/, "استرجاع"],
  [/lucide-(lock)/, "إغلاق"], [/lucide-(sticky-note|message-square|notebook-pen)/, "ملاحظات"], [/lucide-(share)/, "مشاركة"], [/lucide-(tags?)\b/, "تغيير البند"],
];
const DANGER_RE = /(^|\s)(إلغاء|الغي|حذف|امسح|مسح|أرشفة)/;

function labelOfEl(el: HTMLElement): string {
  // the SHORTEST name the button has: «سند قبض» (title) rather than «إنشاء سند قبض لـ أ/ منتصر صالح» (aria-label)
  const names = [el.getAttribute("data-label"), el.getAttribute("title"), el.getAttribute("aria-label")].map((x) => (x ?? "").trim()).filter(Boolean);
  if (names.length) return names.sort((a, b) => a.length - b.length)[0];
  const text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
  if (text) return text;
  const cls = el.querySelector("svg")?.getAttribute("class") ?? "";
  return ICON_LABEL.find(([re]) => re.test(cls))?.[1] ?? "إجراء";
}

/** the row's actionable elements, outermost only, in their order */
export function rowItems(td: HTMLElement): Item[] {
  const all = Array.from(td.querySelectorAll<HTMLElement>("button, a[href], [role=button]"))
    .filter((el) => !el.closest("[data-ra-holder],[data-am-skip]") && !el.parentElement?.closest("button, a[href], [role=button]"));
  const items = all.map((el) => {
    const label = labelOfEl(el);
    const cls = `${el.className} ${el.getAttribute("data-variant") ?? ""}`;
    return {
      el, label, icon: el.querySelector("svg")?.outerHTML ?? "",
      // by what it DOES (its name / a destructive variant), never by a red colour: «سند صرف» is red and harmless
      danger: /(^|\s)bg-destructive(\s|$)/.test(cls) || el.hasAttribute("data-danger") || DANGER_RE.test(label),
      disabled: (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true",
      // a button whose own dialog already asks («أرشفة …؟») is not asked twice (`data-own-confirm`)
      ownConfirm: el.hasAttribute("data-own-confirm"),
    };
  });
  return [...items.filter((i) => !i.danger), ...items.filter((i) => i.danger)];
}

/** run the real button: a dropdown trigger (Radix opens on pointerdown) is shown for a moment so its menu has a place */
export function activate(td: HTMLElement, el: HTMLElement) {
  const popup = el.getAttribute("aria-haspopup");
  if (popup && popup !== "dialog") {
    td.setAttribute("data-ra-show", "");
    const off = (e: PointerEvent) => {
      if ((e.target as HTMLElement)?.closest?.("[role=menu],[data-radix-popper-content-wrapper]")) return;
      td.removeAttribute("data-ra-show"); document.removeEventListener("pointerdown", off, true);
    };
    setTimeout(() => document.addEventListener("pointerdown", off, true), 0);
    requestAnimationFrame(() => {
      el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerType: "mouse" }));
      el.click();
    });
    return;
  }
  el.click();
}

/**
 * The ⋮ menu itself (shared by the table rows and `ActionsMenu` in page headers): opens under its button, follows it on
 * scroll, stays on the screen, closes on Escape / a click outside; danger items ask «تأكيد …؟» unless the real button
 * asks itself.
 */
export type MenuOpen = { box: HTMLElement; btn: HTMLElement; top: number; right: number; items: Item[]; confirm?: Item };

/**
 * Where the menu goes, decided BEFORE it is drawn (owner 2026-11-28: «القائمة مش باينة كلها»): in RTL it opens towards the
 * left of its ⋮; when there is no room on the left (the «إجراءات» column is the last one, next to the screen's edge) it
 * opens towards the right instead, and above the ⋮ when there is no room below. The layout effect then fixes it to the
 * pixel with the menu's real size.
 */
export const MENU_W = 264;
export function placeMenu(r: { top: number; bottom: number; left: number; right: number }, itemCount: number, vw = window.innerWidth, vh = window.innerHeight) {
  const h = Math.min(vh - 8, 12 + Math.max(1, itemCount) * 34);
  let right = Math.round(vw - r.right);                       // the menu's right edge on the ⋮'s right edge
  if (r.right - MENU_W < 4) right = Math.round(Math.max(4, vw - (r.left + MENU_W)));   // no room on the left → open to the right
  right = Math.max(4, Math.min(right, vw - 4 - 176));                                    // its narrowest (176) still fits
  let top = Math.round(r.bottom + 2);
  if (top + h > vh - 4) top = Math.round(Math.max(4, r.top - h - 2));                 // no room below → above the ⋮
  return { top, right };
}
/**
 * Each item of a row's ⋮ menu is a box the owner can show / hide per person (owner 2026-12-03 «زرار الاجراءات(⋮) اية اللي
 * يظهر واية اللي يختفي»): key `part.<page>.rowact_<hash of its label>.view` — one rule for every row of the page's tables;
 * an item that is already a switchable button (a PermButton / PermPart around it) keeps that button's own key.
 */
export function rowActionKey(it: Pick<Item, "el" | "label">, page: string | null): string | null {
  const own = it.el.closest("[data-perm-part]")?.getAttribute("data-perm-part");
  if (own) return own;
  return page ? partKey(page, autoPartId("rowact", it.label)) : null;
}

export function useActionMenu(testId = "row-actions-menu") {
  const [open, setOpen] = useState<MenuOpen | null>(null);
  const perItem = testId === "row-actions-menu";
  const auth = useAuthMaybe();
  const custom = usePermCustomize();
  const page = useCurrentPermPage();
  const keyOf = (it: Item) => (perItem ? rowActionKey(it, page) : null);
  // customize mode: the open menu's items are boxes of the page (listed in the bar / the save summary)
  const { register, active } = custom;
  useEffect(() => {
    if (!open || !active || !perItem) return;
    const offs = open.items.map((it) => {
      const k = keyOf(it);
      return k && !k.includes(".rowact_") ? null : k ? register(k, { page: page ?? "", part: k.split(".")[2], label: `إجراء «${it.label}»` }) : null;
    });
    return () => offs.forEach((f) => f?.());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, active, perItem, page, register]);
  const menuRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { const t = e.target as HTMLElement; if (!menuRef.current?.contains(t) && !t.closest?.("[data-ra-button]")) setOpen(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(null); };
    // a scroll (also the one that brought the row into view right before the click) moves the menu with its ⋮ button;
    // it closes only when the button left the screen
    const scroll = () => {
      const r = open.btn.isConnected ? open.btn.getBoundingClientRect() : null;
      if (!r || r.bottom < 0 || r.top > window.innerHeight) { setOpen(null); return; }
      const { top, right } = placeMenu(r, open.items.length);
      setOpen((o) => (o && (o.top !== top || o.right !== right) ? { ...o, top, right } : o));
    };
    document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", esc); window.addEventListener("scroll", scroll, true);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc); window.removeEventListener("scroll", scroll, true); };
  }, [open]);
  // keep the whole menu on the screen: in RTL it opens towards the left of its ⋮, so a menu wider than the space there
  // slides right until it fits (owner «اهم حاجة تنسيق»)
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el || !open) return;
    const r = el.getBoundingClientRect();
    let right = open.right, top = open.top;
    if (r.left < 4) right = Math.max(4, window.innerWidth - r.width - 4);
    if (r.right > window.innerWidth - 4) right = 4;
    if (r.bottom > window.innerHeight - 4) top = Math.max(4, window.innerHeight - r.height - 4);
    if (r.top < 4) top = 4;
    right = Math.round(right); top = Math.round(top);
    if (right !== open.right || top !== open.top) setOpen({ ...open, right, top });
  }, [open]);
  const toggle = (box: HTMLElement, btn: HTMLElement) => {
    if (open?.box === box) { setOpen(null); return; }
    // a person who may not see an item does not get it (customize mode lists them all, each with its switch)
    const items = rowItems(box).filter((it) => {
      const k = keyOf(it);
      return !k || custom.active || !auth?.can || auth.can(k);
    });
    setOpen({ box, btn, ...placeMenu(btn.getBoundingClientRect(), items.length), items });
  };
  const choose = (it: Item) => {
    if (!open || it.disabled) return;
    if (it.danger && !it.ownConfirm && open.confirm !== it) { setOpen({ ...open, confirm: it }); return; }
    const box = open.box;
    setOpen(null);
    activate(box, it.el);
  };
  const panel = open && createPortal(
    <div ref={menuRef} role="menu" dir="rtl" data-testid={testId} onClick={(e) => e.stopPropagation()}
      className="fixed z-[120] min-w-44 max-w-[min(16.5rem,calc(100vw-8px))] max-h-[calc(100vh-8px)] overflow-y-auto overscroll-contain rounded-lg border bg-popover p-1 text-[13px] shadow-lg"
      style={{ top: open.top, right: open.right }}>
      {open.items.length === 0 && <div className="px-2 py-1.5 text-muted-foreground">لا توجد إجراءات</div>}
      {open.items.map((it, i) => (
        <div key={i}>
          {it.danger && (i === 0 || !open.items[i - 1].danger) && i > 0 && <div className="my-1 border-t" />}
          {(() => {
            const k = custom.active && !custom.preview ? keyOf(it) : null;
            const shown = k ? custom.isVisible(k) : true;
            return (
              <div className="flex items-center gap-1">
                <button type="button" role="menuitem" disabled={it.disabled} data-testid={`row-action-${it.label}`} onClick={() => choose(it)}
                  className={`flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-1.5 text-right disabled:opacity-40 ${it.danger ? "text-destructive hover:bg-destructive/10" : "hover:bg-muted"} ${shown ? "" : "opacity-50 line-through"}`}>
                  {it.icon ? <span aria-hidden className="inline-flex h-4 w-4 shrink-0 [&>svg]:h-4 [&>svg]:w-4" dangerouslySetInnerHTML={{ __html: it.icon }} /> : <span className="w-4" />}
                  <span className="truncate">{it.label}</span>
                </button>
                {k && (
                  <button type="button" data-testid={`row-action-switch-${it.label}`} aria-pressed={shown}
                    aria-label={`${shown ? "إخفاء" : "إظهار"} «${it.label}» عن ${custom.targetName}`} title={shown ? "ظاهر — اضغط للإخفاء" : "مخفي — اضغط للإظهار"}
                    onClick={(e) => { e.stopPropagation(); custom.toggle(k); }}
                    className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${shown ? "bg-emerald-50 text-emerald-700 border-emerald-300" : "bg-white text-rose-600 border-rose-300"}`}>
                    {shown ? <Eye className="h-3.5 w-3.5" aria-hidden="true" /> : <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />}
                  </button>
                )}
              </div>
            );
          })()}
          {open.confirm === it && (
            <div className="m-1 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-xs leading-5" data-testid="row-action-confirm">
              <div className="text-destructive font-semibold">تأكيد {it.label}؟</div>
              <div className="text-muted-foreground">الحركة تبقى ظاهرة في السجلات كـ «ملغية».</div>
              <div className="mt-1.5 flex gap-1.5">
                <button type="button" className="rounded bg-destructive px-2 py-0.5 text-destructive-foreground" data-testid="row-action-confirm-yes" onClick={() => choose(it)}>تأكيد</button>
                <button type="button" className="rounded border px-2 py-0.5" onClick={() => setOpen({ ...open, confirm: undefined })}>رجوع</button>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>, document.body);
  return { open, toggle, panel };
}

export function RowActionsLayer({ table, uid, cols }: { table: HTMLTableElement; uid: string; cols: number[] }) {
  const [cells, setCells] = useState<HTMLTableCellElement[]>([]);
  const colsSig = cols.join(",");
  // a row with ONE button follows the same rule as the ⋮ items (owner 2026-12-03): hidden for him → not shown
  const auth = useAuthMaybe();
  const custom = usePermCustomize();
  const page = useCurrentPermPage();
  const canRef = useRef<(k: string) => boolean>(() => true);
  canRef.current = (k: string) => custom.active || !auth?.can || auth.can(k);
  // owner 2026-12-19 «اول ما تفتح الشاشة يكون كدا وبعدا ينضموا كله فى الزرار ⋮»: the cells are marked BEFORE the screen is
  // painted (a layout effect on mount; afterwards the mutation callback, which runs before the next paint, marks new rows
  // right away and draws their ⋮ in the same frame) — the row's own buttons never show first. Only the rows that changed are
  // read again (owner 2026-12-19 «صفحة المخزون بتهنج»: reading every row's buttons on each change was heavy on long lists).
  useLayoutEffect(() => {
    const ours = (n: Node | null) => !!(n && (n.nodeType === 1 ? (n as HTMLElement) : n.parentElement)?.closest?.("[data-ra-holder]"));
    // all the reading first (a button's name may need its laid-out text), then all the writing: marking a cell between two
    // reads made the browser lay the page out again for every row
    const markRows = (trs: Iterable<Element>) => {
      const plan: { td: HTMLTableCellElement; its: Item[] }[] = [];
      for (const tr of trs) {
        if (!tr.isConnected) continue;
        cols.forEach((k) => {
          const td = tr.children[k - 1] as HTMLTableCellElement | undefined;
          if (!td || td.tagName !== "TD" || (td.colSpan || 1) !== 1) return;
          plan.push({ td, its: rowItems(td) });
        });
      }
      plan.forEach(({ td, its }) => {
        // owner 2026-12-11 «⋮ في كل الجداول حتى لو فيها زرار واحد» (choice ب): every row's buttons become the ⋮ menu
        its.forEach((it) => { const key = rowActionKey(it, page); if (key && !canRef.current(key)) it.el.setAttribute("data-ra-off", ""); else it.el.removeAttribute("data-ra-off"); });
        if (its.length >= 1) { td.setAttribute("data-ra", ""); holderOf(td, "data-ra-holder"); } else td.removeAttribute("data-ra");
      });
    };
    const commit = (sync: boolean) => {
      // a cell that is no longer in an actions column (columns moved) loses its mark
      const keep = new Set(cols);
      const next: HTMLTableCellElement[] = [];
      table.querySelectorAll<HTMLTableCellElement>(":scope > tbody > tr > td[data-ra]").forEach((td) => {
        if (keep.has(td.cellIndex + 1)) next.push(td); else td.removeAttribute("data-ra");
      });
      const put = () => setCells((prev) => (prev.length === next.length && prev.every((c, i) => c === next[i]) ? prev : next));
      if (sync) { try { flushSync(put); } catch { put(); } } else put();
    };
    markRows(table.querySelectorAll(":scope > tbody > tr"));
    commit(false);
    const mo = new MutationObserver((records) => {
      const rows = new Set<Element>();
      let all = false, gone = false;
      for (const r of records) {
        if (ours(r.target)) continue;
        const added = Array.from(r.addedNodes), removed = Array.from(r.removedNodes);
        // our own ⋮ holder added to a cell is not a change of the row (a holder React dropped IS one: it is put back)
        if (r.type === "childList" && !removed.length && added.every(ours)) continue;
        const t = r.target as HTMLElement;
        if (t === table || t.tagName === "TBODY") {
          // rows (or a whole body) added / removed
          if (removed.length) gone = true;
          added.forEach((n) => { const el = n as HTMLElement; if (el.tagName === "TR") rows.add(el); else if (el.nodeType === 1) all = true; });
          continue;
        }
        const tr = t.closest?.("tr");
        if (tr && tr.parentElement?.parentElement === table && tr.parentElement.tagName === "TBODY") rows.add(tr);
      }
      if (!all && !rows.size && !gone) return;
      if (all || rows.size) markRows(all ? table.querySelectorAll(":scope > tbody > tr") : rows);
      commit(true);
    });
    mo.observe(table, { childList: true, subtree: true });
    return () => mo.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table, colsSig, page, custom.active, auth?.can]);
  // owner 2026-11-29 «عمود الإجراءات مش واخد نفس لون الجدول»: each row (and the title row) carries the opaque colour it
  // really shows in --ra-bg; the sticky ⋮ cells paint it (striped rows are see-through over the card)
  useEffect(() => {
    let timer: number | undefined;
    // the colour of the row as it shows: read from an ordinary cell of it (zebra / hover colours sit on the cells too)
    const tint = (tr: HTMLTableRowElement) => {
      const cells = Array.from(tr.children) as HTMLElement[];
      // any cell but the last (the sticky one itself), spanning one column; a row with nothing else reads itself
      const plain = cells.slice(0, -1).find((c) => ((c as HTMLTableCellElement).colSpan || 1) === 1) ?? tr;
      const c = shownBackground(plain);
      if (c && tr.style.getPropertyValue("--ra-bg") !== c) tr.style.setProperty("--ra-bg", c);
    };
    const allRows = () => Array.from(table.querySelectorAll<HTMLTableRowElement>(":scope > thead > tr, :scope > tbody > tr"));
    // all colours read first, then written (a write between two reads made the browser work the styles out again per row)
    const paintRows = (trs: HTMLTableRowElement[]) => {
      const cs = trs.map((tr) => {
        const cells = Array.from(tr.children) as HTMLElement[];
        const plain = cells.slice(0, -1).find((c) => ((c as HTMLTableCellElement).colSpan || 1) === 1) ?? tr;
        return tr.isConnected ? shownBackground(plain) : null;
      });
      trs.forEach((tr, i) => { const c = cs[i]; if (c && tr.style.getPropertyValue("--ra-bg") !== c) tr.style.setProperty("--ra-bg", c); });
    };
    let late: number | undefined;
    // owner 2026-12-19 «صفحة المخزون بتهنج»: a change repaints only the rows it touched (the whole table only when the table
    // itself or the light / dark theme changed). Colours move with a short transition: paint now and once more when settled.
    let dirty = new Set<HTMLTableRowElement>();
    let every = false;
    const flush = () => {
      const trs = every ? allRows() : Array.from(dirty);
      paintRows(trs);
    };
    const later = (trs: HTMLTableRowElement[] | null) => {
      if (trs === null) every = true; else trs.forEach((tr) => dirty.add(tr));
      window.clearTimeout(timer); window.clearTimeout(late);
      timer = window.setTimeout(flush, 60);
      late = window.setTimeout(() => { flush(); dirty = new Set(); every = false; }, 450);
    };
    paintRows(allRows());
    const mo = new MutationObserver((records) => {
      const trs: HTMLTableRowElement[] = [];
      for (const r of records) {
        const t = r.target as HTMLElement;
        if (t === table || t.tagName === "THEAD" || t.tagName === "TBODY") {
          if (t === table && r.type === "attributes") { later(null); return; }
          r.addedNodes.forEach((n) => { if ((n as HTMLElement).tagName === "TR") trs.push(n as HTMLTableRowElement); else if (n.nodeType === 1) { later(null); } });
          continue;
        }
        if ((t.closest?.("[data-ra-holder]"))) continue;
        const tr = t.closest?.("tr") as HTMLTableRowElement | null;
        if (tr && tr.closest("table") === table) trs.push(tr);
      }
      if (trs.length) later(trs);
    });
    mo.observe(table, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    const theme = new MutationObserver(() => later(null));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
    // a row's own colour changed (hover / selection): repaint that row — only when the mouse enters or leaves a row, not on
    // every element it crosses inside it
    const one = (e: Event) => {
      const tr = (e.target as HTMLElement | null)?.closest?.("tr") as HTMLTableRowElement | null;
      if (!tr || tr.closest("table") !== table) return;
      const rel = (e as MouseEvent).relatedTarget as HTMLElement | null;
      if (e.type !== "transitionend" && rel && tr.contains(rel)) return;
      tint(tr);
      // the hover colour of the cells is applied right after the event
      window.requestAnimationFrame(() => tint(tr));
    };
    table.addEventListener("transitionend", one);
    table.addEventListener("mouseover", one);
    table.addEventListener("mouseout", one);
    return () => {
      mo.disconnect(); theme.disconnect(); window.clearTimeout(timer); window.clearTimeout(late);
      table.removeEventListener("transitionend", one); table.removeEventListener("mouseover", one); table.removeEventListener("mouseout", one);
    };
  }, [table]);
  const menu = useActionMenu();
  // the ⋮ column, when it is the table's last one, stays on the visible end edge while the table scrolls sideways
  // (owner 2026-11-29: «ثابت على الحافة الشمال مع الـ scroll»), and its title is never cut
  const last = table?.querySelector(":scope > thead > tr:last-child")?.children.length ?? 0;
  const css = useMemo(() => cols.map((k) => `@media (min-width: 768px) {
  [data-cr="${uid}"] > tbody > tr > td:nth-child(${k})[data-ra]:not([data-ra-show]) > *:not([data-ra-holder]) { display: none !important; }
  [data-cr="${uid}"] > tbody > tr > td:nth-child(${k})[data-ra] { text-align: center; }
  [data-cr="${uid}"] > thead > tr:last-child > th:nth-child(${k}) { white-space: nowrap; min-width: 150px; }${k === last ? `
  [data-cr="${uid}"] > tbody > tr > td:nth-child(${k}):not([colspan]),
  [data-cr="${uid}"] > thead > tr:last-child > th:nth-child(${k}) { position: sticky; inset-inline-end: 0; z-index: 2; background-color: var(--ra-bg, hsl(var(--card))); box-shadow: inset 1px 0 0 hsl(var(--border)); }` : ""}
}
[data-cr="${uid}"] > tbody > tr > td [data-ra-off] { display: none !important; }
@media (max-width: 767px) { [data-cr="${uid}"] [data-ra-button] { display: none !important; } }
@media print { [data-cr="${uid}"] [data-ra-button] { display: none !important; } }`).join("\n"), [cols, uid, last]);
  return (
    <>
      <style>{css}</style>
      {cells.map((td, i) => createPortal(
        <button type="button" data-ra-button="" data-no-print="" aria-label="إجراءات الصف" aria-haspopup="menu" aria-expanded={menu.open?.box === td}
          data-testid="row-actions"
          onClick={(e) => {
            e.stopPropagation(); e.preventDefault();
            menu.toggle(td, e.currentTarget as HTMLElement);
          }}
          onMouseDown={(e) => e.stopPropagation()}
          // owner 2026-11-29: the same look as the columns ⋯ («زي اللي في كلود»)
          className="dots-btn h-8 w-8"><MoreVertical className="h-4 w-4" strokeWidth={3} aria-hidden="true" /></button>,
        holderOf(td, "data-ra-holder"),
        `ra-${i}`,
      ))}
      {menu.panel}
    </>
  );
}
