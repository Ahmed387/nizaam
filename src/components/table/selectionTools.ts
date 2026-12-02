/**
 * «تحديد كل الصفحة / تحديد كل النتائج» inside the table's ⋯ button (owner 2026-12-02): the bar above a table registers its
 * selection actions here, and the ⋯ menu of the table that follows the bar in the page shows them — the button is sticky,
 * so the actions stay in reach while the page scrolls. The bar keeps its own buttons too.
 */
import { useEffect, useRef, type RefObject } from "react";

export type SelectionTools = {
  onSelectPage?: () => void;
  onSelectAll?: () => void | Promise<void>;
  /** all results across pages (shown as «تحديد كل النتائج (N)») */
  totalCount?: number;
  selectedCount?: number;
  onClear?: () => void;
};
type Entry = { el: HTMLElement; get: () => SelectionTools };

const entries = new Set<Entry>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
export const subscribeSelectionTools = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** the first table that follows `el` in the page (and is not inside it) */
export function firstTableAfter(el: HTMLElement, root: ParentNode = document): HTMLTableElement | null {
  for (const t of Array.from(root.querySelectorAll("table"))) {
    if (el.contains(t)) continue;
    if (el.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING) return t;
  }
  return null;
}

/** the selection actions of the bar that sits right before `table`, if any */
export function selectionToolsFor(table: HTMLElement | null): SelectionTools | null {
  if (!table) return null;
  for (const e of entries) {
    if (!e.el.isConnected) continue;
    if (firstTableAfter(e.el) === table) return e.get();
  }
  return null;
}

/** register the bar's selection actions; `ref` is the bar's root element (it must sit before its table) */
export function useSelectionTools(ref: RefObject<HTMLElement>, tools: SelectionTools) {
  const latest = useRef(tools);
  latest.current = tools;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const entry: Entry = { el, get: () => latest.current };
    entries.add(entry);
    notify();
    return () => { entries.delete(entry); notify(); };
  }, [ref]);
  // the numbers change while the menu is open: tell the menu to redraw
  useEffect(() => { notify(); }, [tools.selectedCount, tools.totalCount]);
}
