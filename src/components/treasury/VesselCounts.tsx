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
  cancelVesselCount, countDifference, countProblem, decideVesselCount, differenceText,
  fetchVesselCountBoard, STATUS_LABEL, submitVesselCount, TREATMENT_LABEL, treatmentOptions, vesselBalancePreview,
  type Treatment, type VesselCountBoard, type VesselCountRow,
} from "@/lib/vesselCount";
import { AmountField, EffectBox, EffectLine, FormShell, ShellField } from "@/components/forms/FormShell";
import { VesselCountEditDialog } from "@/components/treasury/VesselCountEditDialog";
import { shortDateTime } from "@/lib/shiftRows";
import { Scale } from "lucide-react";
import { SlipActions } from "@/components/treasury/SlipActions";
import { AttachmentsDialogButton } from "@/components/AttachmentsDialogButton";
import { useAttachmentCounts } from "@/hooks/useAttachmentCounts";
import { toast } from "sonner";
import { countSplitLines, countSplitOf, countSplitProblem, fetchCountNumbers, submitVesselCountSplit, type CountNumber } from "@/lib/vesselCountSplit";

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
  // 0328: the hour of an old count (owner) — «في النظام» is read at that moment
  const [time, setTime] = useState("");
  const [atBalance, setAtBalance] = useState<number | null>(null);
  const [treatment, setTreatment] = useState<Treatment | "">("");
  const [employeeId, setEmployeeId] = useState("");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  // 0347: a vessel with numbers — the actual money is spread on them (sum = actual, negatives written)
  const [numbers, setNumbers] = useState<CountNumber[]>([]);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const isOwner = !!board?.is_owner;
  // 0330: an earlier day / a typed hour — the owner, or «تسوية وعاء بتاريخ أو ساعة قديمة» opened by him in this branch
  const { canInBranch } = useAuth();
  const canBackCount = isOwner || canInBranch("count_backdate.create", branchId);
  const backdated = canBackCount && (date !== cairoTodayDay() || !!time);
  useEffect(() => {
    setAtBalance(null);
    if (!open || !method || !backdated) return;
    let live = true;
    const t = setTimeout(() => { vesselBalancePreview(branchId, method, date, time || null).then((b) => { if (live) setAtBalance(b); }).catch(() => {}); }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [open, branchId, method, date, time, backdated]);
  useEffect(() => {
    if (!open || !method || method === "cash") { setNumbers([]); return; }
    let live = true;
    const t = setTimeout(() => {
      fetchCountNumbers(branchId, method, backdated ? date : null, backdated && time ? time : null)
        .then((n) => { if (live) setNumbers(n); }).catch(() => { if (live) setNumbers([]); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [open, branchId, method, date, time, backdated]);
  if (!board?.can_count) return null;
  const vessel = board.vessels.find((v) => v.method === method);
  const systemNow = vessel ? (backdated ? atBalance : Number(vessel.balance)) : null;
  const diff = vessel && systemNow !== null && actual.trim() !== "" && Number(actual) >= 0 ? countDifference(systemNow, Number(actual)) : null;
  const pending = board.counts.some((c) => c.method === method && c.status === "pending");
  const split = vessel && numbers.length ? countSplitOf(numbers, typed, actual) : null;
  const problemNow = pending ? "توجد تسوية مستنية موافقة المالك"
    : countProblem({ method, actual, isOwner, diff, treatment, employeeId, reason }) ?? (split ? countSplitProblem(split) : null);

  const reset = () => { setTyped({}); setNumbers([]); setMethod(""); setActual(""); setNote(""); setTreatment(""); setEmployeeId(""); setReason(""); setDate(cairoTodayDay()); setTime(""); };
  const submit = async () => {
    const p = countProblem({ method, actual, isOwner, diff, treatment, employeeId, reason }) ?? (split ? countSplitProblem(split) : null);
    if (p) return toast.error(p);
    setSaving(true);
    try {
      const args = {
        branchId, method, actual: Number(actual), note, date: canBackCount && date !== cairoTodayDay() ? date : null, time: canBackCount && time ? time : null,
        treatment: isOwner && treatment ? treatment : null, employeeId: treatment === "employee" ? employeeId : null, reason,
      };
      const r = split ? await submitVesselCountSplit({ ...args, lines: countSplitLines(numbers, typed) }) : await submitVesselCount(args);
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
      <FormShell open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }} busy={saving} testId="vessel-count-dialog"
        icon={<Scale className="h-5 w-5" />} title="تسوية الوعاء — عدّ الأموال التي معك"
        description={isOwner ? "اكتب الأموال الموجودة فعلاً في الوعاء — النظام يُضبط عليها، وتختار كيف يُسجَّل الفرق."
          : "اكتب الأموال الموجودة فعلاً في الوعاء — تُرسل للمالك، ولن يتغير الوعاء إلا بعد موافقته."}
        chips={vessel ? [{ label: "في النظام", value: systemNow === null ? "…" : formatEGP(systemNow), testId: "vc-system" },
          ...(backdated ? [{ label: "وقت العدّ", value: `${formatDate(date)}${time ? ` — ${time}` : " (آخر اليوم)"}` }] : [])] : []}
        primaryLabel={isOwner ? "سجّل التسوية" : "أرسل للمالك"} primaryTestId="vc-submit" blocked={pending}
        onPrimary={() => (pending ? toast.error("توجد تسوية للوعاء هذا مستنية موافقة المالك") : submit())}
        problem={problemNow}
        showProblem={!!method}>
        <ShellField label="الوعاء" required hint="الوعاء الذي عددت أمواله">
          <Select value={method} onValueChange={(v) => { setMethod(v); setTreatment(""); setTyped({}); }}>
            <SelectTrigger className="h-11" data-testid="vc-method"><SelectValue placeholder="اختر الوعاء" /></SelectTrigger>
            <SelectContent>
              {board.vessels.map((v) => (
                <SelectItem key={v.method} value={v.method}>{v.label} — في النظام {formatEGP(v.balance)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </ShellField>
        {vessel && (
          <AmountField id="vc-actual" label="الأموال الفعلية" required value={actual} onChange={(v) => { setActual(v); setTreatment(""); }}
            testId="vc-actual" hint={numbers.length ? "اكتب المبلغ كله، ثم وزّعه على الأرقام بالأسفل" : "ما عددته بيدك الآن في هذا الوعاء"} />
        )}
        {vessel && split && (
          <ShellField label="وزّع الأموال على الأرقام" required
            hint="اكتب رصيد كل رقم الآن. الرقم المتروك فارغًا يبقى على رصيده، والرقم الأحمر (رصيده سالب) يجب كتابته ولو صفرًا.">
            <div className="rounded-lg border divide-y" data-testid="vc-numbers">
              {numbers.map((n) => {
                const neg = n.balance < 0;
                const missing = split.negativesMissing.some((m) => m.id === n.id);
                return (
                  <div key={n.id} className={cn("flex items-center gap-3 p-2.5", neg && "bg-destructive/5")} data-testid={`vc-num-${n.id}`}>
                    <div className="min-w-0 flex-1">
                      <div className={cn("truncate text-sm font-medium", neg && "text-destructive")}>{n.holder ?? "—"}{!n.active && <span className="ms-1 text-xs text-muted-foreground">(موقوف)</span>}</div>
                      <div className="text-xs text-muted-foreground tabular-nums" dir="ltr">{n.number}</div>
                    </div>
                    <div className={cn("w-28 text-xs tabular-nums", neg ? "text-destructive font-semibold" : "text-muted-foreground")}>
                      في النظام {formatEGP(n.balance)}
                    </div>
                    <Input inputMode="decimal" value={typed[n.id] ?? ""} placeholder={neg ? "اكتب رصيده" : "فارغ = كما هو"}
                      onChange={(e) => { setTyped((s) => ({ ...s, [n.id]: e.target.value })); }}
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
        {pending && <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs">توجد تسوية للوعاء هذا مستنية موافقة المالك — انتظر ردّه أولاً.</div>}
        {diff !== null && systemNow !== null && (
          <EffectBox testId="vc-effect" note={!isOwner && Math.abs(diff) >= 0.01 ? "ستُرسل التسوية إلى المالك، وهو الذي يحدد كيف يُسجَّل الفرق." : undefined}>
            <EffectLine label="الوعاء" before={formatEGP(systemNow)} after={formatEGP(Number(actual))} warn={diff < 0} />
            <div data-testid="vc-diff" className={cn("rounded-lg border p-2.5 font-semibold",
              Math.abs(diff) < 0.01 ? "border-success/40 bg-success/10 text-success"
                : diff < 0 ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-primary/40 bg-primary/10 text-primary")}>
              {differenceText(diff, formatEGP)}
            </div>
          </EffectBox>
        )}
        {isOwner && diff !== null && (
          <TreatmentPicker diff={diff} branchId={branchId} treatment={treatment} setTreatment={setTreatment}
            employeeId={employeeId} setEmployeeId={setEmployeeId} reason={reason} setReason={setReason} />
        )}
        {canBackCount && (
          <section className="grid gap-4 sm:grid-cols-2">
            <ShellField label="التاريخ" hint="اليوم الذي عددت فيه">
              <Input type="date" value={date} max={cairoTodayDay()} min="2026-01-01" onChange={(e) => setDate(e.target.value)} className="h-11" data-testid="vc-date" />
            </ShellField>
            <ShellField label="الساعة" hint={time ? "" : date === cairoTodayDay() ? "فارغة = الآن" : "فارغة = آخر اليوم"}>
              <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="h-11" data-testid="vc-time" />
            </ShellField>
          </section>
        )}
        <ShellField label="ملاحظات"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></ShellField>
      </FormShell>
    </>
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

export function VesselCountsTable({ branchId, board, onDone, shared, onShared, filterSlot }: { branchId: string; board: VesselCountBoard | null; onDone?: () => void;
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
    && (!sf.payment || r.method === sf.payment)), [all, sf]);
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
              <div className="leading-tight" title={r.replaces ? `بدل ${r.replaces}` : r.replaced_by ? `عُدّلت إلى ${r.replaced_by}` : undefined}>
                <div className="font-mono text-primary">{r.number}</div>
                {r.replaces && <div className="text-[11px] text-muted-foreground whitespace-nowrap">بدل {r.replaces}</div>}
                {r.replaced_by && <div className="text-[11px] text-muted-foreground whitespace-nowrap">عُدّلت إلى {r.replaced_by}</div>}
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
              {!!decide.lines?.length && <CountLines lines={decide.lines} />}
              <div className={cn("rounded-md border p-2.5 font-semibold", decide.difference < 0 ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-primary/40 bg-primary/10 text-primary")}>
                {differenceText(Number(decide.difference), formatEGP)}
              </div>
              {Math.abs(decide.difference) >= 0.01
                ? <TreatmentPicker diff={Number(decide.difference)} branchId={branchId} treatment={treatment} setTreatment={setTreatment}
                    employeeId={employeeId} setEmployeeId={setEmployeeId} reason={reason} setReason={setReason} />
                : <div><Label>ملاحظة / سبب الرفض</Label><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1.5" /></div>}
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

      <VesselCountEditDialog count={edit} branchId={branchId} vessels={board?.vessels ?? []} onClose={() => setEdit(null)} onDone={onDone} />

      <Dialog open={!!cancel} onOpenChange={(o) => { if (!o) close(); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>إلغاء التسوية {cancel?.number}</DialogTitle></DialogHeader>
          {cancel && <p className="text-sm text-muted-foreground leading-6">
            الوعاء «{cancel.label}» سيعود كما كان قبل التسوية ({cancel.difference < 0 ? "يزيد" : "يقل"} {formatEGP(Math.abs(cancel.difference))}) في يوم التسوية نفسه
            {cancel.treatment === "employee" ? "، وستُلغى السلفة التي على الموظف (إن لم تكن قد خُصمت بعد)" : ""}.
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
