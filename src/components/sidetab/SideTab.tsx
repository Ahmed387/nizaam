/**
 * «اللسان الجانبي» (owner 2026-12-12, after the side tab of the bank's site in his video): a small handle on the left
 * edge of every page, with the number of things waiting; a click slides a panel out, another click hides it. It shows
 * only while something waits. Now: the provisional count settlements (0376), owner only.
 */
import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, ClipboardCheck } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { fetchProvisionalCounts, PROVISIONAL_EVENT, type ProvisionalCount } from "@/lib/countProvisional";
import { ProvisionalCountCards } from "./ProvisionalCountCards";

export function SideTab() {
  const { isOwner, user } = useAuth();
  const [rows, setRows] = useState<ProvisionalCount[]>([]);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => { if (isOwner && user) fetchProvisionalCounts().then(setRows).catch(() => setRows([])); }, [isOwner, user]);
  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 120_000);
    window.addEventListener(PROVISIONAL_EVENT, load);
    return () => { clearInterval(t); window.removeEventListener(PROVISIONAL_EVENT, load); };
  }, [load]);
  useEffect(() => { if (!rows.length) setOpen(false); }, [rows.length]);
  if (!isOwner || rows.length === 0) return null;

  // the handle rides on the panel's right side (like the bank's side tab): closed = only the handle on the edge
  return (
    <div dir="ltr" className="fixed left-0 top-1/2 z-40 flex -translate-y-1/2 items-center no-print" data-testid="side-tab" data-no-dirty="">
      {open && (
        <div dir="rtl" className="max-h-[80vh] w-[min(88vw,22rem)] overflow-y-auto rounded-r-2xl border border-l-0 bg-background p-3 shadow-2xl animate-in slide-in-from-left-6 duration-200" data-testid="side-tab-panel">
          <div className="mb-3 flex items-center gap-2 border-b pb-2">
            <ClipboardCheck className="h-5 w-5 shrink-0 text-warning" />
            <div className="font-bold leading-6">تسويات مؤقتة تنتظر قرارك</div>
            <span className="mr-auto rounded-full bg-destructive px-2 text-xs font-bold leading-5 text-destructive-foreground">{rows.length}</span>
          </div>
          <ProvisionalCountCards rows={rows} onChanged={load} compact />
        </div>
      )}
      <button type="button" onClick={() => setOpen((o) => !o)} data-testid="side-tab-handle"
        title={open ? "إخفاء" : `${rows.length} تسوية مؤقتة تنتظر قرارك`} aria-expanded={open}
        className="flex h-24 w-6 flex-col items-center justify-center gap-1.5 rounded-r-xl bg-warning text-warning-foreground shadow-lg transition-colors hover:brightness-95">
        <span className="min-w-[18px] rounded-full bg-destructive px-1 text-center text-[11px] font-bold leading-[18px] text-destructive-foreground" data-testid="side-tab-count">{rows.length}</span>
        <ClipboardCheck className="h-4 w-4" />
        {open ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
      </button>
    </div>
  );
}
