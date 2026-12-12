/**
 * The provisional count settlements waiting for the owner (0376) — one card each with «تأكيد نهائي» / «تعديل الجرد».
 * Used by the side tab (every page) and by «صندوق الوارد».
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Check, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatEGP } from "@/lib/format";
import { confirmAlert } from "@/components/ConfirmDialog";
import { confirmProvisional, provisionalNet, reopenDoneText, reopenProvisional, reopenWarning, waitedText, type ProvisionalCount } from "@/lib/countProvisional";

export function ProvisionalCountCards({ rows, onChanged, compact }: { rows: ProvisionalCount[]; onChanged: () => void; compact?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!rows.length) return <div className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground" data-testid="prov-empty">لا توجد تسويات مؤقتة تنتظر قرارك.</div>;

  const confirm = async (p: ProvisionalCount) => {
    if (!(await confirmAlert({ title: `تأكيد نهائي — جرد ${p.branch}`, description: "تبقى الكميات وفروقات الجرد كما سُجّلت، وتخرج التسوية من قائمة الانتظار. لا يتغير شيء آخر.", confirmLabel: "تأكيد نهائي", cancelLabel: "رجوع" }))) return;
    setBusy(p.id);
    try { await confirmProvisional(p.id); toast.success(`تم التأكيد النهائي لتسوية ${p.branch}`); onChanged(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(null); }
  };
  const reopen = async (p: ProvisionalCount) => {
    if (!(await confirmAlert({ title: `تعديل جرد ${p.branch}`, description: reopenWarning(p), confirmLabel: "رجّع التسوية وافتح الجرد", cancelLabel: "رجوع", tone: "warning" }))) return;
    setBusy(p.id);
    try { const r = await reopenProvisional(p.id, "تعديل الجرد بعد تسوية مؤقتة"); toast.success(reopenDoneText(r), { duration: 9000 }); onChanged(); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(null); }
  };

  return (
    <div className="space-y-3" data-testid="prov-cards">
      {rows.map((p) => {
        const net = provisionalNet(p);
        return (
          <div key={p.id} className="rounded-xl border bg-card p-3 text-sm shadow-sm" data-testid={`prov-card-${p.id}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-bold leading-6">جرد {p.branch}</div>
                <div className="text-xs text-muted-foreground">تسوية مؤقتة · {waitedText(p.provisional_at)}</div>
              </div>
              <span className="shrink-0 rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-bold text-warning">تنتظر قرارك</span>
            </div>
            <div className={`mt-2 grid gap-2 text-center text-xs ${compact ? "grid-cols-2" : "grid-cols-4"}`}>
              <div className="rounded-lg bg-muted/50 p-2"><div className="text-muted-foreground">الأصناف</div><div className="font-bold tabular-nums">{p.items}</div></div>
              <div className="rounded-lg bg-muted/50 p-2"><div className="text-muted-foreground">الصافي على الربح</div>
                <div className={`font-bold tabular-nums ${net < 0 ? "text-destructive" : "text-success"}`} dir="ltr">{net < 0 ? "−" : "+"}{formatEGP(Math.abs(net))}</div></div>
              <div className="rounded-lg bg-muted/50 p-2"><div className="text-muted-foreground">العجز</div><div className="font-semibold tabular-nums text-destructive" dir="ltr">−{formatEGP(p.shortage)}</div></div>
              <div className="rounded-lg bg-muted/50 p-2"><div className="text-muted-foreground">الزيادة</div><div className="font-semibold tabular-nums text-success" dir="ltr">+{formatEGP(p.surplus)}</div></div>
            </div>
            {p.sold_after > 0 && <div className="mt-2 rounded-md border border-warning/40 bg-warning/10 px-2 py-1 text-[11px] leading-5">{p.sold_after} صنف بِيع منه بعد التسوية — «تعديل الجرد» قد يجعل رصيده بالسالب.</div>}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button size="sm" className="h-9 gap-1" disabled={busy === p.id} onClick={() => confirm(p)} data-testid={`prov-confirm-${p.id}`}><Check className="h-4 w-4" /> تأكيد نهائي</Button>
              <Button size="sm" variant="outline" className="h-9 gap-1" disabled={busy === p.id} onClick={() => reopen(p)} data-testid={`prov-reopen-${p.id}`}><Pencil className="h-4 w-4" /> تعديل الجرد</Button>
              <Link to={`/branch/${p.branch_id}/inventory-count/${p.id}/report`} className="mr-auto text-xs text-primary hover:underline">تقرير الجرد</Link>
            </div>
          </div>
        );
      })}
    </div>
  );
}
