import { useEffect, useMemo, useState } from "react";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cairoTodayDay } from "@/lib/cairoDate";
import { formatDate, formatEGP } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import { cn } from "@/lib/utils";
import {
  cairoDayTime, countDifference, countMoveOf, differenceText, editDiffLines, editProblem, editVesselCount, fetchVesselCountBoard,
  moveDiffLines, vesselCountEditPreview, type BoardVessel, type Treatment, type VesselCountEditPreview, type VesselCountRow,
} from "@/lib/vesselCount";
import { TreatmentPicker } from "@/components/treasury/VesselCounts";
import { toast } from "sonner";

/**
 * «تعديل» تسوية الوعاء — the same form as «تسوية الوعاء — عدّ الأموال التي معك» (owner 2026-12-05): the vessel, the day and
 * the hour of the count, «في النظام» at that moment, the money counted, the difference and how it is booked, then «قبل ← بعد».
 * Same vessel and moment → the old «في النظام» stays (0327); another vessel / day / hour → it is read again at the new moment
 * without the old count's own voucher (0328). Opened from the counts table and from the count's voucher («تعديل السند»).
 */
export function VesselCountEditDialog({ count, branchId, vessels, onClose, onDone }: {
  count: VesselCountRow | null; branchId: string; vessels: BoardVessel[]; onClose: () => void; onDone?: () => void;
}) {
  const [method, setMethod] = useState("");
  const [day, setDay] = useState("");
  const [time, setTime] = useState("");
  const [actual, setActual] = useState("");
  const [note, setNote] = useState("");
  const [treatment, setTreatment] = useState<Treatment | "">("");
  const [employeeId, setEmployeeId] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<VesselCountEditPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!count) return;
    const o = cairoDayTime(count.at);
    setMethod(count.method); setDay(o.day || count.date); setTime(o.time); setActual(String(count.actual)); setNote(count.note ?? "");
    setTreatment(count.treatment ?? ""); setEmployeeId(""); setReason(""); setPreview(null);
  }, [count]);

  const move = useMemo(() => (count && method && day ? countMoveOf({ method: count.method, at: count.at, date: count.date }, { method, day, time }) : null),
    [count, method, day, time]);
  const moveKey = JSON.stringify(move);
  useEffect(() => {
    if (!count || !method || !day) return;
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      vesselCountEditPreview(count.id, move ?? {})
        .then((p) => { if (live) setPreview(p); })
        .catch((e) => { if (live) { toast.error(rpcErrorText(e, "تعديل التسوية")); onClose(); } })
        .finally(() => { if (live) setLoading(false); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
    // `ready`: the form is filled (method + day) — the first preview must run even when nothing moved (moveKey stays "null")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count?.id, moveKey, !!method && !!day]);

  const label = (m: string) => vessels.find((v) => v.method === m)?.label ?? (m === count?.method ? count?.label : m) ?? m;
  const diff = preview && actual.trim() !== "" && Number(actual) >= 0 ? countDifference(preview.system_now, Number(actual)) : null;
  // the old way of booking stays while it still fits the new difference (a shortage cannot be «زيادة» and the other way round)
  useEffect(() => {
    if (diff === null) return;
    if ((diff > 0 && (treatment === "loss" || treatment === "employee")) || (diff < 0 && treatment === "gain")) setTreatment("");
  }, [diff, treatment]);
  const futureTime = day === cairoTodayDay() && !!time && time > new Date().toLocaleTimeString("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false });
  const lines = count && preview && diff !== null ? [
    ...moveDiffLines({ label: count.label, at: count.at, date: count.date }, { label: label(method), day, time }, formatDate),
    ...editDiffLines({ oldActual: Number(count.actual), oldDiff: Number(count.difference), oldTreatment: count.treatment,
      newActual: Number(actual), systemNow: preview.system_now, newTreatment: treatment }, formatEGP),
  ] : [];

  const save = async () => {
    if (!count || !preview) return;
    if (futureTime) return toast.error("هذه الساعة لم تأتِ بعد");
    const changed = !!move || Number(actual) !== Number(count.actual) || (treatment || null) !== (count.treatment ?? null)
      || note.trim() !== (count.note ?? "").trim() || Math.abs(preview.system_now - Number(count.system)) >= 0.01;
    const p = editProblem({ status: count.status, actual, diff, treatment, employeeId, reason, changed, fromAllocation: preview.from_allocation });
    if (p) return toast.error(p);
    setBusy(true);
    try {
      const r = await editVesselCount({ id: count.id, actual: Number(actual), reason,
        treatment: diff !== null && Math.abs(diff) >= 0.01 ? (treatment || null) : null, employeeId: treatment === "employee" ? employeeId : null,
        note, ...(move ?? {}) });
      toast.success(count.status === "pending" ? `${count.number}: عُدّلت وما زالت تنتظر الموافقة`
        : `${count.number}: أُلغيت في يومها وسُجلت ${r.number ?? "تسوية جديدة"} بدلها`);
      onClose(); onDone?.();
      window.dispatchEvent(new Event("treasury:refresh"));
    } catch (e: any) { toast.error(rpcErrorText(e, "تعديل التسوية")); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open={!!count} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto" data-testid="vc-edit-dialog">
        <DialogHeader><DialogTitle>تعديل التسوية {count?.number} — عدّ الأموال التي معك</DialogTitle></DialogHeader>
        {count && (
          <div className="space-y-3 text-sm">
            <p className="text-xs leading-5 text-muted-foreground">
              {count.status === "pending"
                ? "التسوية تنتظر الموافقة ولم تُسجَّل بعد — تتغير هنا مباشرة وتبقى تنتظر الموافقة."
                : <>تُلغى {count.number} في يومها ويُعكس سندها{count.treatment === "employee" ? " والسلفة التي على الموظف" : ""}، وتُسجَّل تسوية جديدة بالبيانات الجديدة.</>}
            </p>
            <div>
              <Label>الوعاء</Label>
              <Select value={method} onValueChange={(v) => { setMethod(v); setTreatment(""); }}>
                <SelectTrigger className="mt-1.5" data-testid="vc-edit-method"><SelectValue placeholder="اختر الوعاء" /></SelectTrigger>
                <SelectContent>
                  {(vessels.some((v) => v.method === count.method) ? vessels : [{ method: count.method, label: count.label, balance: 0 }, ...vessels]).map((v) => (
                    <SelectItem key={v.method} value={v.method}>{v.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>تاريخ العدّ</Label>
                <Input type="date" value={day} max={cairoTodayDay()} min="2026-01-01" onChange={(e) => setDay(e.target.value)} className="mt-1.5" data-testid="vc-edit-day" /></div>
              <div><Label>ساعة العدّ</Label>
                <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="mt-1.5" data-testid="vc-edit-time" /></div>
            </div>
            {futureTime && <div className="text-xs text-destructive">هذه الساعة لم تأتِ بعد</div>}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-md border bg-muted/40 p-2">
                <div className="text-xs text-muted-foreground">في النظام وقت العدّ</div>
                <div className="font-bold tabular-nums" data-testid="vc-edit-system">{loading || !preview ? "…" : formatEGP(preview.system_now)}</div>
              </div>
              <div>
                <Label>الأموال الفعلية *</Label>
                <Input type="number" min={0} step="0.01" inputMode="decimal" value={actual} onChange={(e) => setActual(e.target.value)}
                  className="mt-1" data-testid="vc-edit-actual" />
              </div>
            </div>
            {preview?.from_allocation && <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-destructive">هذه التسوية جاءت من «توزيع على الأرقام» — ألغها وأعد التوزيع.</div>}
            {diff !== null && !loading && (
              <div data-testid="vc-edit-diff-line" className={cn("rounded-md border p-2.5 font-semibold",
                Math.abs(diff) < 0.01 ? "border-success/40 bg-success/10 text-success"
                  : diff < 0 ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-primary/40 bg-primary/10 text-primary")}>
                {differenceText(diff, formatEGP)}
              </div>
            )}
            {count.status === "applied" && diff !== null && Math.abs(diff) >= 0.01 && (
              <TreatmentPicker diff={diff} branchId={branchId} treatment={treatment} setTreatment={setTreatment}
                employeeId={employeeId} setEmployeeId={setEmployeeId} reason={reason} setReason={setReason} />
            )}
            {count.status === "applied" && (diff === null || Math.abs(diff) < 0.01) && (
              <div className="space-y-1.5"><Label>سبب التعديل *</Label><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1.5" data-testid="vc-edit-reason" />
                <CancelReasonChips value={reason} onChange={setReason} kind="edit" /></div>
            )}
            <div><Label>ملاحظات</Label><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} className="mt-1.5" /></div>
            {lines.length > 0 && (
              <div className="rounded-md border p-2" data-testid="vc-edit-diff">
                <div className="mb-1 text-xs font-semibold text-muted-foreground">قبل ← بعد</div>
                {lines.map((l) => <div key={l.label} className="flex justify-between gap-2 text-xs"><span>{l.label}</span><span><s className="text-muted-foreground">{l.before}</s> ← <b>{l.after}</b></span></div>)}
              </div>
            )}
          </div>
        )}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose}>رجوع</Button>
          <Button onClick={save} disabled={busy || loading || !preview || !!preview?.from_allocation} data-testid="vc-edit-go">{busy ? "..." : "حفظ التعديل"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** the same form opened from the count's voucher (PV / RV whose reference is VC…): reads the branch's board for the row */
export function VesselCountEditByNumber({ branchId, number, onClose, onDone }: { branchId: string; number: string | null; onClose: () => void; onDone?: () => void }) {
  const [row, setRow] = useState<VesselCountRow | null>(null);
  const [vessels, setVessels] = useState<BoardVessel[]>([]);
  useEffect(() => {
    if (!number) { setRow(null); return; }
    fetchVesselCountBoard(branchId).then((b) => {
      const r = b.counts.find((c) => c.number === number) ?? null;
      if (!r) { toast.error(`التسوية ${number} غير موجودة في هذا الفرع`); onClose(); return; }
      if (r.status !== "applied" && r.status !== "pending") { toast.error(`التسوية ${number} ${r.status === "cancelled" ? "ملغية" : "مرفوضة"} — لا يمكن تعديلها`); onClose(); return; }
      setVessels(b.vessels); setRow(r);
    }).catch((e) => { toast.error(rpcErrorText(e, "تعديل التسوية")); onClose(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId, number]);
  return <VesselCountEditDialog count={row} branchId={branchId} vessels={vessels} onClose={() => { setRow(null); onClose(); }} onDone={onDone} />;
}
