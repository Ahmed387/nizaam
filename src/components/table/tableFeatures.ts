/**
 * What a table's OWN component can do beyond what the column layer reads from the page (owner 2026-12-03, batches 4 and 5
 * of «الأعمدة والصفوف»). DataTable owns its column list and its rows, so only it can move a column, fold a group of
 * columns into one or group its rows — moving cells of a hand-written table in the page would fight React. DataTable
 * registers these tools on its <table>; the «⋯» menu of `ColumnResizeLayer` shows them when they are there.
 */
export type OrderTool = {
  /** column keys in the order shown (DataTable's `key`; the layer finds a column by its title's `data-xf-col`) */
  keys: string[];
  /** `visible` = the keys the person sees now (hidden columns are jumped over) */
  move: (key: string, dir: -1 | 1, visible?: string[]) => void;
  changed: boolean;
  reset: () => void;
};
export type FoldGroup = { id: string; label: string; members: string[]; folded: boolean };
export type FoldTool = { groups: FoldGroup[]; toggle: (id: string) => void };
export type RowGroupTool = {
  options: { key: string; label: string }[];
  current: string | null;
  set: (key: string | null) => void;
  /** number of groups shown now, and how many of them are closed */
  count: number;
  closed: number;
  foldAll: (closed: boolean) => void;
};
export type TableFeatures = {
  order?: OrderTool;
  fold?: FoldTool;
  rowGroup?: RowGroupTool;
  /** localStorage keys the table's own component keeps (saved with a named layout) */
  storageKeys?: string[];
};

const registry = new WeakMap<HTMLElement, () => TableFeatures>();
const listeners = new Set<() => void>();
export const setTableFeatures = (table: HTMLElement, get: (() => TableFeatures) | null) => {
  if (get) registry.set(table, get); else registry.delete(table);
  listeners.forEach((l) => l());
};
export const tableFeaturesOf = (table: HTMLElement | null | undefined): TableFeatures => {
  const get = table ? registry.get(table) : undefined;
  return get ? get() : {};
};
export const notifyTableFeatures = () => listeners.forEach((l) => l());
export const subscribeTableFeatures = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** a named layout was applied: every owner of one of these keys reads it again */
export const LAYOUT_EVENT = "table-layout-applied";
export const announceLayout = (keys: string[]) => {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(LAYOUT_EVENT, { detail: keys }));
};
export const onLayoutApplied = (keys: () => string[], run: () => void) => {
  const fn = (e: Event) => {
    const changed = ((e as CustomEvent).detail ?? []) as string[];
    if (keys().some((k) => changed.includes(k))) run();
  };
  window.addEventListener(LAYOUT_EVENT, fn);
  return () => window.removeEventListener(LAYOUT_EVENT, fn);
};

/**
 * moves `key` one place toward the start (-1) or the end (+1) among the columns the person SEES. `units` are those columns
 * in the order shown, a folded group being ONE unit of several keys: a column jumps over hidden columns and over a whole
 * folded group instead of landing inside it.
 */
export function moveKey(all: string[], key: string, dir: -1 | 1, units: string[][] = all.map((k) => [k])): string[] {
  const live = units.map((u) => u.filter((k) => all.includes(k))).filter((u) => u.length);
  const i = live.findIndex((u) => u.includes(key));
  const j = i + dir;
  if (i < 0 || j < 0 || j >= live.length) return all;
  const moving = live[i], next = live[j];
  const out = all.filter((k) => !moving.includes(k));
  const at = dir === 1 ? out.indexOf(next[next.length - 1]) + 1 : out.indexOf(next[0]);
  out.splice(at, 0, ...moving);
  return out;
}

/**
 * Column groups that can fold into one column: neighbouring payment-method columns («كاش / إنستاباي / محفظة / بنك»),
 * and any columns a page tags with the same `group`. A group needs two columns or more.
 */
const PAY = /^(نقد(?:اً|ا|ي)?|كاش|الكاش|إنستا\s?باي|انستا\s?باي|InstaPay|محفظ[ةه]|المحفظ[ةه]|محافظ|فودافون(\s?كاش)?|بنك|بنكي|البنك|تحويل\s?بنكي|فيزا|PayMob|بايموب)$/i;
export const isPayHeader = (h: unknown) => typeof h === "string" && PAY.test(h.trim());
export function findFoldGroups(cols: { key: string; header: unknown; group?: string }[]): { id: string; label: string; members: string[] }[] {
  const out: { id: string; label: string; members: string[] }[] = [];
  const tagged = new Map<string, string[]>();
  for (const c of cols) if (c.group) tagged.set(c.group, [...(tagged.get(c.group) ?? []), c.key]);
  for (const [g, members] of tagged) if (members.length > 1) out.push({ id: `g:${g}`, label: g, members });
  let run: string[] = [];
  const flush = () => { if (run.length > 1) out.push({ id: "pay", label: "طرق الدفع", members: run }); run = []; };
  for (const c of cols) {
    if (!c.group && isPayHeader(c.header)) run.push(c.key);
    else flush();
  }
  flush();
  // one «طرق الدفع» per table (the first run)
  return out.filter((g, i) => g.id !== "pay" || out.findIndex((x) => x.id === "pay") === i);
}

/** the text a row is grouped by: a date column groups by its day, anything else by its whole text */
export function groupTextOf(text: string, kind: "date" | "other"): string {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (kind === "date") {
    const m = t.match(/\d{1,4}[/\-.]\d{1,2}(?:[/\-.]\d{1,4})?/);
    if (m) return m[0];
  }
  return t || "بدون قيمة";
}
