import { useEffect, useState } from "react";
import { Clock, CheckCircle2, XCircle, AlertTriangle } from "lucide-react";
import { formatEGP } from "@/lib/format";
import { shortDateTime } from "@/lib/shiftRows";
import { answerText, answerTone, fetchShiftPending, pendingTitle, type PendingItems } from "@/lib/shiftDrawer";
import { cn } from "@/lib/utils";

/**
 * «طلبات وتحويلات منتظرة» + «اتردّ عليها» (0368, owner 2026-12-11): what the person sent and is still waiting,
 * shown apart — never part of the open shift's drawer — and, on the next opening, who accepted / rejected what.
 */
export function ShiftPendingCard({ branchId, shiftId, show = "both" }: { branchId: string; shiftId?: string | null; show?: "both" | "pending" | "answered" }) {
  const [d, setD] = useState<PendingItems | null>(null);
  useEffect(() => {
    let live = true;
    fetchShiftPending(branchId, shiftId).then((x) => { if (live) setD(x); }).catch(() => { if (live) setD({ since: null, pending: [], answered: [] }); });
    return () => { live = false; };
  }, [branchId, shiftId]);
  if (!d) return null;
  const pending = show === "answered" ? [] : d.pending;
  const answered = show === "pending" ? [] : d.answered;
  if (!pending.length && !answered.length) return null;
  return (
    <div className="space-y-3" data-testid="shift-pending">
      {answered.length > 0 && (
        <div className="rounded-lg border p-3 space-y-2" data-testid="shift-answered">
          <div className="font-bold text-sm">الرد على طلباتك وتحويلاتك</div>
          {answered.map((p, i) => {
            const tone = answerTone(p);
            const Icon = tone === "bad" ? XCircle : tone === "warn" ? AlertTriangle : CheckCircle2;
            return (
              <div key={i} className="flex items-start gap-2 text-sm border-b last:border-0 pb-2 last:pb-0">
                <Icon className={cn("h-4 w-4 mt-0.5 shrink-0", tone === "bad" ? "text-destructive" : tone === "warn" ? "text-warning" : "text-success")} />
                <div className="min-w-0">
                  <div className="font-medium">{pendingTitle(p, formatEGP)}</div>
                  <div className={cn("text-xs", tone === "bad" ? "text-destructive" : "text-muted-foreground")}>{answerText(p, formatEGP)} — {shortDateTime(p.at)}</div>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {pending.length > 0 && (
        <div className="rounded-lg border border-warning/40 bg-warning/5 p-3 space-y-2" data-testid="shift-waiting">
          <div className="font-bold text-sm flex items-center gap-2"><Clock className="h-4 w-4 text-warning" />في انتظار الرد — خارج حساب الوردية</div>
          {pending.map((p, i) => (
            <div key={i} className="flex items-center justify-between gap-3 text-sm">
              <span>{pendingTitle(p, formatEGP)}{p.by ? <span className="text-xs text-muted-foreground"> — {p.by}</span> : null}</span>
              <span className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">{shortDateTime(p.at)}</span>
            </div>
          ))}
          <div className="text-[11px] text-muted-foreground">عند الرد عليها تظهر لك عند فتح الوردية التالية: من وافق ومن رفض.</div>
        </div>
      )}
    </div>
  );
}
