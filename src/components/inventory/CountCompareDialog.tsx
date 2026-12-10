import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeftRight } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { FormShell } from "@/components/forms/FormShell";
import { Checkbox } from "@/components/ui/checkbox";

/** «قارن مع جرد فرع آخر» — pick one or more branches; each shows its latest count. An approved count is not offered. */
export interface CompareCandidate {
  branch_id: string; branch_name: string; session_id: string | null; status: string | null; made_at: string | null;
  counted: number; total: number; selectable: boolean; reason: string | null;
}
const STATUS: Record<string, string> = { counting: "قيد العدّ", reviewing: "في المراجعة", pending_approval: "بانتظار الاعتماد", approved: "معتمد", cancelled: "ملغي" };
const when = (at: string | null) => !at ? "" : new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: "Africa/Cairo", day: "2-digit", month: "2-digit", hour: "numeric", minute: "2-digit" }).format(new Date(at));

export function CountCompareDialog({ open, onOpenChange, branchId, sessionId, branchName }: {
  open: boolean; onOpenChange: (v: boolean) => void; branchId: string; sessionId: string; branchName: string;
}) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<CompareCandidate[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => {
    if (!open) return;
    setRows(null); setPicked([]);
    (supabase.rpc as any)("count_compare_candidates", { p_session: sessionId }).then(({ data }: any) => setRows((data ?? []) as CompareCandidate[]));
  }, [open, sessionId]);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const go = () => navigate(`/branch/${branchId}/inventory-count/${sessionId}/compare?with=${picked.join(",")}`);
  return (
    <FormShell open={open} onOpenChange={onOpenChange} testId="count-compare-pick" icon={<ArrowLeftRight className="h-5 w-5" />} tone="info"
      title={`قارن جرد ${branchName} مع`} subtitle="اختر فرعًا أو أكثر — يُقارَن آخر جرد لكل فرع"
      primaryLabel={picked.length ? `قارن (${picked.length === 1 ? "فرع واحد" : `${picked.length} فروع`})` : "اختر فرعًا"}
      onPrimary={go} problem={picked.length ? null : "اختر فرعًا واحدًا على الأقل"} showProblem={false} backLabel="رجوع">
      <div className="space-y-2">
        {rows === null && <div className="text-sm text-muted-foreground">جارٍ التحميل…</div>}
        {rows?.map((r) => {
          const on = picked.includes(r.branch_id);
          return (
            <label key={r.branch_id} data-testid={`cc-branch-${r.branch_id}`}
              className={`flex items-start gap-3 rounded-xl border p-3 ${r.selectable ? "cursor-pointer" : "border-dashed opacity-60"} ${on ? "border-primary ring-1 ring-primary" : ""}`}>
              <Checkbox checked={on} disabled={!r.selectable} onCheckedChange={() => r.selectable && toggle(r.branch_id)} className="mt-1" />
              <div className="flex-1">
                <div className="font-semibold">{r.branch_name}</div>
                <div className="text-xs text-muted-foreground">
                  {r.session_id
                    ? <>جرد {when(r.made_at)} · {STATUS[r.status ?? ""] ?? r.status} · اتعدّ {r.counted} صنف من {r.total}</>
                    : "لا يوجد جرد"}
                  {r.reason && <span className="block text-warning">{r.reason}</span>}
                </div>
              </div>
            </label>
          );
        })}
      </div>
    </FormShell>
  );
}
