import { useCallback, useEffect, useMemo, useState } from "react";
import { FilterPortal } from "@/components/documents/FilterPortal";
import { UnifiedDocumentFilters, EMPTY_DOCUMENT_FILTERS, type DocumentFilters } from "@/components/documents/UnifiedDocumentFilters";
import { amountIn, dayIn, hasAny, searchHas } from "@/lib/listFilter";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { PermButton } from "@/contexts/PermCustomize";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DataTable } from "@/components/DataTable";
import { useAuth } from "@/contexts/AuthContext";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { cairoTodayDay } from "@/lib/cairoDate";
import { formatDate, formatEGP } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import { cn } from "@/lib/utils";
import {
  cancelVesselCount, countDifference, countProblem, decideVesselCount, differenceText, editDiffLines, editProblem, editVesselCount,
  fetchVesselCountBoard, STATUS_LABEL, submitVesselCount, TREATMENT_LABEL, treatmentOptions, vesselCountEditPreview,
  type Treatment, type VesselCountBoard, type VesselCountEditPreview, type VesselCountRow,
} from "@/lib/vesselCount";
import { Scale } from "lucide-react";
import { SlipActions } from "@/components/treasury/SlipActions";
import { AttachmentsDialogButton } from "@/components/AttachmentsDialogButton";
import { useAttachmentCounts } from "@/hooks/useAttachmentCounts";
import { toast } from "sonner";

/**
 * «تسوية الوعاء» (migration 0294): count the money really in a vessel; the system is adjusted to it.
 * Owner: chooses how the difference is booked and it is booked now. Approval mode: staff send the count, the owner decides.
 */
export function useVesselCountBoard(branchId: string | undefined) {
  const [board, setBoard] = useState<VesselCountBoard | null>(null);
  const load = useCallback(() => {
    if (!branchId) return;
    fetchVesselCountBoard(branchId).then(setBoard).catch(() => setBoard(null));
  }, [branchId]);
  useEffect(() => { load(); }, [load]);
  useRealtimeRefresh(["vessel_counts"], load);
  useEffect(() => {
    const h = () => load();
    window.addEventListener("treasury:refresh", h);
    return () => window.removeEventListener("treasury:refresh", h);
  }, [load]);
  return { board, reload: load };
}

interface Emp { id: string; name: string; branch: string | null }
function useActiveEmployees(branchId: string, on: boolean) {
  const { branches } = useAuth();
  const [rows, setRows] = useState<Emp[]>([]);
  useEffect(() => {
    if (!on) return;
    supabase.from("employees").select("id, name, branch_id").eq("is_active", true).order("name").then(({ data }) => {
      const r = ((data ?? []) as any[]).map((e) => ({ id: e.id, name: e.name,
        branch: e.branch_id === branchId ? null : (branches.find((b) => b.id === e.branch_id)?.name ?? null) }));
      r.sort((a, b) => Number(!!a.branch) - Number(!!b.branch) || a.name.localeCompare(b.name, "ar"));
      setRows(r);
    });
  }, [on, branchId, branches]);
  return rows;
}

/** The owner's choice for a difference: cards (+ the employee when it is on one) and the reason. */
export function TreatmentPicker({ diff, branchId, treatment, setTreatment, employeeId, setEmployeeId, reason, setReason }: {
  diff: number; branchId: string; treatment: Treatment | ""; setTreatment: (t: Treatment) => void;
  employeeId: string; setEmployeeId: (v: string) => void; reason: string; setReason: (v: string) => void;
}) {
  const opts = treatmentOptions(diff);
  const emps = useActiveEmployees(branchId, treatment === "employee");
  if (!opts.length) return null;
  return (
    <div className="space-y-2">
      <Label>{diff < 0 ? "العجز يُسجَّل كيف؟ *" : "الزيادة تُسجَّل كيف؟ *"}</Label>
      <div className="grid gap-2">
        {opts.map((o) => (
          <button key={o.value} type="button" data-testid={`treat-${o.value}`} onClick={() => setTreatment(o.value)}
            className={cn("rounded-lg border p-2.5 text-right transition-colors",
              treatment === o.value ? "border-primary bg-primary/10 ring-1 ring-primary" : "bg-background hover:bg-muted/50")}>
            <div className="font-semibold text-sm">{o.title}</div>
            <div className="text-xs text-muted-foreground">{o.effect}</div>
          </button>
        ))}
      </div>
      {treatment === "employee" && (
        <div>
          <Label>الموظف *</Label>
          <Select value={employeeId} onValueChange={setEmployeeId}>
            <SelectTrigger className="mt-1.5" data-testid="vc-employee"><SelectValue placeholder="اختر من الموظفين النشطين" /></SelectTrigger>
            <SelectContent>
              {emps.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}{e.branch ? ` — ${e.branch}` : ""}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      )}
      <div><Label>سبب الفرق *</Label><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1.5" data-testid="vc-reason" /></div>
    </div>
  );
}

export function VesselCountButton({ branchId, board, onDone }: { branchId: string; board: VesselCountBoard | null; onDone?: () => void }) {
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState("");
  const [actual, setActual] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(cairoTodayDay());
  const [treatment, setTreatment] = useState<Treatment | "">("");
  const [employeeId, setEmployeeId] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  if (!board?.can_count) return null;
  const isOwner = board.is_owner;
  const vessel = board.vessels.find((v) => v.method === method);
  const diff = vessel && actual.trim() !== "" && Number(actual) >= 0 ? countDifference(Number(vessel.balance), Number(actual)) : null;
  const pending = board.counts.some((c) => c.method === method && c.status === "pending");

  const reset = () => { setMethod(""); setActual(""); setNote(""); setTreatment(""); setEmployeeId(""); setReason(""); setDate(cairoTodayDay()); };
  const submit = async () => {
    const p = countProblem({ method, actual, isOwner, diff, treatment, employeeId, reason });
    if (p) return toast.error(p);
    setSaving(true);
    try {
      const r = await submitVesselCount({
        branchId, method, actual: Number(actual), note, date: isOwner && date !== cairoTodayDay() ? date : null,
        treatment: isOwner && treatment ? treatment : null, employeeId: treatment === "employee" ? employeeId : null, reason,
      });
      toast.success(r.status === "pending"
        ? `أُرسلت التسوية ${r.number} إلى المالك — ولن يتغير الوعاء إلا بعد موافقته`
        : Math.abs(r.difference) < 0.01 ? `${r.number}: الوعاء مطابق` : `${r.number}: تمت تسوية الوعاء${r.voucher ? ` — السند ${r.voucher}` : ""}`);
      setOpen(false); reset(); onDone?.();
    } catch (e: any) {
      toast.error(rpcErrorText(e, "تسوية الوعاء"));
    } finally { setSaving(false); }
  };

  return (
    <>
      {/* its own «ظاهر / مخفي» switch on the till page (owner 2026-12-04) */}
      <PermButton label="تسوية الوعاء"><Button variant="outline" onClick={() => setOpen(true)} data-testid="vessel-count-open"><Scale className="w-4 h-4 ml-1" /> تسوية الوعاء</Button></PermButton>
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>تسوية الوعاء — عدّ الأموال التي معك</DialogTitle></DialogHeader>
          <div className="space-y-3 text-sm">
            <div>
              <Label>الوعاء</Label>
              <Select value={method} onValueChange={(v) => { setMethod(v); setTreatment(""); }}>
                <SelectTrigger className="mt-1.5" data-testid="vc-method"><SelectValue placeholder="اختر الوعاء" /></SelectTrigger>
                <SelectContent>
                  {board.vessels.map((v) => (
                    <SelectItem key={v.method} value={v.method}>{v.label} — في النظام {formatEGP(v.balance)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {vessel && (
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-md border bg-muted/40 p-2">
                  <div className="text-xs text-muted-foreground">في النظام</div>
                  <div className="font-bold tabular-nums" data-testid="vc-system">{formatEGP(vessel.balance)}</div>
                </div>
                <div>
                  <Label>الأموال الفعلية *</Label>
                  <Input type="number" min={0} step="0.01" value={actual} onChange={(e) => { setActual(e.target.value); setTreatment(""); }}
                    className="mt-1" data-testid="vc-actual" />
                </div>
              </div>
            )}
            {pending && <div className="rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">توجد تسوية للوعاء هذا مستنية موافقة المالك — انتظر ردّه أولاً.</div>}
            {diff !== null && (
              <div data-testid="vc-diff" className={cn("rounded-md border p-2.5 font-semibold",
                Math.abs(diff) < 0.01 ? "border-success/40 bg-success/10 text-success"
                  : diff < 0 ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-primary/40 bg-primary/10 text-primary")}>
                {differenceText(diff, formatEGP)}
              </div>
            )}
            {isOwner && diff !== null && (
              <TreatmentPicker diff={diff} branchId={branchId} treatment={treatment} setTreatment={setTreatment}
                employeeId={employeeId} setEmployeeId={setEmployeeId} reason={reason} setReason={setReason} />
            )}
            {!isOwner && diff !== null && Math.abs(diff) >= 0.01 && (
              <p className="text-xs text-muted-foreground">ستُرسل التسوية إلى المالك، وهو الذي يحدد كيف يُسجَّل الفرق. ولن يتغير الوعاء إلا بعد موافقته.</p>
            )}
            {isOwner && <div><Label>التاريخ</Label><Input type="date" value={date} max={cairoTodayDay()} min="2026-01-01" onChange={(e) => setDate(e.target.value)} className="mt-1.5" /></div>}
            <div><Label>ملاحظات</Label><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} className="mt-1.5" /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>رجوع</Button>
            <Button onClick={submit} disabled={saving || pending} data-testid="vc-submit">
              {saving ? "..." : isOwner ? "سجّل التسوية" : "أرسل للمالك"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function VesselCountsTable({ branchId, board, onDone, shared, onShared, filterSlot }: { branchId: string; board: VesselCountBoard | null; onDone?: () => void;
  /** the page's one filter (period, search, amount, payment, notes) and its slot at the top */
  shared?: DocumentFilters; onShared?: (n: DocumentFilters) => void; filterSlot?: HTMLElement | null }) {
  const [decide, setDecide] = useState<VesselCountRow | null>(null);
  const [cancel, setCancel] = useState<VesselCountRow | null>(null);
  // 0327 «تعديل» (owner only): the row, the balance it compares with, the new counted amount and note
  const [edit, setEdit] = useState<VesselCountRow | null>(null);
  const [preview, setPreview] = useState<VesselCountEditPreview | null>(null);
  const [newActual, setNewActual] = useState("");
  const [newNote, setNewNote] = useState("");
  const [treatment, setTreatment] = useState<Treatment | "">("");
  const [employeeId, setEmployeeId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const all = board?.counts ?? [];
  const sf = shared ?? EMPTY_DOCUMENT_FILTERS;
  const rows = useMemo(() => all.filter((r) => dayIn(r.date, sf.from, sf.to) && amountIn(r.actual, sf.amountMin, sf.amountMax)
    && searchHas([r.number, r.label, r.counted_by, r.employee, r.voucher], sf.q) && searchHas([r.reason, r.cancel_reason], sf.notes)
    && (!sf.payment || r.method === sf.payment)), [all, sf]);
  const vesselOptions = useMemo(() => Array.from(new Map(all.map((r) => [r.method, r.label])).entries()).map(([value, label]) => ({ value, label })), [all]);
  const attCounts = useAttachmentCounts("vessel_count", rows.map((r) => r.id));
  const isOwner = !!board?.is_owner;
  const close = () => { setDecide(null); setCancel(null); setEdit(null); setPreview(null); setNewActual(""); setNewNote(""); setTreatment(""); setEmployeeId(""); setReason(""); };
  const openEdit = async (r: VesselCountRow) => {
    setEdit(r); setNewActual(String(r.actual)); setNewNote(r.note ?? ""); setTreatment(r.treatment ?? ""); setEmployeeId(""); setReason(""); setPreview(null);
    try { setPreview(await vesselCountEditPreview(r.id)); } catch (e: any) { toast.error(rpcErrorText(e, "تعديل التسوية")); setEdit(null); }
  };
  const editDiff = edit && preview && newActual.trim() !== "" ? countDifference(preview.system_now, Number(newActual)) : null;
  const doEdit = () => {
    if (!edit || !preview) return;
    const changed = Number(newActual) !== Number(edit.actual) || (treatment || null) !== (edit.treatment ?? null) || newNote.trim() !== (edit.note ?? "").trim()
      || Math.abs(preview.system_now - Number(edit.system)) >= 0.01;
    const p = editProblem({ status: edit.status, actual: newActual, diff: editDiff, treatment, employeeId, reason, changed, fromAllocation: preview.from_allocation });
    if (p) return toast.error(p);
    run(() => editVesselCount({ id: edit.id, actual: Number(newActual), reason, treatment: editDiff !== null && Math.abs(editDiff) >= 0.01 ? (treatment || null) : null,
        employeeId: treatment === "employee" ? employeeId : null, note: newNote }),
      edit.status === "pending" ? `${edit.number}: عُدّلت وما زالت تنتظر الموافقة` : `${edit.number}: أُلغيت في يومها وسُجلت تسوية جديدة بدلها`, "تعديل التسوية");
  };
  const pendingCount = useMemo(() => rows.filter((r) => r.status === "pending").length, [rows]);

  const run = async (fn: () => Promise<unknown>, ok: string, what: string) => {
    setBusy(true);
    try { await fn(); toast.success(ok); close(); onDone?.(); }
    catch (e: any) { toast.error(rpcErrorText(e, what)); }
    finally { setBusy(false); }
  };
  const approve = () => {
    if (!decide) return;
    const p = countProblem({ method: decide.method, actual: String(decide.actual), isOwner: true, diff: Number(decide.difference), treatment, employeeId, reason });
    if (p) return toast.error(p);
    run(() => decideVesselCount({ id: decide.id, approve: true, treatment: treatment || null, employeeId: treatment === "employee" ? employeeId : null, reason }),
      `${decide.number}: تمت الموافقة وتسوية الوعاء`, "الموافقة على التسوية");
  };
  const reject = () => {
    if (!decide) return;
    if (!reason.trim()) return toast.error("اكتب سبب الرفض");
    run(() => decideVesselCount({ id: decide.id, approve: false, reason }), `${decide.number}: تم رفض`, "رفض التسوية");
  };
  const doCancel = () => {
    if (!cancel) return;
    if (!reason.trim()) return toast.error("اكتب سبب الإلغاء");
    run(() => cancelVesselCount(cancel.id, reason), `${cancel.number}: أُلغيت في يومها`, "إلغاء التسوية");
  };

  return (
    <div className="space-y-2">
      {shared && onShared && (
        <FilterPortal slot={filterSlot}><UnifiedDocumentFilters
          title="تسويات الأوعية" noun="تسوية" shown={{ from: rows.length ? 1 : 0, to: rows.length, total: rows.length }}
          value={shared} onChange={onShared} onReset={() => onShared(EMPTY_DOCUMENT_FILTERS)} hasAnyFilter={hasAny(shared)}
          searchLabel="بحث (الرقم، الوعاء، من عدّها)" searchPlaceholder="رقم التسوية أو الوعاء..." showAmount showNotes
          paymentOptions={vesselOptions} exports={false} /></FilterPortal>
      )}
      <div className="text-xs text-muted-foreground">
        الطريقة الآن: <b>{board?.mode === "approval" ? "الموظف يعدّ والمالك يوافق" : "المالك فقط"}</b> (يتم تغيير من الإعدادات ← الأموال والخزائن).
        {pendingCount > 0 && <span className="text-warning font-semibold"> —يوجد {pendingCount} مستنية موافقة</span>}
      </div>
      <DataTable rows={rows} empty={shared && hasAny(shared) ? "لا توجد تسويات بهذا الفلتر" : "لا توجد تسويات أوعية حتى الآن"}
        columns={[
          { key: "number", header: "الرقم", render: (r: VesselCountRow) => (
              <div className="leading-tight" title={r.replaces ? `بدل ${r.replaces}` : r.replaced_by ? `عُدّلت إلى ${r.replaced_by}` : undefined}>
                <div className="font-mono text-primary">{r.number}</div>
                {r.replaces && <div className="text-[11px] text-muted-foreground whitespace-nowrap">بدل {r.replaces}</div>}
                {r.replaced_by && <div className="text-[11px] text-muted-foreground whitespace-nowrap">عُدّلت إلى {r.replaced_by}</div>}
              </div>) },
          { key: "date", header: "التاريخ", render: (r: VesselCountRow) => formatDate(r.date) },
          { key: "label", header: "الوعاء", render: (r: VesselCountRow) => r.label },
          { key: "system", header: "في النظام", render: (r: VesselCountRow) => formatEGP(r.system) },
          { key: "actual", header: "الفعلي", render: (r: VesselCountRow) => formatEGP(r.actual) },
          { key: "difference", header: "الفرق", render: (r: VesselCountRow) => Math.abs(r.difference) < 0.01 ? <span className="text-success">مطابق</span>
              : <b className={r.difference < 0 ? "text-destructive" : "text-primary"}>{r.difference < 0 ? "عجز " : "زيادة "}{formatEGP(Math.abs(r.difference))}</b> },
          { key: "treatment", header: "تم تسجيل كـ", render: (r: VesselCountRow) => r.treatment
              ? <span>{TREATMENT_LABEL[r.treatment]}{r.employee ? ` — ${r.employee}` : ""}{r.voucher ? <span className="font-mono text-xs text-muted-foreground"> ({r.voucher})</span> : null}</span> : "—" },
          { key: "who", header: "عدّها", render: (r: VesselCountRow) => r.counted_by ?? "—" },
          { key: "status", header: "الحالة", render: (r: VesselCountRow) => (
              <span className={cn("text-xs", r.status === "pending" ? "text-warning font-semibold" : r.status === "applied" ? "text-success" : "text-destructive")}
                title={r.cancel_reason ?? r.reason ?? ""}>
                {STATUS_LABEL[r.status]}{r.status === "rejected" && r.reason ? ` — ${r.reason}` : ""}{r.status === "cancelled" && r.cancel_reason ? ` — ${r.cancel_reason}` : ""}
              </span>) },
          { key: "actions", header: "إجراءات", render: (r: VesselCountRow) => (
              <div className="flex items-center justify-center gap-1">
                {/* عرض + طباعة A4 / 80مم (owner 2026-11-28); the owner's decide / cancel stay as they were */}
                <SlipActions title={`تسوية وعاء ${r.number}`} testId={`vc-slip-${r.number}`} lines={[
                  ["الرقم", r.number], ["التاريخ", formatDate(r.date)], ["الوعاء", r.label],
                  ["في النظام", formatEGP(r.system)], ["الفعلي", formatEGP(r.actual)],
                  ["الفرق", Math.abs(r.difference) < 0.01 ? "مطابق" : `${r.difference < 0 ? "عجز" : "زيادة"} ${formatEGP(Math.abs(r.difference))}`],
                  ["تم تسجيل كـ", r.treatment ? `${TREATMENT_LABEL[r.treatment]}${r.employee ? ` — ${r.employee}` : ""}${r.voucher ? ` (${r.voucher})` : ""}` : "—"],
                  ["عدّها", r.counted_by ?? "—"], ["الحالة", STATUS_LABEL[r.status]],
                  ...(r.reason ? [["السبب", r.reason] as [string, string]] : []), ...(r.cancel_reason ? [["سبب الإلغاء", r.cancel_reason] as [string, string]] : []),
                ]} />
                {/* 0297: a photo of the transfer receipt / the counted money */}
                <AttachmentsDialogButton recordType="vessel_count" recordId={r.id} count={attCounts[r.id] ?? 0} />
                {isOwner && r.status === "pending" && <Button size="sm" variant="outline" onClick={() => setDecide(r)} data-testid={`vc-decide-${r.number}`}>وافق / ارفض</Button>}
                {isOwner && (r.status === "applied" || r.status === "pending") && <Button size="sm" variant="ghost" onClick={() => openEdit(r)} data-testid={`vc-edit-${r.number}`}>تعديل</Button>}
                {isOwner && r.status === "applied" && Math.abs(r.difference) >= 0.01 && <Button size="sm" variant="ghost" className="text-destructive" data-own-confirm="" onClick={() => setCancel(r)} data-testid={`vc-cancel-${r.number}`}>إلغاء</Button>}
              </div>) },
        ]} />

      <Dialog open={!!decide} onOpenChange={(o) => { if (!o) close(); }}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>تسوية {decide?.number} — {decide?.label}</DialogTitle></DialogHeader>
          {decide && (
            <div className="space-y-3 text-sm">
              <p className="leading-6">
                عدّها <b>{decide.counted_by ?? "—"}</b>: في النظام <b>{formatEGP(decide.system)}</b> والفعلي <b>{formatEGP(decide.actual)}</b>.
                {decide.note ? <> ملاحظته: «{decide.note}»</> : null}
              </p>
              <div className={cn("rounded-md border p-2.5 font-semibold", decide.difference < 0 ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-primary/40 bg-primary/10 text-primary")}>
                {differenceText(Number(decide.difference), formatEGP)}
              </div>
              {Math.abs(decide.difference) >= 0.01
                ? <TreatmentPicker diff={Number(decide.difference)} branchId={branchId} treatment={treatment} setTreatment={setTreatment}
                    employeeId={employeeId} setEmployeeId={setEmployeeId} reason={reason} setReason={setReason} />
                : <div><Label>ملاحظة / سبب الرفض</Label><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1.5" /></div>}
              <p className="text-xs text-muted-foreground">للرفض: اكتب السبب في خانة «سبب الفرق» واضغط «ارفض».</p>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={close}>رجوع</Button>
            <Button variant="destructive" onClick={reject} disabled={busy} data-testid="vc-reject">ارفض</Button>
            <Button onClick={approve} disabled={busy} data-testid="vc-approve">وافق وسجّل</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!edit} onOpenChange={(o) => { if (!o) close(); }}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>تعديل التسوية {edit?.number} — {edit?.label}</DialogTitle></DialogHeader>
          {edit && !preview && <p className="text-sm text-muted-foreground">جارٍ التحميل…</p>}
          {edit && preview && (
            <div className="space-y-3 text-sm">
              <p className="leading-6 text-muted-foreground">
                {edit.status === "pending"
                  ? "التسوية تنتظر الموافقة ولم تُسجَّل بعد — يتغير المبلغ الفعلي هنا مباشرة وتبقى تنتظر الموافقة."
                  : <>تُلغى {edit.number} في يومها ({formatDate(edit.date)}) ويُعكس سندها{edit.treatment === "employee" ? " والسلفة التي على الموظف" : ""}، وتُسجَّل تسوية جديدة بنفس التاريخ بالأرقام الجديدة.</>}
              </p>
              {preview.from_allocation && <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-destructive">هذه التسوية جاءت من «توزيع على الأرقام» — ألغها وأعد التوزيع.</div>}
              <div className="grid grid-cols-2 gap-2">
                <div><Label>في النظام وقت العدّ ({formatDate(edit.date)})</Label><div className="mt-1.5 rounded-md border bg-muted/40 px-3 py-2 font-semibold">{formatEGP(preview.system_now)}</div></div>
                <div><Label>الفعلي *</Label><Input type="number" inputMode="decimal" value={newActual} onChange={(e) => setNewActual(e.target.value)} className="mt-1.5" data-testid="vc-edit-actual" /></div>
              </div>
              {editDiff !== null && (
                <div className={cn("rounded-md border p-2.5 font-semibold", Math.abs(editDiff) < 0.01 ? "border-success/40 bg-success/10 text-success" : editDiff < 0 ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-primary/40 bg-primary/10 text-primary")}>
                  {differenceText(editDiff, formatEGP)}
                </div>
              )}
              {edit.status === "applied" && editDiff !== null && Math.abs(editDiff) >= 0.01 && (
                <TreatmentPicker diff={editDiff} branchId={branchId} treatment={treatment} setTreatment={setTreatment}
                  employeeId={employeeId} setEmployeeId={setEmployeeId} reason={reason} setReason={setReason} />
              )}
              {edit.status === "applied" && (editDiff === null || Math.abs(editDiff) < 0.01) && (
                <div><Label>سبب التعديل *</Label><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1.5" data-testid="vc-edit-reason" /></div>
              )}
              <div><Label>ملاحظة</Label><Input value={newNote} onChange={(e) => setNewNote(e.target.value)} className="mt-1.5" /></div>
              {editDiff !== null && (() => {
                const lines = editDiffLines({ oldActual: Number(edit.actual), oldDiff: Number(edit.difference), oldTreatment: edit.treatment,
                  newActual: Number(newActual), systemNow: preview.system_now, newTreatment: treatment }, formatEGP);
                return lines.length ? (
                  <div className="rounded-md border p-2" data-testid="vc-edit-diff">
                    <div className="mb-1 text-xs font-semibold text-muted-foreground">قبل ← بعد</div>
                    {lines.map((l) => <div key={l.label} className="flex justify-between gap-2 text-xs"><span>{l.label}</span><span><s className="text-muted-foreground">{l.before}</s> ← <b>{l.after}</b></span></div>)}
                  </div>) : null;
              })()}
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={close}>رجوع</Button>
            <Button onClick={doEdit} disabled={busy || !preview || preview.from_allocation} data-testid="vc-edit-go">حفظ التعديل</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!cancel} onOpenChange={(o) => { if (!o) close(); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>إلغاء التسوية {cancel?.number}</DialogTitle></DialogHeader>
          {cancel && <p className="text-sm text-muted-foreground leading-6">
            الوعاء «{cancel.label}» سيعود كما كان قبل التسوية ({cancel.difference < 0 ? "يزيد" : "يقل"} {formatEGP(Math.abs(cancel.difference))}) في يوم التسوية نفسه
            {cancel.treatment === "employee" ? "، وستُلغى السلفة التي على الموظف (إن لم تكن قد خُصمت بعد)" : ""}.
          </p>}
          <div><Label>سبب الإلغاء *</Label><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1.5" data-testid="vc-cancel-reason" /></div>
          <DialogFooter>
            <Button variant="outline" onClick={close}>رجوع</Button>
            <Button variant="destructive" onClick={doCancel} disabled={busy} data-testid="vc-cancel-go">إلغاء التسوية</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
