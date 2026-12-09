import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { PermTable } from "@/components/PermTable";
import { fetchClosedRequests, type ClosedRequest } from "@/lib/shiftBlind";
import { shortDateTime, fullDateTime } from "@/lib/shiftRows";

/**
 * «الطلبات الملغاة» (0345, owner 2026-12-09): every request that was rejected, cancelled by the owner or expired
 * («انتهت المدة بدون رد») in the last 90 days — they leave the active list and are only seen here.
 */
export function ClosedRequests({ branchName }: { branchName?: string | null }) {
  const [rows, setRows] = useState<ClosedRequest[] | null>(null);
  const [kind, setKind] = useState("");
  useEffect(() => { fetchClosedRequests(90).then(setRows).catch((e) => { toast.error(e.message); setRows([]); }); }, []);
  const shown = useMemo(() => (rows ?? []).filter((r) => (!branchName || r.branch_name === branchName) && (!kind || r.kind === kind)), [rows, branchName, kind]);
  const kinds = useMemo(() => Array.from(new Map((rows ?? []).map((r) => [r.kind, r.kind_label])).entries()), [rows]);
  if (!rows) return <div className="flex justify-center p-8"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>;
  const tone = (o: string) => (o === "انتهت المدة" ? "bg-warning/15 text-warning-foreground" : o === "مرفوض" ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground");
  return (
    <div className="space-y-3" data-testid="closed-requests">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">آخر 90 يوماً — {shown.length} طلب</span>
        <select aria-label="نوع الطلب" value={kind} onChange={(e) => setKind(e.target.value)} className="h-8 rounded-md border border-input bg-background px-2 text-xs">
          <option value="">كل الأنواع</option>
          {kinds.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <PermTable className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr className="text-right whitespace-nowrap">
              <th className="p-2">النوع</th><th className="p-2">الفرع</th><th className="p-2">الطلب</th><th className="p-2">صاحب الطلب</th>
              <th className="p-2">تاريخ الطلب</th><th className="p-2 text-center">النتيجة</th><th className="p-2">السبب</th><th className="p-2">تاريخ القرار</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">لا توجد طلبات ملغاة</td></tr>}
            {shown.map((r) => (
              <tr key={r.kind + r.ref_id} className="border-t border-border whitespace-nowrap">
                <td className="p-2 font-semibold">{r.kind_label}</td>
                <td className="p-2">{r.branch_name ?? "—"}</td>
                <td className="p-2 max-w-[240px] truncate" title={r.title ?? ""}>{r.title || "—"}</td>
                <td className="p-2">{r.requested_by ?? "—"}</td>
                <td className="p-2 text-xs tabular-nums" title={fullDateTime(r.created_at)}>{shortDateTime(r.created_at)}</td>
                <td className="p-2 text-center"><span className={`rounded-full px-2 py-0.5 text-xs font-bold ${tone(r.outcome)}`}>{r.outcome}</span></td>
                <td className="p-2 max-w-[260px] truncate text-xs" title={r.reason ?? ""}>{r.reason ?? "—"}</td>
                <td className="p-2 text-xs tabular-nums" title={fullDateTime(r.decided_at)}>{shortDateTime(r.decided_at)}</td>
              </tr>
            ))}
          </tbody>
        </PermTable>
      </div>
    </div>
  );
}
