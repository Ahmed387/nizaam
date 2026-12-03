/**
 * «التخطيطات المحفوظة» (owner 2026-12-03, batch 5): a table set up once — widths, hidden / pinned columns, rows look,
 * column order, folded groups, row grouping and its Excel filters — is saved under a name and brought back with one
 * click. A layout is just a copy of the table's own settings in this browser (the same localStorage keys every tool
 * already keeps), so applying one changes nothing on the server, in print templates or in exports.
 */
export type TableLayout = { name: string; at: string; data: Record<string, string | null> };

export const MAX_LAYOUTS = 12;
export const layoutsKey = (path: string, id: string) => `coll:v1:${path}:${id}`;

const read = (k: string): string | null => { try { return window.localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string | null) => {
  try { if (v === null) window.localStorage.removeItem(k); else window.localStorage.setItem(k, v); } catch { /* private window */ }
};

export function loadLayouts(key: string): TableLayout[] {
  try {
    const v = JSON.parse(read(key) || "[]");
    if (!Array.isArray(v)) return [];
    return v.filter((x) => x && typeof x.name === "string" && x.data && typeof x.data === "object")
      .map((x) => ({ name: String(x.name), at: String(x.at ?? ""), data: x.data as Record<string, string | null> }));
  } catch { return []; }
}

/** the current values of `keys` (null = the tool has nothing saved: «as the page made it») */
export function snapshot(keys: string[]): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const k of keys) out[k] = read(k);
  return out;
}

/** saves the table as it is now under `name` (a layout with the same name is replaced); returns the new list */
export function saveLayout(key: string, name: string, keys: string[], now = new Date()): TableLayout[] {
  const clean = name.replace(/\s+/g, " ").trim().slice(0, 40);
  if (!clean) return loadLayouts(key);
  const list = loadLayouts(key).filter((l) => l.name !== clean);
  const next = [...list, { name: clean, at: now.toISOString(), data: snapshot(keys) }].slice(-MAX_LAYOUTS);
  write(key, JSON.stringify(next));
  return next;
}

export function deleteLayout(key: string, name: string): TableLayout[] {
  const next = loadLayouts(key).filter((l) => l.name !== name);
  write(key, next.length ? JSON.stringify(next) : null);
  return next;
}

/**
 * writes a layout back; a key the layout does not know (a tool added after it was saved) goes back to the page's own
 * look. Returns the keys that changed, for the tools to read them again.
 */
export function applyLayout(layout: TableLayout, keys: string[]): string[] {
  const changed: string[] = [];
  for (const k of keys) {
    const v = Object.prototype.hasOwnProperty.call(layout.data, k) ? layout.data[k] : null;
    if (read(k) !== v) { write(k, v); changed.push(k); }
  }
  return changed;
}

/** the layout that matches the table right now, if any (shown as the chosen one) */
export function currentLayout(list: TableLayout[], keys: string[]): string | null {
  const now = snapshot(keys);
  const hit = list.find((l) => keys.every((k) => (Object.prototype.hasOwnProperty.call(l.data, k) ? l.data[k] : null) === now[k]));
  return hit ? hit.name : null;
}
