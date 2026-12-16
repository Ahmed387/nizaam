import { RecordMoment } from "@/components/RecordMoment";
import { feeQuestionCheck } from "@/lib/feeQuestion";
import { CurrentBalance, useAccountNet } from "@/components/contact/CurrentBalance";
import { netAfter } from "@/lib/netBalance";
import { FeeField } from "@/components/payments/FeeField";
import { bearerOf, feeOf, partyAmount, vesselAmountOf, type FeeMode } from "@/lib/paymentFee";
import { useState, useEffect, useMemo } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { supabase } from "@/integrations/supabase/client";
import { fetchSideBalance } from "@/lib/ledger";
import { toast } from "sonner";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import {
  TransferFee,
  PAYMENT_METHOD_OPTIONS,
  loadTransferFees,
  feeChoosable,
  calculateFee,
  methodRequiresReference,
  methodReceiverLabel,
  methodSenderLabel,
  validateTransferPayment,
} from "@/lib/paymentMethods";
import { formatEGP } from "@/lib/format";
import { attachPaymentProofs, proofClock } from "@/lib/paymentProofs";
import { PaymentProofInput } from "@/components/payments/PaymentProofInput";
import { VesselAccountSelect } from "@/components/payments/VesselAccountSelect";
import { Field } from "@/components/forms/Field";
import { EditChangesBox, EditReasonField, changeLine } from "@/components/forms/EditWindow";
import { vesselAccountError } from "@/lib/vesselAccounts";

export interface PaymentLine {
  id: string;
  method: string;
  amount: number;
  reference_number?: string;
  transfer_to_account?: string;
  transfer_from_account?: string;
  fee_amount: number;
  fee_type?: "percentage" | "fixed";
  fee_on_customer: boolean; // per-line
  /** 0286: typed by whoever pays / receives — none / fixed / percent */
  fee_mode?: FeeMode;
  fee_value?: string;
  proof_files?: File[];
}

type Mode =
  | { kind: "plan"; planId: string; installmentId?: string }
  | { kind: "contact"; contactId: string; branchId: string };

/** An edit of ONE saved payment: the same window, filled with it (owner 2026-12-12 «أي تعديل يفتح الشاشة الأصلية»). */
export interface PaymentEdit {
  kind: "invpay" | "tx";
  row: any;
  /** the most the new amount may be (what the invoice still allows) */
  maxAllowed?: number;
  invoiceTotal?: number;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** not needed for an edit */
  mode?: Mode;
  edit?: PaymentEdit | null;
  /** الإجمالي المطلوب تحصيله/سداده */
  defaultAmount: number;
  /** 'in' = استلام من عميل، 'out' = سداد لمورد/موظف */
  direction: "in" | "out";
  title?: string;
  /** يسمح بقفل المبلغ الإجمالي (للأقساط) */
  lockTotal?: boolean;
  onSuccess?: () => void;
}

const newLine = (amount = 0): PaymentLine => ({
  id: crypto.randomUUID(),
  method: "cash",
  amount,
  fee_amount: 0,
  fee_on_customer: false,
});

const NO_MODE: Mode = { kind: "plan", planId: "" };
const methodLabel = (m: string) => PAYMENT_METHOD_OPTIONS.find((o) => o.value === m)?.label ?? m;

/** The saved payment as the window's one line (0394: the line holds what moved in the vessel, the row the party amount). */
export function lineFromSaved(r: any, direction: "in" | "out" = "in"): PaymentLine {
  const fee = Number(r?.fee_amount || 0);
  return {
    id: crypto.randomUUID(), method: r?.payment_method || "cash",
    amount: vesselAmountOf(Number(r?.amount || 0), fee, direction, r?.fee_on_customer ? "other" : "us"),
    reference_number: r?.reference_number ?? undefined, transfer_to_account: r?.transfer_to_account ?? undefined,
    transfer_from_account: r?.transfer_from_account ?? undefined, fee_amount: fee, fee_on_customer: !!r?.fee_on_customer,
    ...(fee > 0 ? { fee_mode: (r?.fee_on_customer ? "other_fixed" : "fixed") as FeeMode, fee_value: String(fee), fee_type: "fixed" as const } : {}),
  };
}

/** 0394: the amount booked on the party for one line */
export const linePartyAmount = (l: PaymentLine, direction: "in" | "out"): number =>
  partyAmount(Number(l.amount) || 0, Number(l.fee_amount || 0), direction, bearerOf(l.fee_mode));

const feeTypeOf = (m: FeeMode | undefined) =>
  m === "percent" || m === "other_percent" ? "percentage" as const : m === "fixed" || m === "other_fixed" ? "fixed" as const : undefined;

/** «قبل ← بعد» of a payment edit. */
export function paymentEditChanges(before: any, l: PaymentLine, receivedBy: string, direction: "in" | "out" = "in"): string[] {
  const money = (v: unknown) => `${Number(v || 0).toLocaleString("en-US")} ج.م`;
  return [
    ...changeLine("طريقة الدفع", methodLabel(before?.payment_method || "cash"), methodLabel(l.method)),
    ...changeLine("المبلغ", Number(before?.amount || 0), linePartyAmount(l, direction), money),
    ...changeLine("الرسوم", Number(before?.fee_amount || 0), Number(l.fee_amount || 0), money),
    ...changeLine("رقم العملية", before?.reference_number, l.reference_number),
    ...changeLine("حساب المُحوِّل", before?.transfer_from_account, l.transfer_from_account),
    ...changeLine("حساب المُستلِم", before?.transfer_to_account, l.transfer_to_account),
    ...changeLine("اسم المستلم", before?.received_by_name, receivedBy),
  ];
}

export function MultiMethodPaymentDialog({
  open, onOpenChange, mode: modeIn, edit, defaultAmount, direction, title, lockTotal = false, onSuccess,
}: Props) {
  const mode = modeIn ?? NO_MODE;
  const isEdit = !!edit;
  const [editReason, setEditReason] = useState("");
  const { profile } = useAuth();
  const [lines, setLines] = useState<PaymentLine[]>([newLine(defaultAmount)]);
  const [receivedBy, setReceivedBy] = useState("");
  const [notes, setNotes] = useState("");
  const [fees, setFees] = useState<TransferFee[]>([]);
  const [busy, setBusy] = useState(false);
  // Live values for contact-supplier mode (real-time)
  const [liveOwed, setLiveOwed] = useState<number>(defaultAmount);
  const [supplierCredit, setSupplierCredit] = useState<number>(0);

  const isContactOut = !isEdit && mode.kind === "contact" && direction === "out";
  const effectiveRequired = isContactOut ? liveOwed : defaultAmount;

  useEffect(() => {
    if (open) {
      setLines([edit ? lineFromSaved(edit.row, direction) : newLine(isContactOut ? liveOwed : defaultAmount)]);
      setReceivedBy(edit ? (edit.row?.received_by_name ?? "") : (profile?.name ?? ""));
      setNotes("");
      setEditReason("");
      loadTransferFees().then(setFees);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const accountNet = useAccountNet(open && !isEdit && mode.kind === "contact" ? mode.contactId : null, mode.kind === "contact" ? mode.branchId : null, liveOwed);

  // Live balance subscription for contact-supplier mode
  useEffect(() => {
    if (!open || isEdit || mode.kind !== "contact") return;
    let cancelled = false;
    const refresh = async () => {
      // Supplier side of the unified ledger only (no netting with the customer side):
      // + = we owe the supplier, − = our advance with him.
      const sb = await fetchSideBalance(mode.contactId).catch(() => null);
      if (cancelled || !sb) return;
      const bal = Number(sb.supplier_balance ?? 0);
      setSupplierCredit(bal < 0 ? Math.abs(bal) : 0);
      setLiveOwed(bal > 0 ? bal : 0);
    };
    refresh();
    const ch = supabase
      .channel(`contact-${mode.contactId}-pay-dialog-${Date.now()}`)
      .on("postgres_changes" as any, { event: "*", schema: "public", table: "contacts", filter: `id=eq.${mode.contactId}` }, refresh)
      .on("postgres_changes" as any, { event: "*", schema: "public", table: "payment_transactions", filter: `contact_id=eq.${mode.contactId}` }, refresh)
      .subscribe();
    return () => {
      cancelled = true;
      supabase.removeChannel(ch);
    };
  }, [open, mode]);

  // Recompute fees per line whenever method/amount changes
  useEffect(() => {
    setLines((prev) =>
      prev.map((l) => {
        const fee = feeOf(l.method, l.amount, l.fee_mode, l.fee_value);
        return { ...l, fee_amount: fee, fee_type: feeTypeOf(l.fee_mode), fee_on_customer: bearerOf(l.fee_mode) === "other" && fee > 0 };
      })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fees]);

  const updateLine = (id: string, patch: Partial<PaymentLine>) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.id !== id) return l;
        const merged = { ...l, ...patch };
        const fee = feeOf(merged.method, merged.amount, merged.fee_mode, merged.fee_value);
        return { ...merged, fee_amount: fee, fee_type: feeTypeOf(merged.fee_mode), fee_on_customer: bearerOf(merged.fee_mode) === "other" && fee > 0 };
      })
    );
  };

  const addLine = () => {
    const remaining = Math.max(0, effectiveRequired - sumAmounts);
    setLines((prev) => [...prev, newLine(remaining)]);
  };

  const removeLine = (id: string) =>
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.id !== id) : prev));

  // 0394: what is booked on the party (the lines hold what moved in the vessels)
  const sumAmounts = useMemo(() => lines.reduce((s, l) => s + linePartyAmount(l, direction), 0), [lines, direction]);
  const sumVessel = useMemo(() => lines.reduce((s, l) => s + Number(l.amount || 0), 0), [lines]);
  const sumFeesOnUs = useMemo(
    () => lines.reduce((s, l) => s + (l.fee_on_customer ? 0 : Number(l.fee_amount || 0)), 0),
    [lines]
  );
  const sumFeesOnCustomer = useMemo(
    () => lines.reduce((s, l) => s + (l.fee_on_customer ? Number(l.fee_amount || 0) : 0), 0),
    [lines]
  );
  const grandTotal = sumVessel;
  const diff = Math.round((effectiveRequired - sumAmounts) * 100) / 100;
  const overpayAmount = isContactOut && sumAmounts > effectiveRequired + 0.01 ? sumAmounts - effectiveRequired : 0;

  const editChanges = edit && lines[0] ? paymentEditChanges(edit.row, lines[0], receivedBy, direction) : [];

  const submitEdit = async () => {
    if (!edit) return;
    const l = lines[0];
    const amt = linePartyAmount(l, direction);
    if (!(Number(l.amount) > 0) || amt <= 0) return toast.error("أدخل مبلغًا صحيحًا");
    const err = vesselAccountError({ method: l.method, transfer_to_account: l.transfer_to_account, transfer_from_account: l.transfer_from_account })
      ?? feeQuestionCheck([{ method: l.method, mode: l.fee_mode, amount: amt }]);
    if (err) return toast.error(err);
    if (typeof edit.maxAllowed === "number" && amt > edit.maxAllowed + 0.001)
      return toast.error(`المبلغ الجديد أكبر من المسموح به على الفاتورة (${formatEGP(edit.maxAllowed)}${edit.invoiceTotal ? ` من إجمالي ${formatEGP(edit.invoiceTotal)}` : ""})`);
    if (!editReason.trim()) return toast.error("سبب التعديل مطلوب");
    setBusy(true);
    const since = proofClock();
    try {
      const common = {
        p_amount: amt, p_payment_method: l.method, p_reference_number: l.reference_number || null,
        p_transfer_to_account: l.transfer_to_account || null, p_transfer_from_account: l.transfer_from_account || null,
        p_fee_amount: Number(l.fee_amount || 0), p_received_by_name: receivedBy || null, p_reason: editReason.trim(),
      };
      const { error } = edit.kind === "invpay"
        ? await supabase.rpc("edit_invoice_payment" as any, { p_payment_id: edit.row.id, ...common, p_fee_on_customer: !!l.fee_on_customer })
        : l.fee_on_customer
          ? (() => { throw new Error("الدفعة دي عليها عمولة لصالحنا — الغي الدفعة واعمل واحدة جديدة بالعمولة الصح"); })()
          : await supabase.rpc("edit_payment_transaction" as any, { p_tx_id: edit.row.id, ...common });
      if (error) throw error;
      await attachPaymentProofs([{ files: l.proof_files, method: l.method, amount: amt, alt: Number(l.amount) }], since);
      toast.success(editChanges.length ? "تم تعديل الدفعة" : "تم الحفظ (لا يوجد تغيير)", {
        description: editChanges.length ? `${editChanges.join(" • ")} — الخزينة وحساب الطرف ضُبطا تلقائيًا` : undefined, duration: 8000,
      });
      onOpenChange(false);
      onSuccess?.();
    } catch (e: any) {
      toast.error(e.message ?? "فشل التعديل");
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (isEdit) return submitEdit();
    if (sumAmounts <= 0) return toast.error("أدخل مبلغ صحيح");
    if (lockTotal && Math.abs(diff) > 0.01) {
      return toast.error(`مجموع السطور ${formatEGP(sumAmounts)} لا يساوي المطلوب ${formatEGP(effectiveRequired)}`);
    }
    for (const l of lines) {
      if (Number(l.amount) <= 0) return toast.error("كل سطر يجب أن يكون مبلغه > 0");
      const err = validateTransferPayment(l) ?? feeQuestionCheck([{ method: l.method, mode: l.fee_mode }]);
      if (err) return toast.error(`سطر ${lines.indexOf(l) + 1}: ${err}`);
    }

    setBusy(true);
    const since = proofClock();
    try {
      for (const l of lines) {
        if (mode.kind === "plan") {
          const { error } = await supabase.rpc("record_payment_transaction" as any, {
            p_payment_plan_id: mode.planId,
            p_installment_id: mode.installmentId ?? null,
            p_amount: linePartyAmount(l, direction),
            p_payment_method: l.method,
            p_reference_number: l.reference_number ?? null,
            p_transfer_to_account: l.transfer_to_account ?? null,
            p_received_by_name: receivedBy || profile?.name || null,
            p_fee_amount: l.fee_amount,
            p_fee_type: l.fee_type ?? null,
            p_fee_on_customer: !!l.fee_on_customer,
            p_direction: direction,
            p_transfer_from_account: l.transfer_from_account ?? null,
          });
          if (error) throw error;
        } else {
          const { error } = await supabase.rpc("record_contact_payment" as any, {
            p_contact_id: mode.contactId,
            p_branch_id: mode.branchId,
            p_direction: direction,
            p_amount: linePartyAmount(l, direction),
            p_payment_method: l.method,
            p_reference_number: l.reference_number ?? null,
            p_transfer_to_account: l.transfer_to_account ?? null,
            p_received_by_name: receivedBy || profile?.name || null,
            p_fee_amount: l.fee_amount,
            p_fee_type: l.fee_type ?? null,
            p_fee_on_customer: !!l.fee_on_customer,
            p_notes: notes || null,
            p_transfer_from_account: l.transfer_from_account ?? null,
          });
          if (error) throw error;
        }
      }
      await attachPaymentProofs(lines.map((l) => ({ files: l.proof_files, method: l.method, amount: linePartyAmount(l, direction),
        alt: Number(l.amount),
        branchId: mode.kind === "contact" ? mode.branchId : null })), since);
      toast.success(`تم تسجيل ${lines.length} ${lines.length > 1 ? "سطور" : "سطر"} دفع`);
      onOpenChange(false);
      onSuccess?.();
    } catch (e: any) {
      toast.error(e.message ?? "فشل التسجيل");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? `تعديل ${direction === "in" ? "دفعة مستلمة" : "دفعة مسددة"}` : title ?? (direction === "in" ? "استلام دفعة" : "سداد دفعة")}</DialogTitle>
        </DialogHeader>

        <div className="space-y-3">
          {/* the account's ONE current balance, display only, and after this payment (owner PDF 2.6 option أ) */}
          {!isEdit && mode.kind === "contact" && accountNet && (
            <CurrentBalance net={accountNet.net} scope={accountNet.scope} label="الرصيد الحالي (للعرض فقط)" afterLabel="الرصيد بعد السند"
              after={sumAmounts > 0 ? netAfter(accountNet.net, direction === "in" ? "receipt" : "payment", sumAmounts) : null} />
          )}

          {/* Header summary (an edit has no «المطلوب»: its «قبل ← بعد» is at the bottom) */}
          {!isEdit && <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm">
            <div className="card-elevated p-2.5 text-center">
              <div className="text-xs text-muted-foreground">{isContactOut ? "المبلغ المطلوب (جانب المورد)" : "المطلوب"}</div>
              <div className="font-bold">{formatEGP(effectiveRequired)}</div>
            </div>
            <div className="card-elevated p-2.5 text-center">
              <div className="text-xs text-muted-foreground">مجموع السطور</div>
              <div className="font-bold">{formatEGP(sumAmounts)}</div>
            </div>
            <div className={`card-elevated p-2.5 text-center ${Math.abs(diff) > 0.01 ? "border-warning border-2" : ""}`}>
              <div className="text-xs text-muted-foreground">{diff > 0 ? "متبقي" : diff < 0 ? "زيادة" : "متطابق"}</div>
              <div className={`font-bold ${diff > 0.01 ? "text-warning" : diff < -0.01 ? "text-destructive" : "text-success"}`}>
                {formatEGP(Math.abs(diff))}
              </div>
            </div>
          </div>}

          {/* Overpayment alert for supplier */}
          {overpayAmount > 0 && (
            <div className="card-elevated p-3 bg-warning/10 border-warning border-2 text-sm space-y-1">
              <div className="font-bold text-warning flex items-center gap-2">⚠️ تنبيه: دفعة زائدة</div>
              <div className="text-xs">
                هتدفع <b>{formatEGP(overpayAmount)}</b> أكثر من المطلوب على جانب المورد. الزيادة تُسجَّل في حسابه وتظهر في «الرصيد بعد السند».
              </div>
            </div>
          )}
          {/* Fully paid notice */}
          {isContactOut && effectiveRequired <= 0.01 && supplierCredit === 0 && (
            <div className="card-elevated p-3 bg-success/10 border-success/30 text-sm text-center text-success font-semibold">
              ✓ جانب المورد مسدد — لا يوجد مبلغ مطلوب
            </div>
          )}

          {/* Lines */}
          {lines.map((l, idx) => {
            const requiresRef = methodRequiresReference(l.method);
            const enabledOpts = PAYMENT_METHOD_OPTIONS.filter((o) => {
              if (o.value === "cash") return true;
              return feeChoosable(fees.find((x) => x.payment_method === (o.value as any)));
            });
            return (
              <div key={l.id} className="card-elevated p-3 space-y-2 bg-muted/30">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-sm">طريقة #{idx + 1}</div>
                  {lines.length > 1 && (
                    <Button size="sm" variant="ghost" onClick={() => removeLine(l.id)} className="text-destructive h-7 w-7 p-0">
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  )}
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <Field label="المبلغ" required testId="pay-line-amount">
                    <Input
                      type="number" min={0} step="0.01" value={l.amount}
                      onChange={(e) => updateLine(l.id, { amount: Number(e.target.value) })}
                      className="h-10"
                    />
                  </Field>
                  <Field label="الطريقة" required testId="pay-line-method">
                    <Select value={l.method} onValueChange={(v) => updateLine(l.id, { method: v, ...(v !== l.method ? { fee_mode: undefined, fee_value: "" } : {}) })}>
                      <SelectTrigger className="h-10"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {enabledOpts.map((o) => (
                          <SelectItem key={o.value} value={o.value}>{fees.find((f) => f.payment_method === o.value)?.label || o.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>

                {requiresRef && (
                  <div className="space-y-3">
                    <Field label="رقم العملية" hint="اختياري — مرجع التحويل">
                      <Input
                        value={l.reference_number ?? ""}
                        onChange={(e) => updateLine(l.id, { reference_number: e.target.value })}
                        className="h-10" placeholder="مرجع التحويل"
                      />
                    </Field>
                    <div className="grid sm:grid-cols-2 gap-3">
                      <Field label={direction === "in" ? methodSenderLabel(l.method) : "حسابنا (المُحوَّل منه)"}>
                        {direction === "out" ? (
                          <VesselAccountSelect sending method={l.method} className="h-10" value={l.transfer_from_account}
                                               onChange={(v) => updateLine(l.id, { transfer_from_account: v })}
                                               placeholder="حسابنا الذي تم تحويله منه" />
                        ) : (
                        <Input
                          dir="ltr" className="text-right h-10"
                          value={l.transfer_from_account ?? ""}
                          onChange={(e) => updateLine(l.id, { transfer_from_account: e.target.value })}
                          placeholder="حساب العميل"
                        />
                        )}
                      </Field>
                      <Field label={direction === "in" ? "حسابنا (المُستلِم)" : methodReceiverLabel(l.method)}>
                        {direction === "in" ? (
                          <VesselAccountSelect method={l.method} className="h-10" value={l.transfer_to_account}
                                               onChange={(v) => updateLine(l.id, { transfer_to_account: v })}
                                               placeholder="حسابنا الذي وصل عليه" />
                        ) : (
                        <Input
                          dir="ltr" className="text-right h-10"
                          value={l.transfer_to_account ?? ""}
                          onChange={(e) => updateLine(l.id, { transfer_to_account: e.target.value })}
                          placeholder="حساب المورد"
                        />
                        )}
                      </Field>
                    </div>
                    <PaymentProofInput compact files={l.proof_files} onChange={(f) => updateLine(l.id, { proof_files: f })} />
                  </div>
                )}

                {l.method !== "cash" && (
                  <FeeField compact method={l.method} amount={Number(l.amount) || 0} mode={l.fee_mode} value={l.fee_value}
                    direction={direction} vesselLabel={PAYMENT_METHOD_OPTIONS.find((o) => o.value === l.method)?.label ?? l.method} party={direction === "in" ? "العميل" : "المورد"}
                    otherFee onChange={(m, v) => updateLine(l.id, { fee_mode: m, fee_value: v })} />
                )}
              </div>
            );
          })}

          {!isEdit && (
            <Button variant="outline" onClick={addLine} className="w-full">
              <Plus className="w-4 h-4 ml-1" /> إضافة طريقة دفع أخرى
            </Button>
          )}

          {(direction === "in" || isEdit) && (
            <Field label="اسم المستلم" testId="pay-received-by">
              <Input value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} className="h-10" />
            </Field>
          )}
          {!isEdit && mode.kind === "contact" && (
            <Field label="ملاحظات" hint="اختياري">
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} className="h-10" />
            </Field>
          )}

          <div className="card-elevated p-3 flex justify-between items-center bg-primary/5">
            <span className="font-bold">الإجمالي الكلي:</span>
            <span className="text-xl font-extrabold text-primary">{formatEGP(grandTotal)}</span>
          </div>
          {sumFeesOnUs > 0 && (
            <div className="text-xs text-muted-foreground text-center">
              عمولات على الشركة (مصروف): {formatEGP(sumFeesOnUs)}
            </div>
          )}
          {sumFeesOnCustomer > 0 && (
            <div className="text-xs text-muted-foreground text-center">
              عمولات لصالحنا (إيراد): {formatEGP(sumFeesOnCustomer)}
            </div>
          )}
          {Math.abs(sumVessel - sumAmounts) > 0.001 && (
            <div className="text-xs font-bold text-center" data-testid="pay-party-total">
              يتسجل على {direction === "in" ? "العميل" : "المورد"}: {formatEGP(sumAmounts)}
            </div>
          )}
        </div>

        <RecordMoment className="px-1" label="تاريخ ووقت الدفع" at={isEdit ? (edit?.row?.payment_date ?? edit?.row?.created_at ?? null) : undefined} />
        {isEdit && (
          <div className="space-y-3 px-1">
            <EditChangesBox changes={editChanges} />
            <EditReasonField value={editReason} onChange={setEditReason} />
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>إلغاء</Button>
          <Button onClick={submit} disabled={busy} className="gap-2 btn-gradient" data-testid="pay-save">
            {busy && <Loader2 className="w-4 h-4 animate-spin" />} {isEdit ? "حفظ التعديلات" : "تأكيد الدفع"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
