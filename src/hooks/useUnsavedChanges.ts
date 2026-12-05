import { useCallback, useEffect, useRef, useState } from "react";
import { registerLeaveGuard, snapshotOf } from "@/lib/leaveGuard";

/**
 * «هل تريد مغادرة الصفحة؟» for a screen with unsaved data (owner 2026-12-05). The listeners themselves live in
 * src/lib/leaveGuard.ts (installed once in main.tsx): links, the browser's back / forward, «رجوع», closing the tab.
 *
 *   const { markClean } = useUnsavedChanges(items.length > 0, "لديك فاتورة بيع غير محفوظة…");
 *   // after a successful save, before navigating:
 *   markClean();
 */
export function useUnsavedChanges(isDirty: boolean, message: string) {
  const dirtyRef = useRef(isDirty);
  dirtyRef.current = isDirty;
  const handle = useRef<ReturnType<typeof registerLeaveGuard> | null>(null);
  const wasDirty = useRef(isDirty);

  useEffect(() => {
    handle.current = registerLeaveGuard(() => dirtyRef.current, message);
    return () => { handle.current?.unregister(); handle.current = null; };
  }, [message]);

  // a new change after «المغادرة دون حفظ» / a save asks again (the guard was released, not removed)
  useEffect(() => {
    if (isDirty && !wasDirty.current) handle.current?.arm();
    wasDirty.current = isDirty;
  }, [isDirty]);

  const markClean = useCallback(() => { handle.current?.release(); }, []);
  return { markClean };
}

/**
 * An edit screen opens with the document already filled in: it is «dirty» only once its values differ from what was
 * loaded. `ready` = the document finished loading (the first value seen then is the baseline).
 */
export function useDirtySnapshot(value: unknown, ready: boolean): boolean {
  const [base, setBase] = useState<string | null>(null);
  const now = snapshotOf(value);
  useEffect(() => { if (ready && base === null) setBase(now); }, [ready, base, now]);
  return ready && base !== null && now !== base;
}

/** a form's value for comparing: keys whose value is empty ("", null, undefined) count as not filled */
export function formSnapshot(v: unknown): string {
  const norm = (x: any): any => {
    if (Array.isArray(x)) return x.map(norm);
    if (x instanceof Set) return [...x].map(String).sort();
    if (x && typeof x === "object" && !(x instanceof Date) && !(typeof File !== "undefined" && x instanceof File)) {
      const out: Record<string, any> = {};
      for (const k of Object.keys(x).sort()) {
        const n = norm(x[k]);
        if (n === "" || n === null || n === undefined) continue;
        out[k] = n;
      }
      return out;
    }
    if (typeof File !== "undefined" && x instanceof File) return `file:${x.name}:${x.size}`;
    return x;
  };
  return JSON.stringify(norm(v) ?? null);
}

/**
 * «هل تريد مغادرة الصفحة؟» for a page form that saves and STAYS (settings, opening balances, profile…) — owner
 * 2026-12-05 «كل الشاشات الانشائية او التعديل او اي شئ فيه ملئ بيانات». The value seen when `ready` turns true is the
 * baseline (again after every reload: ready false → true); the page is «dirty» while the value differs from it.
 * After a save that does not reload, call `markSaved()` (the current value becomes the baseline).
 */
export function useFormGuard(value: unknown, ready: boolean, message = "توجد بيانات لم تُحفظ — إذا غادرت الصفحة ستضيع.") {
  const now = formSnapshot(value);
  const nowRef = useRef(now);
  nowRef.current = now;
  const [base, setBase] = useState<string | null>(null);
  useEffect(() => {
    if (!ready) { if (base !== null) setBase(null); return; }
    if (base === null) setBase(now);
  }, [ready, base, now]);
  const dirty = ready && base !== null && now !== base;
  const { markClean } = useUnsavedChanges(dirty, message);
  const markSaved = useCallback(() => { setBase(nowRef.current); markClean(); }, [markClean]);
  return { dirty, markSaved };
}
