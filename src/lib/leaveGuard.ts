/**
 * «هل تريد مغادرة الصفحة؟» (owner 2026-12-05, like Zoho's «Leave this page?» but in Arabic, on every entry / edit screen).
 * A screen with unsaved data registers a guard (`useUnsavedChanges`); while any guard is dirty, leaving asks first:
 *  - a link (<a>, React Router <Link>, the sidebar, the open-document tabs) — capture-phase click;
 *  - the browser's back / forward and `navigate(-1)` (the header «رجوع») — popstate is swallowed BEFORE React Router sees
 *    it, the address is put back, and only «المغادرة دون حفظ» repeats the move;
 *  - closing the tab / refresh — the browser's own question (`beforeunload`, its text cannot be changed);
 *  - programmatic moves of the shell (header «رجوع» to a fixed page, notifications, global search, shift bar) call
 *    `confirmLeave()` first.
 * Saving the document releases the guard (`markClean`) so the move after a save never asks.
 * Installed once in main.tsx BEFORE the app renders, so its popstate listener runs before React Router's.
 */
import { confirmAlert } from "@/components/ConfirmDialog";

export const LEAVE_TITLE = "هل تريد مغادرة الصفحة؟";
export const LEAVE_DEFAULT = "توجد بيانات لم تُحفظ — إذا غادرت الصفحة ستضيع.";
export const LEAVE_STAY = "البقاء في الصفحة";
export const LEAVE_GO = "المغادرة دون حفظ";

type Guard = { id: number; isDirty: () => boolean; message: string; released: boolean };
const guards = new Map<number, Guard>();
let nextId = 1;
let asking: Promise<boolean> | null = null;

export function registerLeaveGuard(isDirty: () => boolean, message: string): { release: () => void; unregister: () => void; arm: () => void } {
  const g: Guard = { id: nextId++, isDirty, message, released: false };
  guards.set(g.id, g);
  return { release: () => { g.released = true; }, arm: () => { g.released = false; }, unregister: () => { guards.delete(g.id); } };
}

/** the guard that blocks leaving now (null = free to go) */
export function blockingGuard(): Guard | null {
  for (const g of guards.values()) if (!g.released && g.isDirty()) return g;
  return null;
}
export const leaveBlocked = () => blockingGuard() !== null;

/** stop asking for the guards that are up now (the person chose to leave) */
function releaseAll() { for (const g of guards.values()) g.released = true; }

/** the question itself — one at a time */
export function askLeave(message?: string): Promise<boolean> {
  if (asking) return asking;
  asking = confirmAlert({ title: LEAVE_TITLE, description: message || LEAVE_DEFAULT, confirmLabel: LEAVE_GO, cancelLabel: LEAVE_STAY, tone: "warning" })
    .finally(() => { asking = null; });
  return asking;
}

/** for a programmatic move: true = go on (nothing unsaved, or the person chose to leave) */
export async function confirmLeave(): Promise<boolean> {
  const g = blockingGuard();
  if (!g) return true;
  const ok = await askLeave(g.message);
  if (ok) releaseAll();
  return ok;
}

let installed = false;
export function installLeaveGuard(win: Window = window) {
  if (installed) return;
  installed = true;
  const h = win.history;
  let curIdx: number = typeof h.state?.idx === "number" ? h.state.idx : 0;
  let restoring = false;
  let leaving = false;
  for (const k of ["pushState", "replaceState"] as const) {
    const orig = h[k].bind(h);
    (h as any)[k] = (...args: Parameters<History["pushState"]>) => {
      orig(...args);
      if (typeof h.state?.idx === "number") curIdx = h.state.idx;
    };
  }

  // back / forward — before React Router's own listener
  win.addEventListener("popstate", (e) => {
    const newIdx: number | null = typeof h.state?.idx === "number" ? h.state.idx : null;
    if (restoring) { restoring = false; e.stopImmediatePropagation(); return; }
    if (leaving || !leaveBlocked()) { leaving = false; if (newIdx !== null) curIdx = newIdx; return; }
    e.stopImmediatePropagation();
    const delta = newIdx !== null && newIdx !== curIdx ? newIdx - curIdx : -1;
    restoring = true;
    h.go(-delta);                                   // the address goes back to the screen
    const g = blockingGuard();
    void askLeave(g?.message).then((ok) => {
      if (!ok) return;
      releaseAll();
      leaving = true;
      h.go(delta);                                  // the move the person asked for
    });
  });

  // links
  win.document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const g = blockingGuard();
    if (!g) return;
    const anchor = (e.target as HTMLElement | null)?.closest?.("a") as HTMLAnchorElement | null;
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (!href || href.startsWith("#") || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
    const url = new URL(anchor.href, win.location.origin);
    if (url.origin !== win.location.origin) return;
    if (url.pathname === win.location.pathname && url.search === win.location.search) return;
    e.preventDefault();
    e.stopPropagation();
    void askLeave(g.message).then((ok) => {
      if (!ok) return;
      releaseAll();
      anchor.click();
    });
  }, true);

  // closing the tab / refresh: the browser asks in its own words
  win.addEventListener("beforeunload", (e) => {
    if (!leaveBlocked()) return;
    e.preventDefault();
    e.returnValue = LEAVE_DEFAULT;
    return LEAVE_DEFAULT;
  });
}

/** stable JSON of a form's values: key order does not matter, `undefined` = missing */
export function snapshotOf(v: unknown): string {
  const norm = (x: any): any => {
    if (Array.isArray(x)) return x.map(norm);
    if (x && typeof x === "object" && !(x instanceof Date)) return Object.fromEntries(Object.keys(x).sort().map((k) => [k, norm(x[k])]));
    return x;
  };
  return JSON.stringify(norm(v) ?? null);
}

/** test only */
export function __resetLeaveGuards() { guards.clear(); asking = null; }
