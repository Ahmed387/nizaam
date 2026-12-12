import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertTriangle, CheckCircle2, Loader2, FileText } from "lucide-react";
import { CancelDiffButton } from "@/components/shifts/CancelDiffButton";
import { toast } from "sonner";
import { formatEGP, formatDateTime } from "@/lib/format";
import { fetchShiftDiff, linkShiftFix, settleShiftDiff, reasonLabel, settleChoices, settleText, diffWord, hasDiff,
  type ShiftDiff, type SettleTarget, type SettleKind, type DiffRow } from "@/lib/shiftOpeningDiff";

/**
 * 0316: the opening difference of one shift. The cashier ticks the documents he recorded for before the shift
 * (`link_shift_opening_fix`); the owner decides what is left (`settle_shift_opening`).
 */
export function ShiftDiffPanel({ shiftId, owner = false, onChange }: { shiftId: string; owner?: boolean; onChange?: () => void }) {
  const [d, setD] = useState<ShiftDiff | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [settleOpen, setSettleOpen] = useState(false);

  const load = async () => { try { setD(await fetchShiftDiff(shiftId)); } catch (e: any) { toast.error(e.message); } };
  useEffect(() => { load(); }, [shiftId]);

  const tick = async (r: DiffRow, link: boolean) => {
    setBusy(r.treasury_id);
    try {
      const next = await linkShiftFix(shiftId, r.treasury_id, link);
      setD(next);
      if (next.state === "fixed") toast.success("أصبحت العهدة مطابقة — لا يوجد فرق");
      onChange?.();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(null); }
  };

  if (!d) return <div className="flex justify-center p-4"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>;
  const b = d.branch_id;
  const open = d.state === "open" || d.state === "fixed";
  const canTick = open && d.status === "open";
  const fixes = d.linked.filter((x) => x.kind === "fix");

  return (
    <div className="space-y-3" data-testid="shift-diff-panel">
      <div className={`rounded-lg border p-3 ${d.state === "open" ? "border-destructive/40 bg-destructive/5" : "border-success/40 bg-success/5"}`}>
        <div className="flex items-start gap-2">
          {d.state === "open" ? <AlertTriangle className="w-5 h-5 text-destructive shrink-0 mt-0.5" /> : <CheckCircle2 className="w-5 h-5 text-success shrink-0 mt-0.5" />}
          <div className="flex-1 text-sm space-y-1">
            <div className="font-bold">
              {d.state === "open" && <>فرق عهدة مفتوح: {diffWord(d.remaining)} <span className="tabular-nums">{formatEGP(Math.abs(d.remaining))}</span></>}
              {d.state === "fixed" && "تم تصحيح الفرق بالمستندات — العهدة مطابقة"}
              {d.state === "settled" && "تم البت في الفرق: " + settleText(d.settlement)}
              {d.state === "cancelled" && (d.settlement?.merged ? "دخل الفرق في فرق قفل الوردية — قرار واحد عند القفل" : "سجّل المالك أن الرقم كُتب خطأ — الدرج على رقم النظام، بلا أي حركة أموال")}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div><div className="text-muted-foreground">المتوقع في الدرج</div><div className="font-semibold tabular-nums">{formatEGP(d.expected)}</div></div>
              <div><div className="text-muted-foreground">المعدود</div><div className="font-semibold tabular-nums">{formatEGP(d.reported)}</div></div>
              <div><div className="text-muted-foreground">مستندات سُجِّلت</div><div className="font-semibold tabular-nums">{formatEGP(d.fixes)}</div></div>
              <div><div className="text-muted-foreground">الباقي</div><div className={`font-semibold tabular-nums ${hasDiff(d.remaining) ? "text-destructive" : "text-success"}`}>{formatEGP(d.remaining)}</div></div>
            </div>
            <div className="text-xs text-muted-foreground">السبب كما قال أمين الصندوق: {reasonLabel(d.reason)}{d.reason_note ? ` — ${d.reason_note}` : ""}</div>
            {d.state === "open" && <div className="text-xs font-semibold text-foreground" data-testid="diff-drawer-note">يبقى الدرج على رقم النظام {formatEGP(d.expected + d.fixes)} حتى قرار المالك. إذا قُفلت الوردية قبل القرار يدخل الفرق في فرق القفل.</div>}
          </div>
          {owner && d.state === "open" && (
            <div className="flex flex-col gap-1.5">
              <Button size="sm" onClick={() => setSettleOpen(true)}>قرار المالك</Button>
              <CancelDiffButton shiftId={shiftId} moment="opening" onDone={() => { load(); onChange?.(); }} />
            </div>
          )}
        </div>
      </div>

      {canTick && (
        <div className="space-y-2">
          <div className="text-sm font-bold">لو عرفت السبب: سجّل المستند الناقص ثم علّمه هنا «يخص ما قبل الوردية»</div>
          <div className="flex flex-wrap gap-1.5">
            <Button asChild size="sm" variant="outline"><Link to={`/branch/${b}/treasury`}><FileText className="w-3.5 h-3.5 ml-1" />سند قبض / صرف</Link></Button>
            <Button asChild size="sm" variant="outline"><Link to={`/branch/${b}/sales/new`}>فاتورة بيع</Link></Button>
            <Button asChild size="sm" variant="outline"><Link to={`/branch/${b}/shipments/new`}>فاتورة شراء</Link></Button>
            <Button asChild size="sm" variant="outline"><Link to={`/branch/${b}/sale-returns/new`}>مرتجع بيع</Link></Button>
            <Button asChild size="sm" variant="outline"><Link to={`/branch/${b}/purchase-returns/new`}>مرتجع شراء</Link></Button>
          </div>
          <div className="rounded-lg border divide-y text-sm">
            {d.candidates.length === 0 && fixes.length === 0 && <div className="p-3 text-xs text-muted-foreground">لا توجد حركات نقدية مسجلة بعد فتح الوردية.</div>}
            {[...fixes.map((r) => ({ r, on: true })), ...d.candidates.map((r) => ({ r, on: false }))].map(({ r, on }) => (
              <label key={r.treasury_id} className="flex items-center gap-3 p-2.5 cursor-pointer hover:bg-muted/40">
                <input type="checkbox" checked={on} disabled={busy === r.treasury_id || !!r.cancelled} onChange={(e) => tick(r, e.target.checked)}
                  aria-label={`يخص ما قبل الوردية: ${r.voucher_number ?? r.category}`} />
                <span className={`tabular-nums font-semibold ${r.type === "income" ? "text-success" : "text-destructive"}`}>{r.type === "income" ? "+" : "−"}{formatEGP(r.amount)}</span>
                <span className="flex-1 truncate">{r.voucher_number ? `${r.voucher_number} — ` : ""}{r.category}{r.description ? ` — ${r.description}` : ""}</span>
                <span className="text-xs text-muted-foreground whitespace-nowrap">{formatDateTime(r.created_at)}</span>
                {on && <span className="text-[11px] font-bold rounded-full px-2 py-0.5 bg-primary/10 text-primary">يخص ما قبل الوردية</span>}
              </label>
            ))}
          </div>
        </div>
      )}

      {owner && <SettleDialog open={settleOpen} onOpenChange={setSettleOpen} d={d} onDone={(next) => { setD(next); onChange?.(); }} />}
    </div>
  );
}

function SettleDialog({ open, onOpenChange, d, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; d: ShiftDiff; onDone: (d: ShiftDiff) => void }) {
  const choices = settleChoices(d);
  const amount = Math.abs(d.remaining);
  const [target, setTarget] = useState<SettleTarget | null>(null);
  const [kind, setKind] = useState<SettleKind>("advance");
  const [monthly, setMonthly] = useState<number>(amount);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setTarget(d.remaining > 0 ? "company" : null); setKind("advance"); setMonthly(amount); setNote(""); } }, [open]);
  const onEmployee = target === "previous" || target === "current";

  const save = async () => {
    if (!target) return toast.error("اختر على من يُحمَّل العجز");
    setBusy(true);
    try {
      const next = await settleShiftDiff(d.id, target, onEmployee ? kind : null, onEmployee && kind === "advance" ? monthly : null, note.trim() || null);
      toast.success(settleText(next.settlement));
      onDone(next); onOpenChange(false);
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>قرار المالك في {diffWord(d.remaining)} {formatEGP(amount)}</DialogTitle></DialogHeader>
        <div className="space-y-3 text-sm">
          <div role="radiogroup" aria-label="على من" className="space-y-1.5">
            {choices.map((c) => (
              <label key={c.target} className={`flex items-center gap-2 rounded-lg border p-2.5 ${c.disabled ? "opacity-50" : "cursor-pointer"} ${target === c.target ? "border-primary bg-primary/5" : ""}`}>
                <input type="radio" name="target" disabled={c.disabled} checked={target === c.target} onChange={() => setTarget(c.target)} />
                {c.label}
              </label>
            ))}
          </div>
          {onEmployee && (
            <div role="radiogroup" aria-label="طريقة التحميل" className="space-y-1.5 rounded-lg bg-muted/40 p-2.5">
              <label className="flex items-center gap-2 cursor-pointer"><input type="radio" name="kind" checked={kind === "advance"} onChange={() => setKind("advance")} />سلفة عليه تُخصم من مرتبه</label>
              {kind === "advance" && (
                <div className="pr-6"><Label htmlFor="monthly" className="text-xs">يُخصم كل شهر</Label>
                  <Input id="monthly" type="number" min={1} max={amount} step="0.01" value={monthly} onChange={(e) => setMonthly(Number(e.target.value))} className="mt-1 h-9" /></div>
              )}
              <label className="flex items-center gap-2 cursor-pointer"><input type="radio" name="kind" checked={kind === "penalty"} onChange={() => setKind("penalty")} />جزاء يُخصم مرة واحدة من مرتب هذا الشهر</label>
            </div>
          )}
          <div><Label htmlFor="settle-note" className="text-xs">ملاحظة (اختياري)</Label><Textarea id="settle-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} className="mt-1" /></div>
        </div>
        <DialogFooter>
          <Button onClick={save} disabled={busy || !target}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "تأكيد القرار"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
