import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Scale } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CancelDiffButton } from "@/components/shifts/CancelDiffButton";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { FormShell, ShellField, EffectBox, EffectLine } from "@/components/forms/FormShell";
import { formatEGP, formatDateTime } from "@/lib/format";
import { closingSettleChoices, closingSettleText, fetchClosingDiff, settleClosingDiff,
  type ClosingDiff, type ClosingKind, type ClosingTarget } from "@/lib/shiftClosingDiff";

/**
 * 0342: a shift's CLOSING difference. It waits for the owner («مستني قرار المالك»); he puts it on the cashier
 * (advance / penalty — only then it reaches the employee's file) or on the company. An overage is the company's income.
 */
export function ShiftClosingDiffPanel({ shiftId, owner = false, onChange }: { shiftId: string; owner?: boolean; onChange?: () => void }) {
  const [d, setD] = useState<ClosingDiff | null>(null);
  const [open, setOpen] = useState(false);
  const load = async () => { try { setD(await fetchClosingDiff(shiftId)); } catch (e: any) { toast.error(e.message); } };
  useEffect(() => { load(); }, [shiftId]);
  if (!d) return <div className="flex justify-center p-4"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>;
  const waiting = d.state === "open";
  const word = d.variance < 0 ? "عجز" : "زيادة";
  return (
    <div className={`rounded-lg border p-3 ${waiting ? "border-destructive/40 bg-destructive/5" : "border-success/40 bg-success/5"}`} data-testid="shift-closing-diff">
      <div className="flex items-start gap-2">
        {waiting ? <AlertTriangle className="w-5 h-5 text-destructive shrink-0 mt-0.5" /> : <CheckCircle2 className="w-5 h-5 text-success shrink-0 mt-0.5" />}
        <div className="flex-1 text-sm space-y-1">
          <div className="font-bold">
            {waiting ? <>{word} عند قفل الوردية: <span className="tabular-nums">{formatEGP(Math.abs(d.variance))}</span> — بانتظار قرار المالك</>
              : d.state === "cancelled" ? <>أُلغي فرق القفل بقرار المالك — بلا أي حركة أموال</>
              : <>تم البت في فرق القفل: {closingSettleText(d.settlement)}</>}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div><div className="text-muted-foreground">أمين الصندوق</div><div className="font-semibold">{d.cashier.name ?? "—"}</div></div>
            <div><div className="text-muted-foreground">المتوقع في الدرج</div><div className="font-semibold tabular-nums">{formatEGP(d.expected)}</div></div>
            <div><div className="text-muted-foreground">المعدود</div><div className="font-semibold tabular-nums">{formatEGP(d.counted)}</div></div>
            <div><div className="text-muted-foreground">قُفلت</div><div className="font-semibold">{d.closed_at ? formatDateTime(d.closed_at) : "—"}</div></div>
          </div>
          {d.taken_over_by && <div className="text-xs text-muted-foreground">عدّ الدرج {d.taken_over_by} عند استلام الوردية.</div>}
          {!waiting ? null : <div className="text-xs text-muted-foreground">لا يظهر في ملف الموظف إلا إذا سجّله المالك عليه.</div>}
        </div>
        {owner && waiting && (
          <div className="flex flex-col gap-1.5">
            <Button size="sm" onClick={() => setOpen(true)} data-testid="closing-decide">قرار المالك</Button>
            <CancelDiffButton shiftId={d.id} moment="closing" onDone={() => { load(); onChange?.(); }} />
          </div>
        )}
      </div>
      {owner && <ClosingSettleDialog open={open} onOpenChange={setOpen} d={d} onDone={(n) => { setD(n); onChange?.(); }} />}
    </div>
  );
}

function ClosingSettleDialog({ open, onOpenChange, d, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; d: ClosingDiff; onDone: (d: ClosingDiff) => void }) {
  const amount = Math.abs(d.variance);
  const choices = closingSettleChoices(d);
  const [target, setTarget] = useState<ClosingTarget | null>(null);
  const [kind, setKind] = useState<ClosingKind>("advance");
  const [monthly, setMonthly] = useState(String(amount));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setTarget(d.variance > 0 ? "company" : null); setKind("advance"); setMonthly(String(amount)); setNote(""); } }, [open]);
  const onCashier = target === "cashier";
  const m = Number(monthly);
  const problem = !target ? "اختر على من يُحمَّل الفرق"
    : onCashier && kind === "advance" && !(m > 0 && m <= amount) ? "القسط الشهري بين 1 والمبلغ كله" : null;

  const save = async () => {
    if (problem) return toast.error(problem);
    setBusy(true);
    try {
      const next = await settleClosingDiff(d.id, target!, onCashier ? kind : null, onCashier && kind === "advance" ? m : null, note.trim() || null);
      toast.success(closingSettleText(next.settlement));
      onDone(next); onOpenChange(false);
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };

  return (
    <FormShell open={open} onOpenChange={onOpenChange} icon={<Scale className="w-5 h-5" />} tone={d.variance < 0 ? "warning" : "success"}
      title={`قرار المالك: ${d.variance < 0 ? "عجز" : "زيادة"} ${formatEGP(amount)}`} subtitle={`وردية ${d.cashier.name ?? "—"} — ${d.branch_name ?? ""}`}
      chips={[{ label: "المتوقع", value: formatEGP(d.expected) }, { label: "المعدود", value: formatEGP(d.counted) }]}
      primaryLabel="تأكيد القرار" onPrimary={save} busy={busy} problem={problem} primaryTestId="closing-save" testId="closing-dialog"
      review={{ rows: [{ label: "على من", value: target === "cashier" ? `على أمين الصندوق ${d.cashier.name ?? ""}${kind === "advance" ? ` — سلفة تُخصم ${formatEGP(m)} شهريًا` : ""}` : "على الشركة" },
        { label: "ملاحظة", value: note.trim() }], amount }}>
      <ShellField label="على من يُحمَّل؟">
        <div role="radiogroup" aria-label="على من" className="space-y-1.5">
          {choices.map((c) => (
            <label key={c.target} className={`flex items-center gap-2 rounded-lg border p-2.5 text-sm ${c.disabled ? "opacity-50" : "cursor-pointer"} ${target === c.target ? "border-primary bg-primary/5" : ""}`}>
              <input type="radio" name="closing-target" disabled={c.disabled} checked={target === c.target} onChange={() => setTarget(c.target)} />{c.label}
            </label>
          ))}
        </div>
      </ShellField>
      {onCashier && (
        <ShellField label="طريقة التحميل" hint="هذا فقط ما يظهر في ملف الموظف «عجز في الورديات».">
          <div role="radiogroup" aria-label="طريقة التحميل" className="space-y-1.5 rounded-lg bg-muted/40 p-2.5 text-sm">
            <label className="flex items-center gap-2 cursor-pointer"><input type="radio" name="closing-kind" checked={kind === "advance"} onChange={() => setKind("advance")} />سلفة عليه تُخصم من مرتبه</label>
            {kind === "advance" && (
              <div className="pr-6"><Input aria-label="يُخصم كل شهر" type="number" min={1} max={amount} value={monthly} onChange={(e) => setMonthly(e.target.value)} className="h-9 w-40" /></div>
            )}
            <label className="flex items-center gap-2 cursor-pointer"><input type="radio" name="closing-kind" checked={kind === "penalty"} onChange={() => setKind("penalty")} />جزاء يُخصم مرة واحدة من مرتب الشهر</label>
          </div>
        </ShellField>
      )}
      <ShellField label="ملاحظة (اختياري)"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} aria-label="ملاحظة المالك" /></ShellField>
      {target && (
        <EffectBox note="يُصحَّح رصيد الدرج في الدفاتر ليطابق المبلغ المعدود، ولا يدخل في حركة الوردية التالية.">
          {d.variance > 0 ? <EffectLine label="إيراد للشركة" before={formatEGP(amount)} />
            : target === "company" ? <EffectLine label="مصروف على الشركة" before={formatEGP(amount)} />
            : kind === "advance" ? <EffectLine label={`سلفة على ${d.cashier.name ?? "—"}`} before={formatEGP(amount)} after={`${formatEGP(m || 0)} شهرياً`} />
            : <EffectLine label={`جزاء على ${d.cashier.name ?? "—"}`} before={formatEGP(amount)} />}
        </EffectBox>
      )}
    </FormShell>
  );
}
