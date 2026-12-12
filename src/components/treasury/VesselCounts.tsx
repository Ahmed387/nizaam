import { FieldTitle } from "@/components/forms/Field";
import { vesselCountInView, type TreasuryView } from "@/lib/treasuryView";
import { DateTimeBoxes } from "@/components/forms/DateTimeBoxes";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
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
  cairoDayTime, cancelVesselCount, countDifference, countMoveOf, countProblem, decideVesselCount, differenceText, editDiffLines, editProblem,
  editVesselCount, fetchVesselCountBoard, moveDiffLines, STATUS_LABEL, submitVesselCount, TREATMENT_LABEL, treatmentOptions, vesselBalancePreview,
  vesselCountEditPreview, type Treatment, type VesselCountBoard, type VesselCountEditPreview, type VesselCountRow,
} from "@/lib/vesselCount";
import { AmountField, EffectBox, EffectLine, FormShell, ShellField } from "@/components/forms/FormShell";
import { shortDateTime } from "@/lib/shiftRows";
import { Scale } from "lucide-react";
import { SlipActions } from "@/components/treasury/SlipActions";
import { AttachmentsDialogButton } from "@/components/AttachmentsDialogButton";
import { useAttachmentCounts } from "@/hooks/useAttachmentCounts";
import { toast } from "sonner";
import { useReviewBase } from "@/components/review/ReviewBeforeSave";
import { countSplitLines, countSplitOf, countSplitProblem, editVesselCountSplit, fetchCountNumbers, fetchCountNumbersEdit, fetchSharedUnassigned, isSharedCount, lineBalance, sharedMoves, SPLIT_MODES, splitPartsToSend, splitShares, submitVesselCountSplit, type CountNumber, type Unassigned } from "@/lib/vesselCountSplit";
import type { SplitMode } from "@/lib/vesselCount";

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
          <FieldTitle required>الموظف</FieldTitle>
          <Select value={employeeId} onValueChange={setEmployeeId}>
            <SelectTrigger data-testid="vc-employee"><SelectValue placeholder="اختر من الموظفين النشطين" /></SelectTrigger>
            <SelectContent>
              {emps.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}{e.branch ? ` — ${e.branch}` : ""}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      )}
      <div><FieldTitle required>سبب الفرق</FieldTitle><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1.5" data-testid="vc-reason" /></div>
    </div>
  );
}

export function VesselCountButton({ branchId, board, onDone }: { branchId: string; board: VesselCountBoard | null; onDone?: () => void }) {
  const [open, setOpen] = useState(false);
  if (!board?.can_count) return null;
  return (
    <>
      {/* its own «ظاهر / مخفي» switch on the till page (owner 2026-12-04) */}
      <PermButton label="تسوية الوعاء"><Button variant="outline" onClick={() => setOpen(true)} data-testid="vessel-count-open"><Scale className="w-4 h-4 ml-1" /> تسوية الوعاء</Button></PermButton>
      <VesselCountForm open={open} onOpenChange={setOpen} branchId={branchId} board={board} onDone={onDone} />
    </>
  );
}

const fmtSigned = (n: number) => `${n < 0 ? "−" : "+"}${formatEGP(Math.abs(n))}`;

/**
 * ONE window for creating AND editing a vessel count (owner «طبق» 2026-12-09: «نفس النافذة اللي بتطلع وانت بتنشئ التسوية هي هي
 * ولكن الفرق انها تعديل»). Edit = the same fields filled with what was saved (vessel, day, hour, money, the numbers' amounts,
 * how the difference is booked, the reason); saving cancels the old count on its day and records the new one at the same moment.
 * A shared number (0355) is ONE wallet: its line shows the whole wallet and the other branches' parts, which go to 0 there.
 */
export function VesselCountForm({ open, onOpenChange, branchId, board, edit, onDone }: {
  open: boolean; onOpenChange: (o: boolean) => void; branchId: string; board: VesselCountBoard | null;
  edit?: VesselCountRow | null; onDone?: () => void;
}) {
  const [method, setMethod] = useState("");
  const [actual, setActual] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(cairoTodayDay());
  // 0328: the hour of an old count (owner) — «في النظام» is read at that moment
  const [time, setTime] = useState("");
  const [atBalance, setAtBalance] = useState<number | null>(null);
  const [treatment, setTreatment] = useState<Treatment | "">("");
  const [employeeId, setEmployeeId] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  // 0347: a vessel with numbers — the actual money is spread on them (sum = actual, negatives written)
  const [numbers, setNumbers] = useState<CountNumber[]>([]);
  const [unassigned, setUnassigned] = useState<Unassigned[]>([]);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<VesselCountEditPreview | null>(null);
  // 0357: who bears a shared wallet's difference
  const [splitMode, setSplitMode] = useState<SplitMode>("equal");
  const [splitOne, setSplitOne] = useState("");
  const [splitTyped, setSplitTyped] = useState<Record<string, string>>({});
  const isOwner = !!board?.is_owner;
  const isEdit = !!edit;
  // 0330: an earlier day / a typed hour — the owner, or «تسوية وعاء بتاريخ أو ساعة قديمة» opened by him in this branch
  const { canInBranch } = useAuth();
  const canBackCount = isEdit || isOwner || canInBranch("count_backdate.create", branchId);
  const backdated = canBackCount && (date !== cairoTodayDay() || !!time);

  // edit: everything that was saved, already written
  useEffect(() => {
    if (!open || !edit) return;
    const o = cairoDayTime(edit.at);
    setMethod(edit.method); setDate(o.day || edit.date); setTime(o.time); setActual(String(Number(edit.actual))); setNote(edit.note ?? "");
    setTreatment(edit.treatment ?? ""); setEmployeeId(""); setReason(edit.reason ?? ""); setPreview(null);
    setTyped(Object.fromEntries((edit.lines ?? []).filter((l) => l.id).map((l) => [l.id as string, String(Number(l.target))])));
    setSplitMode(edit.split_mode ?? "equal"); setSplitOne(edit.split_branch ?? "");
    setSplitTyped(Object.fromEntries((edit.split_parts ?? []).map((p) => [p.branch_id, String(Math.abs(Number(p.amount)))])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, edit?.id]);
  const move = useMemo(() => (edit && method && date ? countMoveOf({ method: edit.method, at: edit.at, date: edit.date }, { method, day: date, time }) : null),
    [edit, method, date, time]);
  const moveKey = JSON.stringify(move);
  // edit: «في النظام» at the moment without the old count's own voucher
  useEffect(() => {
    if (!open || !edit || !method || !date) return;
    let live = true;
    const t = setTimeout(() => {
      vesselCountEditPreview(edit.id, move ?? {}).then((p) => { if (live) setPreview(p); })
        .catch((e) => { if (live) { toast.error(rpcErrorText(e, "تعديل التسوية")); onOpenChange(false); } });
    }, 250);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, edit?.id, moveKey, !!method && !!date]);
  useEffect(() => {
    setAtBalance(null);
    if (!open || isEdit || !method || !backdated) return;
    let live = true;
    const t = setTimeout(() => { vesselBalancePreview(branchId, method, date, time || null).then((b) => { if (live) setAtBalance(b); }).catch(() => {}); }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [open, isEdit, branchId, method, date, time, backdated]);
  useEffect(() => {
    if (!open || !method || method === "cash") { setNumbers([]); setUnassigned([]); return; }
    let live = true;
    const t = setTimeout(() => {
      const read = edit && method === edit.method
        ? fetchCountNumbersEdit(edit.id, move?.date ?? null, move?.time ?? null)
        : fetchCountNumbers(branchId, method, backdated ? date : null, backdated && time ? time : null);
      read.then((n) => { if (live) setNumbers(n); }).catch(() => { if (live) setNumbers([]); });
      // 0360: the other branches' money in this vessel without a number joins a shared count
      const isEditRead = !!edit && method === edit.method;
      fetchSharedUnassigned(isEditRead ? homeId : branchId, method,
        isEditRead ? (move?.date ?? null) : backdated ? date : null, isEditRead ? (move?.time ?? null) : backdated && time ? time : null,
        isEditRead ? edit!.id : null)
        .then((u) => { if (live) setUnassigned(u); }).catch(() => { if (live) setUnassigned([]); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, branchId, method, date, time, backdated, edit?.id, moveKey]);

  const vessels = board?.vessels ?? [];
  const vessel = vessels.find((v) => v.method === method) ?? (edit && method === edit.method ? { method: edit.method, label: edit.label, balance: 0 } : undefined);
  // 0357: a written shared number = ONE count of the whole wallet; the other branches' parts move to the counting branch
  const branches = board?.branches ?? [];
  const homeId = edit?.home ? (branches.find((b) => b.name === edit.home)?.id ?? branchId) : branchId;
  const homeName = branches.find((b) => b.id === homeId)?.name ?? edit?.home ?? "فرع العدّ";
  const shared = !!vessel && isSharedCount(numbers, typed);
  const moves = shared ? sharedMoves(numbers, typed, unassigned) : [];
  const movesTotal = moves.reduce((t, m) => t + m.part, 0);
  const ownNow = !vessel ? null : isEdit ? (preview ? preview.system_now : null) : backdated ? atBalance : Number(vessel.balance);
  const systemNow = ownNow === null ? null : Math.round((ownNow + movesTotal) * 100) / 100;
  const diff = vessel && systemNow !== null && actual.trim() !== "" && Number(actual) >= 0 ? countDifference(systemNow, Number(actual)) : null;
  const pending = (board?.counts ?? []).some((c) => c.method === method && c.status === "pending" && c.id !== edit?.id);
  const reviewBase = useReviewBase(branchId);
  const split = vessel && numbers.length ? countSplitOf(numbers, typed, actual) : null;
  const askSplit = shared && branches.length > 1 && (isOwner || isEdit) && (!edit || edit.status === "applied")
    && diff !== null && Math.abs(diff) >= 0.01 && (treatment === "loss" || treatment === "gain");
  const shares = askSplit && diff !== null
    ? splitShares({ diff, home: homeId, branches, mode: splitMode, one: splitOne, typed: splitTyped, moves }) : null;
  // the old way of booking stays while it still fits the new difference
  useEffect(() => {
    if (diff === null) return;
    if ((diff > 0 && (treatment === "loss" || treatment === "employee")) || (diff < 0 && treatment === "gain")) setTreatment("");
  }, [diff, treatment]);
  const applied = !edit || edit.status === "applied";
  const baseProblem = edit
    ? editProblem({ status: edit.status, actual, diff, treatment, employeeId, reason, changed: true, fromAllocation: false })
    : countProblem({ method, actual, isOwner, diff, treatment, employeeId, reason });
  const problemNow = pending ? "توجد تسوية بانتظار موافقة المالك" : baseProblem ?? (split ? countSplitProblem(split) : null) ?? shares?.problem ?? null;
  const editLines = edit && preview && diff !== null ? [
    ...moveDiffLines({ label: edit.label, at: edit.at, date: edit.date }, { label: vessel?.label ?? edit.label, day: date, time }, formatDate),
    ...editDiffLines({ oldActual: Number(edit.actual), oldDiff: Number(edit.difference), oldTreatment: edit.treatment,
      newActual: Number(actual), systemNow: systemNow ?? preview.system_now, newTreatment: treatment }, formatEGP),
  ] : [];

  const reset = () => { setSplitMode("equal"); setSplitOne(""); setSplitTyped({}); setTyped({}); setNumbers([]); setMethod(""); setActual(""); setNote(""); setTreatment(""); setEmployeeId(""); setReason(""); setDate(cairoTodayDay()); setTime(""); setPreview(null); };
  const submit = async () => {
    if (problemNow) return toast.error(problemNow);
    setSaving(true);
    try {
      const booked = diff !== null && Math.abs(diff) >= 0.01 && (isOwner || isEdit) && treatment ? treatment : null;
      const splitChoice = shares ? { mode: splitMode, branch: splitOne || null, parts: splitPartsToSend(shares.rows) } : null;
      if (edit) {
        const lines = split ? countSplitLines(numbers, typed) : [];
        const r = lines.length
          ? await editVesselCountSplit({ id: edit.id, actual: Number(actual), lines, reason, note, date: move?.date ?? null, time: move?.time ?? null,
              treatment: booked, employeeId: treatment === "employee" ? employeeId : null, split: splitChoice })
          : await editVesselCount({ id: edit.id, actual: Number(actual), reason, treatment: booked, employeeId: treatment === "employee" ? employeeId : null,
              note, ...(move ?? {}) });
        toast.success(edit.status === "pending" ? `${edit.number}: عُدّلت وما زالت تنتظر الموافقة`
          : `${edit.number}: أُلغيت في يومها وسُجلت ${r.number ?? "تسوية جديدة"} بدلها`);
      } else {
        const args = {
          branchId, method, actual: Number(actual), note, date: canBackCount && date !== cairoTodayDay() ? date : null, time: canBackCount && time ? time : null,
          treatment: isOwner && treatment ? treatment : null, employeeId: treatment === "employee" ? employeeId : null, reason,
        };
        const r = split ? await submitVesselCountSplit({ ...args, lines: countSplitLines(numbers, typed), split: splitChoice }) : await submitVesselCount(args);
        toast.success(r.status === "pending"
          ? `أُرسلت التسوية ${r.number} إلى المالك — ولن يتغير الوعاء إلا بعد موافقته`
          : Math.abs(r.difference) < 0.01 ? `${r.number}: الوعاء مطابق` : `${r.number}: تمت تسوية الوعاء${r.voucher ? ` — السند ${r.voucher}` : ""}`);
      }
      onOpenChange(false); reset(); onDone?.();
      window.dispatchEvent(new Event("treasury:refresh"));
    } catch (e: any) {
      toast.error(rpcErrorText(e, edit ? "تعديل التسوية" : "تسوية الوعاء"));
    } finally { setSaving(false); }
  };

  return (
    <FormShell open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) reset(); }} busy={saving} testId={edit ? "vc-edit-dialog" : "vessel-count-dialog"}
      icon={<Scale className="h-5 w-5" />} title={edit ? `تعديل التسوية ${edit.number} — عدّ الأموال التي معك` : "تسوية الوعاء — عدّ الأموال التي معك"}
      description={edit
        ? (edit.status === "pending" ? "التسوية تنتظر الموافقة ولم تُسجَّل بعد — تتغير هنا مباشرة وتبقى تنتظر الموافقة."
          : `تُلغى ${edit.number} في يومها ويُعكس سندها${edit.treatment === "employee" ? " والسلفة التي على الموظف" : ""}، وتُسجَّل تسوية جديدة بالبيانات الجديدة في نفس الوقت.`)
        : isOwner ? "اكتب الأموال الموجودة فعلاً في الوعاء — النظام يُضبط عليها، وتختار كيف يُسجَّل الفرق."
          : "اكتب الأموال الموجودة فعلاً في الوعاء — تُرسل للمالك، ولن يتغير الوعاء إلا بعد موافقته."}
      chips={vessel ? [{ label: shared ? "في المحفظة كلها" : "في النظام", value: systemNow === null ? "…" : formatEGP(systemNow), testId: "vc-system" },
        ...(backdated || isEdit ? [{ label: "وقت العدّ", value: `${formatDate(date)}${time ? ` — ${time}` : " (آخر اليوم)"}` }] : [])] : []}
      primaryLabel={edit ? "حفظ التعديل" : isOwner ? "سجّل التسوية" : "أرسل للمالك"} primaryTestId={edit ? "vc-edit-go" : "vc-submit"} blocked={pending}
      onPrimary={() => (pending ? toast.error("توجد تسوية لهذا الوعاء بانتظار موافقة المالك") : submit())}
      problem={problemNow}
      showProblem={!!method}
      reviewBranchId={branchId} review={() => ({
        title: edit ? `تعديل التسوية ${edit.number}` : "تسوية الوعاء",
        rows: [...reviewBase(date, time),
          { label: "الوعاء", value: vessel?.label ?? method },
          { label: "في النظام", value: systemNow === null ? "—" : formatEGP(systemNow) },
          { label: "الموجود فعلاً", value: formatEGP(Number(actual) || 0) },
          diff !== null && Math.abs(diff) >= 0.01 && { label: "الفرق", value: `${fmtSigned(diff)} (${diff < 0 ? "عجز" : "زيادة"})` },
          treatment && { label: "يُسجَّل كـ", value: `${TREATMENT_LABEL[treatment as Treatment]}${treatment === "employee" && employeeId ? " — على الموظف" : ""}` },
          { label: "السبب", value: reason.trim() },
          { label: "ملاحظات", value: note.trim() }],
        amount: Number(actual) || 0, amountLabel: "الموجود فعلاً",
        effects: systemNow === null ? [] : [{ label: vessel?.label ?? method, before: systemNow, after: isOwner || isEdit ? Number(actual) || 0 : undefined, warn: (diff ?? 0) < 0 }],
        note: !isOwner && !isEdit ? "تُرسل للمالك — لا يتغير الوعاء إلا بعد موافقته." : edit ? `تُلغى ${edit.number} في يومها وتُسجَّل تسوية جديدة بالبيانات الجديدة.` : undefined,
      })}>
      <ShellField label="الوعاء" required hint={edit && numbers.length ? "وعاء التسوية — لتغييره ألغِ التسوية وسجّل واحدة جديدة" : "الوعاء الذي عددت أمواله"}>
        <Select value={method} onValueChange={(v) => { setMethod(v); setTreatment(""); setTyped({}); }} disabled={!!edit && numbers.length > 0}>
          <SelectTrigger className="h-11" data-testid="vc-method"><SelectValue placeholder="اختر الوعاء" /></SelectTrigger>
          <SelectContent>
            {(edit && !vessels.some((v) => v.method === edit.method) ? [{ method: edit.method, label: edit.label, balance: 0 }, ...vessels] : vessels).map((v) => (
              <SelectItem key={v.method} value={v.method}>{v.label}{edit ? "" : ` — في النظام ${formatEGP(v.balance)}`}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </ShellField>
      {vessel && (
        <AmountField id="vc-actual" label="الأموال الفعلية" required value={actual} onChange={(v) => { setActual(v); }}
          testId="vc-actual" hint={numbers.length ? "اكتب المبلغ كله، ثم وزّعه على الأرقام بالأسفل" : "ما عددته بيدك الآن في هذا الوعاء"} />
      )}
      {vessel && split && (
        <ShellField label="وزّع الأموال على الأرقام" required
          hint="اكتب رصيد كل رقم الآن. الرقم المتروك فارغًا يبقى على رصيده، والرقم الأحمر (رصيده سالب) يجب كتابته ولو صفرًا. الرقم «المشترك» محفظة واحدة: اكتب ما فيها كلها.">
          <div className="rounded-lg border divide-y" data-testid="vc-numbers">
            {numbers.map((n) => {
              const bal = lineBalance(n);
              const neg = bal < 0;
              const missing = split.negativesMissing.some((m) => m.id === n.id);
              const oth = n.shared ? (n.others ?? []) : [];
              return (
                <div key={n.id} className={cn("flex items-center gap-3 p-2.5", neg && "bg-destructive/5")} data-testid={`vc-num-${n.id}`}>
                  <div className="min-w-0 flex-1">
                    <div className={cn("truncate text-sm font-medium", neg && "text-destructive")}>{n.holder ?? "—"}
                      {n.shared && <span className="ms-1 rounded bg-primary/10 px-1 text-[10px] text-primary">مشترك</span>}
                      {!n.active && <span className="ms-1 text-xs text-muted-foreground">(موقوف)</span>}</div>
                    <div className="text-xs text-muted-foreground tabular-nums" dir="ltr">{n.number}</div>
                  </div>
                  <div className={cn("w-44 text-xs tabular-nums", neg ? "text-destructive font-semibold" : "text-muted-foreground")} data-testid={`vc-num-sys-${n.id}`}>
                    <div>{n.shared ? "في المحفظة كلها" : "في النظام"} {formatEGP(bal)}</div>
                    {oth.length > 0 && (
                      <div className="truncate text-[10px] font-normal text-muted-foreground" title={oth.map((o) => `${o.branch}: ${formatEGP(o.balance)}`).join(" · ")}>
                        منها في فروع أخرى: {oth.map((o) => `${o.branch.replace(/^(مكتب ومخزن|معرض|فرع)\s+/, "")} ${formatEGP(o.balance)}`).join(" · ")}
                      </div>
                    )}
                  </div>
                  <Input inputMode="decimal" value={typed[n.id] ?? ""} placeholder={neg ? "اكتب رصيده" : "فارغ = كما هو"}
                    onChange={(e) => { setTyped((st) => ({ ...st, [n.id]: e.target.value })); }}
                    className={cn("h-9 w-32 font-bold", missing && "border-destructive")} aria-label={`رصيد الرقم ${n.number ?? n.holder ?? ""}`}
                    data-testid={`vc-num-input-${n.id}`} />
                </div>
              );
            })}
          </div>
          <div data-testid="vc-split-counter" className={cn("mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 text-sm font-semibold",
            split.state === "done" ? "border-success/40 bg-success/10 text-success" : "border-destructive/40 bg-destructive/10 text-destructive")}>
            <span>الموزّع على الأرقام: <span className="tabular-nums">{formatEGP(split.total)}</span></span>
            <span>{split.invalid || !split.written || split.negativesMissing.length || !split.hasActual ? countSplitProblem(split)
              : split.state === "done" ? "وُزِّع بالكامل" : split.state === "over" ? `زيادة في التوزيع ${formatEGP(-split.left)}`
              : `المتبقي للتوزيع ${formatEGP(split.left)}`}</span>
          </div>
        </ShellField>
      )}
      {pending && <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs">توجد تسوية لهذا الوعاء بانتظار موافقة المالك — انتظر ردّه أولاً.</div>}
      {diff !== null && systemNow !== null && (
        <EffectBox testId="vc-effect" note={!isOwner && !isEdit && Math.abs(diff) >= 0.01 ? "ستُرسل التسوية إلى المالك، وهو الذي يحدد كيف يُسجَّل الفرق." : undefined}>
          <EffectLine label={shared ? "المحفظة كلها" : "الوعاء"} before={formatEGP(systemNow)} after={formatEGP(Number(actual))} warn={diff < 0} />
          <div data-testid="vc-diff" className={cn("rounded-lg border p-2.5 font-semibold",
            Math.abs(diff) < 0.01 ? "border-success/40 bg-success/10 text-success"
              : diff < 0 ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-primary/40 bg-primary/10 text-primary")}>
            {differenceText(diff, formatEGP)}
          </div>
        </EffectBox>
      )}
      {moves.length > 0 && (
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-xs space-y-1.5" data-testid="vc-moves">
          <div className="font-semibold">محفظة مشتركة: جزء كل فرع فيها — على الأرقام ومن غير رقم — ينتقل إلى {homeName} (تحويل بين الفروع — لا يؤثر على الربح)</div>
          {moves.map((m) => (
            <div key={m.branch_id} className="flex flex-wrap justify-between gap-2" data-testid={`vc-move-${m.branch_id}`}>
              <span>{m.branch}: جزؤه <b className="tabular-nums">{formatEGP(Math.abs(m.part))}</b>{m.part < 0 ? " بالسالب" : ""}
                {m.unassigned != null && Math.abs(m.unassigned) >= 0.01 && (
                  <span className="text-muted-foreground" data-testid={`vc-move-unassigned-${m.branch_id}`}> (منه {formatEGP(Math.abs(m.unassigned))}{m.unassigned! < 0 ? " بالسالب" : ""} على الورق من غير رقم)</span>
                )}</span>
              <span className="text-muted-foreground">{m.part > 0 ? `${homeName} عليه لـ${m.branch}` : `${m.branch} عليه لـ${homeName}`}</span>
            </div>
          ))}
        </div>
      )}
      {(isOwner || isEdit) && applied && diff !== null && Math.abs(diff) >= 0.01 && (
        <TreatmentPicker diff={diff} branchId={branchId} treatment={treatment} setTreatment={setTreatment}
          employeeId={employeeId} setEmployeeId={setEmployeeId} reason={reason} setReason={setReason} />
      )}
      {shared && (isOwner || isEdit) && applied && diff !== null && Math.abs(diff) >= 0.01 && (treatment === "prior_years" || treatment === "employee") && (
        <div className="rounded-lg border bg-muted/30 p-2.5 text-xs" data-testid="vc-split-home">الفرق كله يُسجَّل على {homeName}.</div>
      )}
      {shares && diff !== null && (
        <ShellField label={`${diff < 0 ? "العجز" : "الزيادة"} على أي فرع؟`} required>
          <div className="grid gap-2 sm:grid-cols-2">
            {SPLIT_MODES.map((o) => (
              <button key={o.value} type="button" data-testid={`vc-split-mode-${o.value}`} onClick={() => setSplitMode(o.value)}
                className={cn("rounded-lg border p-2.5 text-right transition-colors",
                  splitMode === o.value ? "border-primary bg-primary/10 ring-1 ring-primary" : "bg-background hover:bg-muted/50")}>
                <div className="font-semibold text-sm">{o.title}</div>
                <div className="text-xs text-muted-foreground">{o.effect}</div>
              </button>
            ))}
          </div>
          {splitMode === "one" && (
            <Select value={splitOne} onValueChange={setSplitOne}>
              <SelectTrigger className="mt-2" data-testid="vc-split-one"><SelectValue placeholder="اختر الفرع" /></SelectTrigger>
              <SelectContent>{branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
            </Select>
          )}
          <div className="mt-2 rounded-lg border divide-y" data-testid="vc-split-rows">
            {shares.rows.map((r) => (
              <div key={r.branch_id} className="flex items-center justify-between gap-2 p-2 text-sm" data-testid={`vc-split-row-${r.branch_id}`}>
                <span>{r.branch}{r.home ? " (فرع العدّ)" : ""}</span>
                {splitMode === "parts"
                  ? <Input inputMode="decimal" className="h-9 w-32 font-bold" value={splitTyped[r.branch_id] ?? ""} placeholder="0"
                      onChange={(e) => setSplitTyped((st) => ({ ...st, [r.branch_id]: e.target.value }))} data-testid={`vc-split-part-${r.branch_id}`}
                      aria-label={`نصيب ${r.branch}`} />
                  : <b className={cn("tabular-nums", r.share < 0 ? "text-destructive" : r.share > 0 ? "text-primary" : "text-muted-foreground")}>
                      {Math.abs(r.share) < 0.01 ? "لا شيء" : formatEGP(Math.abs(r.share))}</b>}
              </div>
            ))}
          </div>
        </ShellField>
      )}
      {edit && edit.status === "applied" && diff !== null && Math.abs(diff) < 0.01 && (
        <ShellField label="سبب التعديل" required>
          <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="vc-reason" />
          <CancelReasonChips value={reason} onChange={setReason} kind="edit" />
        </ShellField>
      )}
      {(
        <section className="grid gap-4 sm:grid-cols-2">
          <ShellField label={edit ? "تاريخ ووقت العدّ" : "التاريخ والوقت"} hint={canBackCount ? "اليوم والساعة التي عددت فيها" : "يُسجَّل العدّ بتاريخ وساعة الحفظ"} className="sm:col-span-2">
            <DateTimeBoxes date={date} onDate={setDate} time={time} onTime={setTime} min="2026-01-01" testId="vc" dateDisabled={!canBackCount} timeDisabled={!canBackCount} />
          </ShellField>
        </section>
      )}
      <ShellField label="ملاحظات"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></ShellField>
      {editLines.length > 0 && (
        <div className="rounded-md border p-2" data-testid="vc-edit-diff">
          <div className="mb-1 text-xs font-semibold text-muted-foreground">قبل ← بعد</div>
          {editLines.map((l) => <div key={l.label} className="flex justify-between gap-2 text-xs"><span>{l.label}</span><span><s className="text-muted-foreground">{l.before}</s> ← <b>{l.after}</b></span></div>)}
        </div>
      )}
    </FormShell>
  );
}

/** 0347: how the actual money of a count is spread on the vessel's numbers */
export function CountLines({ lines }: { lines: NonNullable<VesselCountRow["lines"]> }) {
  return (
    <div className="rounded-md border text-sm" data-testid="vc-lines">
      <div className="border-b bg-muted/40 px-2.5 py-1.5 text-xs font-semibold">التوزيع على الأرقام (يُطبَّق عند الموافقة)</div>
      {lines.map((l, i) => (
        <div key={i} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
          <span>{l.holder ?? "—"} <span className="text-xs text-muted-foreground tabular-nums" dir="ltr">{l.number}</span></span>
          <span className="font-semibold tabular-nums">{formatEGP(Number(l.target))}</span>
        </div>
      ))}
    </div>
  );
}

export function VesselCountsTable({ branchId, board, onDone, shared, onShared, filterSlot, view }: { branchId: string; board: VesselCountBoard | null; onDone?: () => void;
  /** «الحركات النشطة / الملغاة» above the till tabs (cancelled / refused counts in «الملغاة») */
  view?: TreasuryView;
  /** the page's one filter (period, search, amount, payment, notes) and its slot at the top */
  shared?: DocumentFilters; onShared?: (n: DocumentFilters) => void; filterSlot?: HTMLElement | null }) {
  const [decide, setDecide] = useState<VesselCountRow | null>(null);
  const [cancel, setCancel] = useState<VesselCountRow | null>(null);
  // 0327/0328 «تعديل» (owner only): the same form as the count (vessel, day, hour, money) — VesselCountEditDialog
  const [edit, setEdit] = useState<VesselCountRow | null>(null);
  const [treatment, setTreatment] = useState<Treatment | "">("");
  const [employeeId, setEmployeeId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const all = board?.counts ?? [];
  const sf = shared ?? EMPTY_DOCUMENT_FILTERS;
  const rows = useMemo(() => all.filter((r) => dayIn(r.date, sf.from, sf.to) && amountIn(r.actual, sf.amountMin, sf.amountMax)
    && searchHas([r.number, r.label, r.counted_by, r.employee, r.voucher], sf.q) && searchHas([r.reason, r.cancel_reason], sf.notes)
    && (!sf.payment || r.method === sf.payment) && (!view || vesselCountInView(r.status, view))), [all, sf, view]);
  const vesselOptions = useMemo(() => Array.from(new Map(all.map((r) => [r.method, r.label])).entries()).map(([value, label]) => ({ value, label })), [all]);
  const attCounts = useAttachmentCounts("vessel_count", rows.map((r) => r.id));
  const isOwner = !!board?.is_owner;
  const close = () => { setDecide(null); setCancel(null); setTreatment(""); setEmployeeId(""); setReason(""); };
  const openEdit = (r: VesselCountRow) => setEdit(r);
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
              <div className="leading-tight" title={r.parent ? `صُفِّر جزء الفرع من الأرقام المشتركة بالتسوية ${r.parent} — تتعدّل وتُلغى معها` : r.replaces ? `بدل ${r.replaces}` : r.replaced_by ? `عُدّلت إلى ${r.replaced_by}` : undefined}>
                <div className="font-mono text-primary">{r.number}</div>
                {r.replaces && <div className="text-[11px] text-muted-foreground whitespace-nowrap">بدل {r.replaces}</div>}
                {r.replaced_by && <div className="text-[11px] text-muted-foreground whitespace-nowrap">عُدّلت إلى {r.replaced_by}</div>}
                {r.parent && <div className="text-[11px] text-primary whitespace-nowrap" data-testid={`vc-parent-${r.number}`}>من {r.parent}</div>}
                {r.shared && <div className="text-[11px] text-primary whitespace-nowrap" data-testid={`vc-shared-${r.number}`}>محفظة مشتركة{r.home ? ` — عُدّت في ${r.home}` : ""}</div>}
              </div>) },
          { key: "date", header: "وقت العدّ", render: (r: VesselCountRow) => (
              <div className="leading-tight whitespace-nowrap" title={r.at ? new Date(r.at).toLocaleString("ar-EG", { timeZone: "Africa/Cairo" }) : undefined}>
                <div>{r.at ? shortDateTime(r.at) : formatDate(r.date)}</div>
                {/* 0328: something was written later with a moment before this count */}
                {r.drift != null && Math.abs(r.drift) >= 0.01 && (
                  <button type="button" onClick={() => isOwner && openEdit(r)} data-testid={`vc-drift-${r.number}`}
                    className="mt-0.5 rounded bg-warning/15 px-1 text-[11px] font-semibold text-warning"
                    title="حركة سُجّلت بعد العدّ ووقتها قبله — راجع التسوية">تغيّر بعدها {r.drift > 0 ? "+" : "−"}{formatEGP(Math.abs(r.drift))}</button>
                )}
              </div>) },
          { key: "label", header: "الوعاء", render: (r: VesselCountRow) => r.label },
          { key: "system", header: "في النظام", render: (r: VesselCountRow) => formatEGP(r.system) },
          { key: "actual", header: "الفعلي", render: (r: VesselCountRow) => formatEGP(r.actual) },
          { key: "difference", header: "الفرق", render: (r: VesselCountRow) => Math.abs(r.difference) < 0.01 ? <span className="text-success">مطابق</span>
              : <b className={r.difference < 0 ? "text-destructive" : "text-primary"}>{r.difference < 0 ? "عجز " : "زيادة "}{formatEGP(Math.abs(r.difference))}</b> },
          { key: "treatment", header: "تم تسجيل كـ", render: (r: VesselCountRow) => (
              <div className="leading-tight">
                {r.treatment
                  ? <span>{TREATMENT_LABEL[r.treatment]}{r.employee ? ` — ${r.employee}` : ""}{r.voucher ? <span className="font-mono text-xs text-muted-foreground"> ({r.voucher})</span> : null}</span> : "—"}
                {!!r.shares?.length && (
                  <div className="text-[11px] text-muted-foreground whitespace-nowrap" data-testid={`vc-shares-${r.number}`}
                    title={r.shares.map((x) => `${x.branch}: جزؤه ${formatEGP(Number(x.part))}${Math.abs(Number(x.share)) >= 0.01 ? ` ونصيبه ${formatEGP(Math.abs(Number(x.share)))}` : ""}`).join(" · ")}>
                    {r.shares.map((x) => `${x.branch.replace(/^(مكتب ومخزن|معرض|فرع)\s+/, "")}: ${Math.abs(Number(x.share)) >= 0.01 ? `نصيبه ${formatEGP(Math.abs(Number(x.share)))}` : `نُقل ${formatEGP(Math.abs(Number(x.part)))}`}`).join(" · ")}
                  </div>
                )}
              </div>) },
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
                  ["الرقم", r.number], ["وقت العدّ", r.at ? shortDateTime(r.at) : formatDate(r.date)], ["الوعاء", r.label],
                  ["في النظام", formatEGP(r.system)], ["الفعلي", formatEGP(r.actual)],
                  ["الفرق", Math.abs(r.difference) < 0.01 ? "مطابق" : `${r.difference < 0 ? "عجز" : "زيادة"} ${formatEGP(Math.abs(r.difference))}`],
                  ["تم تسجيل كـ", r.treatment ? `${TREATMENT_LABEL[r.treatment]}${r.employee ? ` — ${r.employee}` : ""}${r.voucher ? ` (${r.voucher})` : ""}` : "—"],
                  ["عدّها", r.counted_by ?? "—"], ["الحالة", STATUS_LABEL[r.status]],
                  ...(r.reason ? [["السبب", r.reason] as [string, string]] : []), ...(r.cancel_reason ? [["سبب الإلغاء", r.cancel_reason] as [string, string]] : []),
                ]} />
                {/* 0297: a photo of the transfer receipt / the counted money */}
                <AttachmentsDialogButton recordType="vessel_count" recordId={r.id} count={attCounts[r.id] ?? 0} />
                {isOwner && r.status === "pending" && <Button size="sm" variant="outline" onClick={() => setDecide(r)} data-testid={`vc-decide-${r.number}`}>وافق / ارفض</Button>}
                {isOwner && !r.parent && (r.status === "applied" || r.status === "pending") && <Button size="sm" variant="ghost" onClick={() => openEdit(r)} data-testid={`vc-edit-${r.number}`}>تعديل</Button>}
                {isOwner && !r.parent && r.status === "applied" && Math.abs(r.difference) >= 0.01 && <Button size="sm" variant="ghost" className="text-destructive" data-own-confirm="" onClick={() => setCancel(r)} data-testid={`vc-cancel-${r.number}`}>إلغاء</Button>}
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
              {!!decide.lines?.length && <CountLines lines={decide.lines} />}
              <div className={cn("rounded-md border p-2.5 font-semibold", decide.difference < 0 ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-primary/40 bg-primary/10 text-primary")}>
                {differenceText(Number(decide.difference), formatEGP)}
              </div>
              {Math.abs(decide.difference) >= 0.01
                ? <TreatmentPicker diff={Number(decide.difference)} branchId={branchId} treatment={treatment} setTreatment={setTreatment}
                    employeeId={employeeId} setEmployeeId={setEmployeeId} reason={reason} setReason={setReason} />
                : <div><FieldTitle>ملاحظة / سبب الرفض</FieldTitle><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1.5" /></div>}
                <CancelReasonChips value={reason} onChange={setReason} kind="reject" />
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

      <VesselCountForm open={!!edit} onOpenChange={(o) => { if (!o) setEdit(null); }} branchId={branchId} board={board} edit={edit} onDone={onDone} />

      <Dialog open={!!cancel} onOpenChange={(o) => { if (!o) close(); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>إلغاء التسوية {cancel?.number}</DialogTitle></DialogHeader>
          {cancel && <p className="text-sm text-muted-foreground leading-6">
            الوعاء «{cancel.label}» سيعود كما كان قبل التسوية ({cancel.difference < 0 ? "يزيد" : "يقل"} {formatEGP(Math.abs(cancel.difference))}) في يوم التسوية نفسه
            {cancel.treatment === "employee" ? "، وستُلغى السلفة التي على الموظف (إن لم تكن قد خُصمت بعد)" : ""}
            {cancel.shared ? "، ويعود جزء كل فرع في المحفظة المشتركة إلى فرعه في كل الفروع" : ""}.
          </p>}
          <div className="space-y-1.5"><Label>سبب الإلغاء *</Label><CancelReasonChips value={reason} onChange={setReason} /><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1.5" data-testid="vc-cancel-reason" /></div>
          <DialogFooter>
            <Button variant="outline" onClick={close}>رجوع</Button>
            <Button variant="destructive" onClick={doCancel} disabled={busy} data-testid="vc-cancel-go">إلغاء التسوية</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
