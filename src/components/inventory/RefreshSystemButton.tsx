// «تحديث بالحالي» (migration 0373, owner «طبق» 2026-12-12): a count that is not approved yet takes its branch's CURRENT
// stock into the «النظام» column — that branch only. The counted numbers never change, nothing moves in stock or money
// (approval does). First the list of every item that changes (before → after, the new difference), then the save.
import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { FormShell } from "@/components/forms/FormShell";
import { rpcErrorText } from "@/lib/rpcError";
import { toast } from "sonner";

interface Change { id: string; code: string | null; name: string; before: number; after: number; actual: number | null }
interface Preview { changes: Change[]; count: number; refreshed_at: string | null; refreshed_by: string | null }
const when = (at: string | null) => (!at ? "" : new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: "Africa/Cairo", day: "2-digit", month: "2-digit", hour: "numeric", minute: "2-digit" }).format(new Date(at)));

export function RefreshSystemButton({ sessionId, branchName, onDone, small }: { sessionId: string; branchName: string; onDone?: () => void; small?: boolean }) {
  const [pv, setPv] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    const { data, error } = await (supabase.rpc as any)("count_refresh_system", { p_session: sessionId, p_apply: false });
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error, "تحديث بالحالي"));
    setPv(data as Preview);
  };
  const save = async () => {
    setBusy(true);
    const { data, error } = await (supabase.rpc as any)("count_refresh_system", { p_session: sessionId, p_apply: true });
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error, "تحديث بالحالي"));
    toast.success(`تم تحديث «النظام» في جرد ${branchName}: ${(data as any)?.count ?? 0} صنف`);
    setPv(null); onDone?.();
  };
  const diff = (c: Change) => (c.actual === null ? "لم يُعد" : `${c.actual - c.before > 0 ? "+" : ""}${c.actual - c.before} ← ${c.actual - c.after > 0 ? "+" : ""}${c.actual - c.after}`);
  return (
    <>
      <Button variant="outline" size={small ? "sm" : "default"} onClick={open} disabled={busy} className={`gap-1.5 ${small ? "h-7 px-2 text-xs" : ""}`}
        data-testid={`count-refresh-${sessionId}`} title={`يضع الرصيد الحالي لجرد ${branchName} في عمود «النظام» — المعدود لا يتغير`}>
        <RefreshCw className={small ? "h-3.5 w-3.5" : "h-4 w-4"} /> تحديث بالحالي
      </Button>
      {pv && (
        <FormShell open onOpenChange={(v) => !v && setPv(null)} testId="count-refresh" wide tone="info" icon={<RefreshCw className="h-5 w-5" />}
          title={`تحديث بالحالي — جرد ${branchName}`}
          subtitle={pv.refreshed_at ? `آخر تحديث بالحالي: ${when(pv.refreshed_at)}${pv.refreshed_by ? ` — بواسطة ${pv.refreshed_by}` : ""}` : undefined}
          description="يضع الرصيد الحالي لكل صنف في عمود «النظام» لهذا الفرع فقط. المعدود لا يتغير، ولا يتحرك مخزن ولا أموال قبل الاعتماد. استخدمه لو العدّ يمثّل الوضع الآن؛ لو حصل بيع أو شراء بعد العدّ سيظهر الفرق مختلفًا."
          chips={[{ label: "أصناف تتغير", value: pv.count }]}
          primaryLabel="حدّث «النظام»" primaryTestId="count-refresh-save" onPrimary={save} busy={busy}
          problem={pv.count ? null : "لا يوجد صنف تغيّر رصيده — الجرد مطابق للرصيد الحالي"}
          review={{ rows: [{ label: "الفرع", value: branchName }], effects: pv.changes.slice(0, 12).map((c) => ({ label: `${c.code ?? ""} ${c.name}`.trim(), before: c.before, after: c.after })),
            amount: `${pv.count} صنف` }}>
          <div className="max-h-[50vh] overflow-y-auto rounded-lg border" data-testid="count-refresh-list">
            <table className="w-full text-sm" data-no-resize>
              <thead className="bg-muted/50 text-xs text-muted-foreground"><tr>
                <th className="p-2 text-start">الكود</th><th className="p-2 text-start">الصنف</th><th className="p-2">النظام قبل ← بعد</th><th className="p-2">المعدود</th><th className="p-2">الفرق قبل ← بعد</th>
              </tr></thead>
              <tbody>{pv.changes.map((c) => (
                <tr key={c.id} className="border-t">
                  <td className="p-2 tabular-nums">{c.code}</td><td className="max-w-[240px] truncate p-2" title={c.name}>{c.name}</td>
                  <td className="p-2 text-center tabular-nums">{c.before} ← <b>{c.after}</b></td>
                  <td className="p-2 text-center tabular-nums">{c.actual ?? "—"}</td>
                  <td className="p-2 text-center tabular-nums" dir="ltr">{diff(c)}</td>
                </tr>))}
              </tbody>
            </table>
          </div>
        </FormShell>
      )}
    </>
  );
}
