import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { formatEGP } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import { feeOf, type FeeMode } from "@/lib/paymentFee";
import { Ban, Pencil } from "lucide-react";
import { AmountField, EffectBox, EffectLine, FormShell, ShellField } from "@/components/forms/FormShell";
import { PaymentMethodPicker, emptyPaymentValue, type PaymentMethodValue } from "@/components/PaymentMethodPicker";
import { MONEY_TRANSFER_STATE_LABEL, graceLeft, moneyTransferState, sameAccountTransfer, transferEditDiff, transferEditMode } from "@/lib/treasuryTransfer";
import { cairoTodayDay } from "@/lib/cairoDate";

/** The owner's approval limits (0285): {money, goods}, 0 = none. */
export function useTransferLimits() {
  const [limits, setLimits] = useState({ money: 0, goods: 0 });
  useEffect(() => {
    supabase.rpc("get_transfer_approval_limits" as any).then(({ data }) => {
      if (data) setLimits({ money: Number((data as any).money) || 0, goods: Number((data as any).goods) || 0 });
    });
  }, []);
  return limits;
}

/** 0359: the hours after a receipt in which the sender's edit becomes a request (company setting, default 2) */
export function useTransferGraceHours() {
  const [hours, setHours] = useState(2);
  useEffect(() => {
    supabase.from("settings").select("value").eq("key", "transfer_edit_grace_hours").maybeSingle().then(({ data }) => {
      const v: any = (data as any)?.value;
      const h = typeof v === "number" ? v : Number(v?.hours);
      if (Number.isFinite(h) && h >= 0) setHours(h);
    });
  }, []);
  return hours;
}

/**
 * «تعديل التحويل» (0359, owner 2026-12-09): every field — amount, fee, the vessel / number it left from, the branch and the
 * number it goes to, the notes, the day (owner or «التاريخ والوقت»). Before receipt it is saved at once; after receipt
 * (within the grace) it goes as a request to the receiving branch and the owner; the owner saves at once.
 */
export function EditMoneyTransferDialog({ row, branchId, branches, vesselName, isOwner, canDate, graceHours, onClose, onDone }: {
  row: any | null; branchId: string; branches: { id: string; name: string }[]; vesselName: (m: string) => string;
  isOwner: boolean; canDate: boolean; graceHours: number; onClose: () => void; onDone: () => void;
}) {
  const [amount, setAmount] = useState("");
  const [pay, setPay] = useState<PaymentMethodValue>(emptyPaymentValue("cash"));
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!row) return;
    setAmount(String(Number(row.amount)));
    const m = (row.fee_mode as FeeMode) || (Number(row.fee_amount) > 0 ? "fixed" : "none");
    setPay({
      ...emptyPaymentValue((row.payment_method ?? "cash") as any),
      transfer_from_account: row.transfer_from_account ?? undefined, transfer_to_account: row.transfer_to_account ?? undefined,
      fee_mode: m, fee_value: m === "none" ? "" : String(row.fee_value ?? row.fee_amount ?? ""), fee_amount: Number(row.fee_amount) || 0,
    });
    setTo(row.to_branch_id ?? ""); setNote(row.reason ?? ""); setDate(row.transfer_date ?? ""); setReason("");
  }, [row]);
  if (!row) return null;
  const mode = transferEditMode(row, { isOwner, graceHours });
  const amt = Number(amount) || 0;
  const sameAcc = sameAccountTransfer(pay.transfer_from_account, pay.transfer_to_account);
  const feeMode: FeeMode = pay.method === "cash" || sameAcc ? "none" : (pay.fee_mode ?? "none");
  const fee = feeMode === "none" ? 0 : feeOf(pay.method, amt, feeMode, pay.fee_value ?? "");
  const nameOf = (id: string) => branches.find((b) => b.id === id)?.name ?? (id === row.to_branch_id ? row.to_branch?.name : "") ?? "—";
  const diff = transferEditDiff(
    { amount: Number(row.amount), fee: Number(row.fee_amount) || 0, method: row.payment_method ?? "cash", from_account: row.transfer_from_account,
      to_branch: row.to_branch_id, to_account: row.transfer_to_account, note: row.reason, date: row.transfer_date },
    { amount: amt, fee, method: pay.method, from_account: pay.transfer_from_account || null, to_branch: to,
      to_account: pay.transfer_to_account || null, note: note.trim() || null, date: date || row.transfer_date },
    { branchName: nameOf, vesselName });
  const problem = !(amt > 0) ? "اكتب المبلغ" : !to ? "اختر الفرع" : !diff.length ? "لم يتغير شيء" : !reason.trim() ? "اكتب سبب التعديل" : null;
  const received = moneyTransferState(row) === "confirmed";
  const left = graceLeft(row, graceHours);
  const save = async () => {
    if (problem) return toast.error(problem);
    setBusy(true);
    const { data, error } = await supabase.rpc("edit_money_transfer_full" as any, {
      p_id: row.id, p_amount: amt, p_fee_mode: feeMode, p_fee_value: Number(pay.fee_value) || 0, p_method: pay.method,
      p_from_account: pay.transfer_from_account || null, p_to_branch: to, p_to_account: pay.transfer_to_account || null,
      p_note: note.trim() || null, p_date: date || null, p_reason: reason.trim(),
    } as any);
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success((data as any)?.pending ? "تم إرسال طلب التعديل — يوافق الفرع المستلم أو المالك" : "تم تعديل التحويل");
    onDone(); onClose();
  };
  return (
    <FormShell open onOpenChange={(o) => !o && onClose()} busy={busy} testId="edit-transfer-dialog" wide
      icon={<Pencil className="h-5 w-5" />} tone={mode === "request" ? "warning" : "primary"}
      title={`تعديل تحويل ${formatEGP(Number(row.amount))}`} subtitle={`إلى ${row.to_branch?.name ?? "الفرع"}${row.reference_number ? ` — ${row.reference_number}` : ""}`}
      description={row.approval_status === "waiting"
        ? "التحويل ما زال بانتظار موافقة المالك — يتغير الطلب نفسه، ولم تتحرك أي أموال."
        : mode === "request"
          ? `الفرع الآخر استلمه — التعديل يذهب طلبًا للفرع المستلم وللمالك، وأول من يرد يعتمد. باقي ${left} دقيقة من مدة السماح (${graceHours} ساعة).`
          : received
            ? "التحويل تم استلامه — يُعكس القديم من الجهتين في يومه ويُسجَّل الجديد في يوم التحويل، والفرع الآخر يُبلَّغ."
            : "تُلغى الحركة القديمة في يومها ويُسجَّل الجديد في يوم التحويل نفسه، والفرع الآخر يُبلَّغ."}
      chips={[{ label: "الحالة", value: MONEY_TRANSFER_STATE_LABEL[moneyTransferState(row)] }, { label: "التاريخ", value: row.transfer_date ?? "—" }]}
      primaryLabel={mode === "request" ? "إرسال طلب التعديل" : "حفظ التعديل"} onPrimary={save} problem={problem}
      showProblem={diff.length > 0 || reason !== ""} primaryTestId="edit-transfer-save"
      review={{ rows: [{ label: "سبب التعديل", value: reason.trim() }], effects: diff.map((d) => ({ label: d.label, before: d.before, after: d.after })) }}>
      <ShellField label="الفرع المستلم" htmlFor="et-to" required hint={to !== row.to_branch_id ? "فرع جديد — يستلمه من جديد ويخرج من الفرع القديم" : "يمكن تغييره"}>
        <select id="et-to" className="h-11 w-full rounded-md border border-border bg-background px-3 text-sm" value={to} onChange={(e) => setTo(e.target.value)} data-testid="edit-transfer-to">
          {branches.filter((b) => b.id !== branchId).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </ShellField>
      <AmountField id="et-amount" required value={amount} onChange={setAmount} testId="edit-transfer-amount" />
      <PaymentMethodPicker amount={amt} value={pay} onChange={setPay} label="الوعاء والأرقام" direction="both" />
      {canDate && (
        <ShellField label="تاريخ التحويل" hint="اليوم الذي خرجت فيه الأموال فعلاً">
          <Input type="date" value={date} max={cairoTodayDay()} onChange={(e) => setDate(e.target.value)} className="h-11" data-testid="edit-transfer-date" />
        </ShellField>
      )}
      <ShellField label="الملاحظات" hint="تظهر للفرع الآخر مع التحويل"><Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} data-testid="edit-transfer-note" /></ShellField>
      <EffectBox testId="edit-transfer-diff" note={mode === "request" ? "لا يتغير شيء الآن — ينتظر موافقة الفرع المستلم أو المالك." : undefined}>
        {diff.length ? diff.map((d) => <EffectLine key={d.label} label={d.label} before={d.before} after={d.after} />)
          : <div className="text-muted-foreground">غيّر أي خانة وستظهر هنا «قبل ← بعد».</div>}
      </EffectBox>
      <ShellField label="سبب التعديل" required>
        <CancelReasonChips value={reason} onChange={setReason} kind="edit" />
        <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1.5" data-testid="edit-transfer-reason" />
      </ShellField>
    </FormShell>
  );
}

/** 0359: the receiving branch or the owner answers a pending edit request — the first answer decides */
export function DecideTransferEditDialog({ req, row, branches, vesselName, onClose, onDone }: {
  req: any | null; row: any | null; branches: { id: string; name: string }[]; vesselName: (m: string) => string; onClose: () => void; onDone: () => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"" | "yes" | "no">("");
  useEffect(() => { setNote(""); }, [req]);
  if (!req) return null;
  const nameOf = (id: string) => branches.find((b) => b.id === id)?.name ?? "—";
  const diff = transferEditDiff(req.old_values, req.new_values, { branchName: nameOf, vesselName });
  const decide = async (approve: boolean) => {
    if (!approve && !note.trim()) return toast.error("اكتب سبب الرفض");
    setBusy(approve ? "yes" : "no");
    const { error } = await supabase.rpc("decide_transfer_edit" as any, { p_request: req.id, p_approve: approve, p_note: note.trim() || null } as any);
    setBusy("");
    if (error) return toast.error(rpcErrorText(error));
    toast.success(approve ? "تمت الموافقة وتعدّل التحويل" : "تم رفض التعديل");
    onDone(); onClose();
  };
  return (
    <FormShell open onOpenChange={(o) => !o && onClose()} busy={!!busy} testId="decide-transfer-edit" tone="warning"
      icon={<Pencil className="h-5 w-5" />} title="طلب تعديل تحويل — موافق؟"
      subtitle={row ? `${formatEGP(Number(row.amount))} من ${row.from_branch?.name ?? "—"} إلى ${row.to_branch?.name ?? "—"}` : undefined}
      description="الفرع المرسل يطلب تعديل تحويل تم استلامه. لو وافقت يتعدّل في يوم التحويل نفسه (خزنتك تتغير بالفرق)، ولو رفضت لا يتغير شيء. أول رد — منك أو من المالك — هو المعتمد."
      chips={[{ label: "السبب", value: req.reason }]}
      primaryLabel={busy === "yes" ? "جاري…" : "موافق"} onPrimary={() => decide(true)} primaryTestId="decide-transfer-yes"
      footerExtra={<Button variant="outline" className="text-destructive" disabled={!!busy} onClick={() => decide(false)} data-testid="decide-transfer-no">{busy === "no" ? "جاري…" : "رفض"}</Button>}>
      <EffectBox testId="decide-transfer-diff">
        {diff.map((d) => <EffectLine key={d.label} label={d.label} before={d.before} after={d.after} />)}
      </EffectBox>
      <ShellField label="ملاحظة / سبب الرفض" hint="مطلوبة عند الرفض">
        <CancelReasonChips value={note} onChange={setNote} />
        <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} className="mt-1.5" data-testid="decide-transfer-note" />
      </ShellField>
    </FormShell>
  );
}

/** «إلغاء التحويل» — by the sender, while it is not received (0285). */
export function CancelMoneyTransferDialog({ row, onClose, onDone }: { row: any | null; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setReason(""); }, [row]);
  if (!row) return null;
  const waiting = row.approval_status === "waiting";
  const received = moneyTransferState(row) === "confirmed";
  const save = async () => {
    if (!reason.trim()) return toast.error("اكتب سبب الإلغاء");
    setBusy(true);
    const { error } = await supabase.rpc("cancel_money_transfer" as any, { p_id: row.id, p_reason: reason.trim() } as any);
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success("تم إلغاء التحويل");
    onDone(); onClose();
  };
  return (
    <FormShell open onOpenChange={(o) => !o && onClose()} busy={busy} testId="cancel-transfer-dialog" tone="warning"
      icon={<Ban className="h-5 w-5" />} title={`إلغاء تحويل ${formatEGP(Number(row.amount))}`}
      subtitle={`من ${row.from_branch?.name ?? "—"} إلى ${row.to_branch?.name ?? "—"}`}
      description={waiting
        ? "التحويل ما زال بانتظار موافقة المالك — سيُزال من لديه ولم تُحرَّك أي أموال."
        : received
        ? `التحويل تم استلامه — يُعكس من الجهتين في يوم التحويل: يخرج ${formatEGP(Number(row.received_amount ?? row.amount))} من خزنة ${row.to_branch?.name ?? "الفرع المستلم"} ويعود ${formatEGP(Number(row.amount))}${Number(row.fee_amount) > 0 ? ` والعمولة ${formatEGP(Number(row.fee_amount))}` : ""} لخزنة ${row.from_branch?.name ?? "المرسل"}.`
        : `الـ ${formatEGP(Number(row.amount))}${Number(row.fee_amount) > 0 ? ` والعمولة ${formatEGP(Number(row.fee_amount))}` : ""} يعودون لخزنتك في يوم التحويل نفسه، والفرع الآخر يتم إبلاغه.`}
      primaryLabel="تأكيد الإلغاء" onPrimary={save} problem={reason.trim() ? null : "اكتب سبب الإلغاء"} showProblem={false}
      primaryTestId="cancel-transfer-save" review={{ rows: [{ label: "سبب الإلغاء", value: reason.trim() }], amount: Number(row.amount) }}>
      <ShellField label="سبب الإلغاء" required>
        <CancelReasonChips value={reason} onChange={setReason} />
        <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1.5" data-testid="cancel-transfer-reason" />
      </ShellField>
    </FormShell>
  );
}
