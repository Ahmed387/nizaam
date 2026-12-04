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
