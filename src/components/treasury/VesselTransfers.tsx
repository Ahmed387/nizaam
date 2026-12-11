import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { DateTimeBoxes } from "@/components/forms/DateTimeBoxes";
import { OptionHint } from "@/components/ui/OptionHint";
import { HINTS } from "@/lib/optionHintTexts";
import { vesselTransferInView } from "@/lib/treasuryView";
import { SlipActions } from "@/components/treasury/SlipActions";
import { cairoNowTime, moveTimeProblem } from "@/lib/movementTime";
import { AttachmentsDialogButton } from "@/components/AttachmentsDialogButton";
import { useAttachmentCounts } from "@/hooks/useAttachmentCounts";
import { VesselAccountSelect, useHasVesselAccounts } from "@/components/payments/VesselAccountSelect";
import { accountKey } from "@/lib/vesselAccounts";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { PermButton } from "@/contexts/PermCustomize";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PaymentProofInput } from "@/components/payments/PaymentProofInput";
import { uploadRecordAttachment } from "@/lib/attachmentUpload";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DataTable } from "@/components/DataTable";
import { useAuth } from "@/contexts/AuthContext";
import { cairoTodayDay } from "@/lib/cairoDate";
import { formatDate, formatEGP } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import { loadAllPaymentMethods, vesselTransferFee, type PaymentMethodOption } from "@/lib/paymentMethods";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { AmountField, EffectBox, EffectLine, FormShell, ShellField } from "@/components/forms/FormShell";
import { Repeat } from "lucide-react";
import { useReviewBase } from "@/components/review/ReviewBeforeSave";
import { FilterPortal } from "@/components/documents/FilterPortal";
import { UnifiedDocumentFilters, EMPTY_DOCUMENT_FILTERS, type DocumentFilters } from "@/components/documents/UnifiedDocumentFilters";
import { amountIn, dayIn, hasAny, searchHas } from "@/lib/listFilter";
import { useUserOptions } from "@/lib/docUsers";
import { fetchAllRows } from "@/lib/fetchAll";
import { toast } from "sonner";

type FeeMode = "none" | "fixed" | "percent";

/**
 * «تحويل بين الأوعية» (migration 0139): money moves between two vessels of ONE branch (cash ↔ wallet ↔ bank ↔ PayMob …).
 * The owner decides the fee each time — none, a fixed amount or a percentage — and the fee is an expense.
 * Server: `transfer_between_vessels` / `cancel_vessel_transfer` (cancel = both rows and the fee reversed on its own day).
 */
export function VesselTransferButton({ branchId, onDone }: { branchId: string; onDone?: () => void }) {
  const { isAdmin, hasRole, user, canInBranch } = useAuth();
  // 0330: an earlier day / a typed hour — owner / manager, or the «التاريخ والوقت» keys the owner opened in this branch
  const canBackdate = isAdmin || hasRole("owner") || canInBranch("doc_backdate.create", branchId);
  const canTime = isAdmin || hasRole("owner") || canInBranch("doc_time.create", branchId);
  const [open, setOpen] = useState(false);
  const [methods, setMethods] = useState<PaymentMethodOption[]>([]);
  const [from, setFrom] = useState("vodafone");
  const [to, setTo] = useState("cash");
  const [amount, setAmount] = useState("");
  const [feeMode, setFeeMode] = useState<FeeMode>("none");
  const [feeValue, setFeeValue] = useState("");
  const [date, setDate] = useState(cairoTodayDay());
  const [time, setTime] = useState("");   // 0328: the hour (owner / manager)
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  // owner 2026-12-03: the transfer receipt(s), uploaded on the transfer once it is saved
  const [proofs, setProofs] = useState<File[]>([]);
  // 0244: the account on each side (required on a vessel that has accounts; two accounts of one vessel allowed)
  const [fromAcc, setFromAcc] = useState("");
  const [toAcc, setToAcc] = useState("");
  const fromHasAcc = useHasVesselAccounts(from);
  const toHasAcc = useHasVesselAccounts(to);
  const sameSide = from === to && (!fromHasAcc || !fromAcc || accountKey(fromAcc) === accountKey(toAcc));

  useEffect(() => { if (open) loadAllPaymentMethods(true).then((m) => setMethods(m.filter((x) => x.is_enabled && (x.access ?? "use") === "use"))); }, [open]);
  const label = (k: string) => methods.find((m) => m.value === k)?.label ?? k;
  const base = useReviewBase(branchId);
  const fee = vesselTransferFee(Number(amount) || 0, feeMode, Number(feeValue) || 0);
  const problem = !(Number(amount) > 0) ? "اكتب المبلغ" : fromHasAcc && !fromAcc ? "اختر الحساب الذي سيتم تحويله منه"
    : toHasAcc && !toAcc ? "اختر الحساب الذي سيتم تحويله عليه" : sameSide ? "اختر وعاءين مختلفين أو حسابين مختلفين في نفس الوعاء" : null;

  const submit = async () => {
    const a = Number(amount);
    if (!(a > 0)) return toast.error("اكتب المبلغ");
    if (fromHasAcc && !fromAcc) return toast.error("اختر الحساب الذي سيتم تحويله منه");
    if (toHasAcc && !toAcc) return toast.error("اختر الحساب الذي سيتم تحويله عليه");
    if (sameSide) return toast.error("اختر وعاءين مختلفين أو حسابين مختلفين في نفس الوعاء");
    const tm = canTime ? time : "";
    const tp = moveTimeProblem(date || cairoTodayDay(), tm, cairoTodayDay(), cairoNowTime());
    if (tp) return toast.error(tp);
    setSaving(true);
    const { data: made, error } = await supabase.rpc((tm ? "transfer_between_vessels_at" : "transfer_between_vessels") as any, {
      ...(tm ? { p_time: tm } : {}),
      p_branch: branchId, p_from: from, p_to: to, p_amount: a, p_fee_mode: feeMode, p_fee_value: Number(feeValue) || 0,
      p_date: date || null, p_notes: notes.trim() || null,
      p_from_account: fromHasAcc ? fromAcc : null, p_to_account: toHasAcc ? toAcc : null,
    } as any);
    setSaving(false);
    if (error) return toast.error(rpcErrorText(error, "التحويل بين الأوعية"));
    const madeId = (made as any)?.id as string | undefined;
    if (madeId && proofs.length) {
      let bad = 0;
      for (const f of proofs) { try { await uploadRecordAttachment("vessel_transfer", madeId, f, user?.id); } catch { bad++; } }
      if (bad) toast.error(`تم التحويل لكن لم يُرفع ${bad} من المرفقات — أضفها من زر 📎 في الجدول`);
    }
    toast.success(`تم تحويل ${formatEGP(a)} من ${label(from)} إلى ${label(to)}${fee > 0 ? ` — العمولة ${formatEGP(fee)} مصروف` : ""}`);
    setOpen(false); setAmount(""); setFromAcc(""); setToAcc(""); setFeeMode("none"); setFeeValue(""); setNotes(""); setProofs([]); setDate(cairoTodayDay()); setTime("");
    onDone?.();
  };

  return (
    <>
      {/* its own «ظاهر / مخفي» switch on the till page (owner 2026-12-04) */}
      <PermButton label="تحويل بين الأوعية"><Button variant="outline" onClick={() => setOpen(true)}><Repeat className="w-4 h-4 ml-1" /> تحويل بين الأوعية</Button></PermButton>
      <FormShell open={open} onOpenChange={setOpen} busy={saving} testId="vessel-transfer-dialog"
        icon={<Repeat className="h-5 w-5" />} title="تحويل بين أوعية الفرع"
        description="الأموال تنتقل بين وعاءين في نفس الفرع (نقدي ↔ محفظة ↔ بنك …). العمولة — لو وُجدت — تُسجَّل مصروف «عمولات تحويل»."
        chips={[{ label: "من", value: label(from) }, { label: "إلى", value: label(to) }, ...(fee > 0 ? [{ label: "العمولة", value: formatEGP(fee) }] : [])]}
        primaryLabel="تحويل" onPrimary={submit} primaryTestId="vessel-transfer-save" problem={problem} showProblem={amount !== ""}
        reviewBranchId={branchId} review={() => ({
          title: "تحويل بين الأوعية",
          rows: [...base(date, canTime ? time : ""),
            { label: "من", value: `${label(from)}${fromAcc ? ` — ${fromAcc}` : ""}` },
            { label: "إلى", value: `${label(to)}${toAcc ? ` — ${toAcc}` : ""}` },
            { label: "العمولة", value: fee > 0 ? `${formatEGP(fee)} (مصروف «عمولات تحويل» من ${label(from)})` : "من غير عمولة" },
            { label: "ملاحظات", value: notes.trim() },
            proofs.length > 0 && { label: "المرفقات", value: proofs.map((f) => f.name).join("، ") }],
          amount: Number(amount) || 0, day: date,
          effects: [
            { label: label(from), after: `− ${formatEGP((Number(amount) || 0) + fee)}` },
            { label: label(to), after: `+ ${formatEGP(Number(amount) || 0)}` },
          ],
          note: "إجمالي الخزينة يقل بالعمولة فقط.",
        })}>
        <section className="grid gap-4 sm:grid-cols-2">
          <ShellField label="من" hint="الوعاء الذي ستخرج منه الأموال">
            <Select value={from} onValueChange={(v) => { setFrom(v); setFromAcc(""); }}>
              <SelectTrigger className="h-11"><SelectValue /></SelectTrigger>
              <SelectContent>{methods.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
            </Select>
            {fromHasAcc && <VesselAccountSelect sending method={from} value={fromAcc} onChange={setFromAcc} className="mt-1.5" />}
          </ShellField>
          <ShellField label="إلى" hint="الوعاء الذي ستدخل فيه">
            <Select value={to} onValueChange={(v) => { setTo(v); setToAcc(""); }}>
              <SelectTrigger className="h-11"><SelectValue /></SelectTrigger>
              <SelectContent>{methods.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
            </Select>
            {toHasAcc && <VesselAccountSelect method={to} value={toAcc} onChange={setToAcc} className="mt-1.5" />}
          </ShellField>
        </section>
        <AmountField id="vt-amount" value={amount} onChange={setAmount} testId="vessel-transfer-amount" hint="المبلغ الذي يصل للوعاء الآخر" />
        <ShellField label={<span className="inline-flex items-center gap-1">العمولة <OptionHint {...HINTS.vesselTransferFee} testId="hint-vessel-transfer-fee" /></span>}
          hint={feeMode === "none" ? "لا عمولة على هذا التحويل" : "تُخصم من الوعاء المحوِّل وتُسجَّل مصروفاً"}>
          <div className="grid grid-cols-3 gap-2">
            {([["none", "من غير عمولة"], ["fixed", "مبلغ ثابت"], ["percent", "نسبة %"]] as [FeeMode, string][]).map(([k, l]) => (
              <button key={k} type="button" onClick={() => setFeeMode(k)} aria-pressed={feeMode === k}
                className={`rounded-lg border-2 px-2 py-2 text-xs font-semibold transition ${feeMode === k ? "border-primary bg-primary/5 text-primary" : "border-border bg-background hover:border-primary/40"}`}>{l}</button>
            ))}
          </div>
          {feeMode !== "none" && (
            <Input type="number" min={0} step="0.01" value={feeValue} onChange={(e) => setFeeValue(e.target.value)} className="mt-2 h-11"
              placeholder={feeMode === "percent" ? "النسبة %" : "المبلغ بالجنيه"} />
          )}
        </ShellField>
        {(canBackdate || canTime) && (
          <section className="grid gap-4 sm:grid-cols-2">
            <ShellField label="التاريخ والوقت" hint="اليوم والساعة التي تم فيها التحويل فعلاً" className="sm:col-span-2">
              <DateTimeBoxes date={date} onDate={setDate} time={time} onTime={setTime} dateDisabled={!canBackdate} timeDisabled={!canTime} testId="vessel-transfer-moment" />
            </ShellField>
          </section>
        )}
        <ShellField label="ملاحظات"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></ShellField>
        <ShellField label={<>الإثبات <span className="font-normal text-muted-foreground text-xs">(إيصال التحويل — اختياري)</span></>}>
          <PaymentProofInput files={proofs} onChange={setProofs} disabled={saving} />
        </ShellField>
        {Number(amount) > 0 && !sameSide && (
          <EffectBox testId="vessel-transfer-effect" note={fee > 0 ? <>العمولة {formatEGP(fee)} تُسجَّل مصروف «عمولات تحويل».</> : "لا تتغير الدفاتر ولا الربح — الأوعية كلها نقدية."}>
            <EffectLine label={label(from)} before={<>يقل {formatEGP(Number(amount) + fee)}</>} />
            <EffectLine label={label(to)} before={<>يزيد {formatEGP(Number(amount))}</>} />
          </EffectBox>
        )}
      </FormShell>
    </>
  );
}

export function VesselTransfersTable({ branchId, canCancel, onPeriod, filterSlot, shared, onShared, view }: { branchId: string; canCancel: boolean; view?: "active" | "cancelled"; onPeriod?: (from: string, to: string) => void; filterSlot?: HTMLElement | null;
  shared?: DocumentFilters; onShared?: (n: DocumentFilters) => void }) {
  const [rows, setRows] = useState<any[]>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [cancelRow, setCancelRow] = useState<any | null>(null);
  const [reason, setReason] = useState("");
  // every transfer of the branch (it read the last 500 only) — the filter below runs on the whole list
  const load = () =>
    fetchAllRows<any>(() => (supabase.from("vessel_transfers" as any) as any).select("*").eq("branch_id", branchId)
      .order("transfer_date", { ascending: false }).order("created_at", { ascending: false }).order("id"))
      .then((data) => setRows(data ?? [])).catch(() => setRows([]));
  // unified filter (owner 2026-11-18): الرقم، الفترة، المبلغ، الملاحظات، من / إلى وعاء، الحالة، اللي سجّل التحويل
  const [af, setAfOwn] = useState<DocumentFilters>(EMPTY_DOCUMENT_FILTERS);
  // the page's one filter: its shared fields come in, the ones this tab shows go back out
  const setAf = (n: DocumentFilters) => { setAfOwn(n); onShared?.({ ...(shared ?? EMPTY_DOCUMENT_FILTERS), q: n.q, from: n.from, to: n.to, amountMin: n.amountMin, amountMax: n.amountMax, notes: n.notes, recipient: n.recipient }); };
  const sharedSig = shared ? [shared.q, shared.from, shared.to, shared.amountMin, shared.amountMax, shared.notes, shared.recipient].join("|") : "";
  useEffect(() => { if (shared) setAfOwn((a) => ({ ...a, q: shared.q, from: shared.from, to: shared.to, amountMin: shared.amountMin, amountMax: shared.amountMax, notes: shared.notes, recipient: shared.recipient })); }, [sharedSig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onPeriod?.(af.from ?? "", af.to ?? ""); }, [af.from, af.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const userOpts = useUserOptions(rows.map((r) => r.created_by));
  const shown = useMemo(() => rows.filter((r) =>
    searchHas([r.doc_number, r.notes, r.amount, r.fee_amount, labels[r.from_method] ?? r.from_method, labels[r.to_method] ?? r.to_method, r.status === "cancelled" ? "ملغي" : "تم", formatDate(r.transfer_date)], af.q) && dayIn(r.transfer_date, af.from, af.to) && amountIn(r.amount, af.amountMin, af.amountMax)
    && searchHas([r.notes], af.notes) && (!af.fromBranch || r.from_method === af.fromBranch) && (!af.toBranch || r.to_method === af.toBranch)
    && (!af.status || r.status === af.status) && (!af.recipient || r.created_by === af.recipient)
    && (!view || vesselTransferInView(r.status, view))
    && (!af.settleClass || (af.settleClass === "fee") === (Number(r.fee_amount || 0) > 0))), [rows, af, view]);
  useEffect(() => { load(); loadAllPaymentMethods().then((m) => setLabels(Object.fromEntries(m.map((x) => [x.value, x.label])))); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [branchId]);
  useRealtimeRefresh(["vessel_transfers"], load);
  const attIds = useMemo(() => rows.map((r) => r.id as string), [rows]);
  const attCounts = useAttachmentCounts("vessel_transfer", attIds);
  const lb = (k: string) => labels[k] ?? k;
  const total = useMemo(() => shown.filter((r) => r.status === "active").reduce((s, r) => s + Number(r.fee_amount || 0), 0), [shown]);
  const vesselOpts = useMemo(() => Object.entries(labels).map(([value, label]) => ({ value, label })), [labels]);

  const doCancel = async () => {
    if (!reason.trim()) return toast.error("اكتب سبب الإلغاء");
    const { error } = await supabase.rpc("cancel_vessel_transfer" as any, { p_id: cancelRow.id, p_reason: reason.trim() } as any);
    if (error) return toast.error(rpcErrorText(error, "إلغاء التحويل"));
    toast.success("تم إلغاء التحويل في يومه");
    setCancelRow(null); setReason(""); load();
  };

  return (
    <div className="space-y-2">
      {total > 0 && <div className="text-xs text-muted-foreground">إجمالي عمولات التحويل بين الأوعية: <b className="text-warning">{formatEGP(total)}</b></div>}
      <FilterPortal slot={filterSlot}><UnifiedDocumentFilters
        title="التحويلات بين الأوعية" noun="تحويل" shown={{ from: shown.length ? 1 : 0, to: shown.length, total: shown.length }}
        value={af} onChange={setAf} onReset={() => setAf(EMPTY_DOCUMENT_FILTERS)} hasAnyFilter={hasAny(af)}
        searchLabel="بحث برقم المستند" searchPlaceholder="VT00012" showAmount showNotes
        statusOptions={[{ value: "active", label: "تم" }, { value: "cancelled", label: "ملغي" }]}
        recipientOptions={userOpts} recipientLabel="من سجّل التحويل"
        extraFields={(d, set) => (
          <UnifiedDocumentFilters.Field label="العمولة">
            <UnifiedDocumentFilters.Select value={d.settleClass} options={[{ value: "fee", label: "بعمولة" }, { value: "nofee", label: "بدون عمولة" }]} onChange={(v) => set({ settleClass: v })} ariaLabel="العمولة" />
          </UnifiedDocumentFilters.Field>
        )}
        customField={(d, set) => (<>
          <UnifiedDocumentFilters.Field label="من وعاء"><UnifiedDocumentFilters.Select value={d.fromBranch} options={vesselOpts} onChange={(v) => set({ fromBranch: v })} ariaLabel="من وعاء" /></UnifiedDocumentFilters.Field>
          <UnifiedDocumentFilters.Field label="إلى وعاء"><UnifiedDocumentFilters.Select value={d.toBranch} options={vesselOpts} onChange={(v) => set({ toBranch: v })} ariaLabel="إلى وعاء" /></UnifiedDocumentFilters.Field>
        </>)} /></FilterPortal>
      <DataTable rows={shown} empty={hasAny(af) ? "لا توجد تحويلات بهذا الفلتر" : "لا توجد تحويلات بين الأوعية"}
        columns={[
          { key: "doc_number", header: "الرقم", render: (r: any) => <span className="font-mono text-primary">{r.doc_number ?? "—"}</span> },
          { key: "transfer_date", header: "التاريخ", render: (r: any) => formatDate(r.transfer_date) },
          { key: "from_method", header: "من", render: (r: any) => lb(r.from_method) },
          { key: "to_method", header: "إلى", render: (r: any) => lb(r.to_method) },
          { key: "amount", header: "المبلغ", render: (r: any) => <b>{formatEGP(r.amount)}</b> },
          { key: "fee_amount", header: "العمولة (مصروف)", render: (r: any) => Number(r.fee_amount) > 0 ? <span className="text-warning">{formatEGP(r.fee_amount)}</span> : "—" },
          { key: "notes", header: "ملاحظات", render: (r: any) => r.notes ?? "—" },
          { key: "status", header: "الحالة", render: (r: any) => r.status === "cancelled"
              ? <span className="text-xs text-destructive" title={r.cancel_reason ?? ""}>ملغي{r.cancel_reason ? ` — ${r.cancel_reason}` : ""}</span>
              : <span className="text-xs text-success">تم</span> },
          { key: "actions", header: "إجراءات", render: (r: any) => (
              <div className="flex items-center justify-center gap-1">
                {/* عرض + «إذن تحويل» A4 / 80مم (owner 2026-11-28) */}
                <SlipActions title={`إذن تحويل بين الأوعية ${r.doc_number ?? ""}`.trim()} testId={`vt-slip-${r.doc_number ?? r.id}`} lines={[
                  ["الرقم", r.doc_number ?? "—"], ["التاريخ", formatDate(r.transfer_date)], ["من", lb(r.from_method)], ["إلى", lb(r.to_method)],
                  ["المبلغ", formatEGP(r.amount)], ["العمولة (مصروف)", Number(r.fee_amount) > 0 ? formatEGP(r.fee_amount) : "—"],
                  ["ملاحظات", r.notes ?? "—"], ["الحالة", r.status === "cancelled" ? `ملغي${r.cancel_reason ? ` — ${r.cancel_reason}` : ""}` : "تم"],
                ]} />
                {/* 0297: a photo of the transfer receipt / the counted money */}
                <AttachmentsDialogButton recordType="vessel_transfer" recordId={r.id} count={attCounts[r.id] ?? 0} />
                {canCancel && r.status === "active" && <Button size="sm" variant="ghost" className="text-destructive" data-own-confirm="" onClick={() => setCancelRow(r)}>إلغاء</Button>}
              </div>) },
        ]} />
      <Dialog open={!!cancelRow} onOpenChange={(o) => { if (!o) setCancelRow(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>إلغاء التحويل بين الأوعية</DialogTitle></DialogHeader>
          {cancelRow && <p className="text-sm text-muted-foreground leading-6">
            سيعود {formatEGP(cancelRow.amount)} من {lb(cancelRow.to_method)} إلى {lb(cancelRow.from_method)}
            {Number(cancelRow.fee_amount) > 0 ? ` والعمولة ${formatEGP(cancelRow.fee_amount)}` : ""} في يوم التحويل نفسه.
          </p>}
          <div className="space-y-1.5"><Label>سبب الإلغاء *</Label><CancelReasonChips value={reason} onChange={setReason} /><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1.5" /></div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelRow(null)}>رجوع</Button>
            <Button variant="destructive" onClick={doCancel}>إلغاء التحويل</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
