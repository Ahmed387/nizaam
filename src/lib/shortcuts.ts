/**
 * «صفحاتي المفضلة» in the side tab (migration 0377, owner 2026-12-12 «اختيار + ادوس عليه واضيف اللي عاوزة … لكل المستخدمين»):
 * every user keeps his own list of pages (the address with its tab), at most 8. The list lives on his account
 * (`my_shortcuts` …); the device keeps a copy, and is the only store while the server side is not there yet —
 * the first load after it arrives uploads what the device holds, so nothing is lost.
 */
import { supabase } from "@/integrations/supabase/client";
import { rpcErrorText } from "@/lib/rpcError";

export type Shortcut = { id: string; label: string; hint?: string | null; path: string };
export const MAX_SHORTCUTS = 8;

const key = (uid: string) => `shortcuts:v1:${uid}`;
const rpc = (name: string, args?: Record<string, unknown>) => (supabase.rpc as any)(name, args);

export function readLocal(uid: string): Shortcut[] {
  try {
    const v = JSON.parse(localStorage.getItem(key(uid)) || "[]");
    return Array.isArray(v) ? v.filter((s) => s && typeof s.path === "string" && typeof s.label === "string").slice(0, MAX_SHORTCUTS) : [];
  } catch { return []; }
}
function writeLocal(uid: string, list: Shortcut[]) { try { localStorage.setItem(key(uid), JSON.stringify(list)); } catch { /* private mode */ } }

/** params that belong to one moment, not to the page: never kept in a shortcut */
const TRANSIENT = ["perm_for", "perm_role", "perm_scope", "edit", "doc", "new"];
/** the address a shortcut keeps: the page with its tab / filter choice, without one-moment params */
export function shortcutPath(pathname: string, search = ""): string {
  const p = new URLSearchParams(search);
  TRANSIENT.forEach((k) => p.delete(k));
  const q = p.toString();
  return (pathname || "/") + (q ? `?${q}` : "");
}
/** only an address inside the app: never another site */
export const safePath = (path: string) => /^\/[^/\s][^\s]*$/.test(path) && path.length <= 300;

export function addProblem(list: Shortcut[], path: string): "exists" | "max" | "bad" | null {
  if (!safePath(path)) return "bad";
  if (list.some((s) => s.path === path)) return "exists";
  if (list.length >= MAX_SHORTCUTS) return "max";
  return null;
}

/** the page's own title as the user sees it, with the open tab when the address carries one */
export function pageLabel(doc: Document, search = ""): string {
  const clean = (t?: string | null) => (t || "").replace(/\s+/g, " ").trim();
  // a page without a heading (the sale screen) is named by its entry in the side menu
  const nav = Array.from(doc.querySelectorAll('a[aria-current="page"]')).map((a) => clean(a.textContent)).filter(Boolean).pop();
  const title = clean(doc.querySelector("main h1")?.textContent) || nav || clean(doc.title) || "صفحة";
  const p = new URLSearchParams(search);
  if (p.has("tab")) {
    const tab = clean(doc.querySelector("main [role=tab][data-state=active], main [role=tab][aria-selected=true]")?.textContent).replace(/\s*\(?\d+\)?$/, "");
    if (tab && tab !== title) return `${title} — ${tab}`.slice(0, 80);
  }
  return title.slice(0, 80);
}

export type ShortcutStore = { list: Shortcut[]; server: boolean };

export async function loadShortcuts(uid: string): Promise<ShortcutStore> {
  const local = readLocal(uid);
  const { data, error } = await rpc("my_shortcuts");
  if (error || !Array.isArray(data)) return { list: local, server: false };
  let list = data as Shortcut[];
  if (!list.length && local.length) {           // made before the server side arrived: upload them once
    for (const s of local) {
      const r = await rpc("my_shortcut_add", { p_label: s.label, p_path: s.path, p_hint: s.hint ?? null });
      if (!r.error && Array.isArray(r.data)) list = r.data as Shortcut[];
    }
  }
  writeLocal(uid, list);
  return { list, server: true };
}

export async function addShortcut(uid: string, store: ShortcutStore, s: Omit<Shortcut, "id">): Promise<Shortcut[]> {
  const why = addProblem(store.list, s.path);
  if (why === "exists") return store.list;
  if (why === "max") throw new Error(`الحد الأقصى ${MAX_SHORTCUTS} صفحات في المفضلة — احذف صفحة أولاً`);
  if (why === "bad") throw new Error("لا يمكن إضافة هذه الصفحة إلى المفضلة");
  let list: Shortcut[] = [...store.list, { ...s, id: `l-${Date.now()}` }];
  if (store.server) {
    const { data, error } = await rpc("my_shortcut_add", { p_label: s.label, p_path: s.path, p_hint: s.hint ?? null });
    if (error) throw new Error(rpcErrorText(error));
    if (Array.isArray(data)) list = data as Shortcut[];
  }
  writeLocal(uid, list);
  return list;
}

export async function removeShortcut(uid: string, store: ShortcutStore, id: string): Promise<Shortcut[]> {
  let list = store.list.filter((s) => s.id !== id);
  if (store.server && !id.startsWith("l-")) {
    const { data, error } = await rpc("my_shortcut_remove", { p_id: id });
    if (error) throw new Error(rpcErrorText(error));
    if (Array.isArray(data)) list = data as Shortcut[];
  }
  writeLocal(uid, list);
  return list;
}
