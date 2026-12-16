import { FieldTitle } from "@/components/forms/Field";
import { RecordMoment } from "@/components/RecordMoment";
import { feeQuestionCheck } from "@/lib/feeQuestion";
import { vesselAccountError } from "@/lib/vesselAccounts";
import { useEffect, useState, useCallback } from "react";
import { PermTable } from "@/components/PermTable";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { formatEGP } from "@/lib/format";
import { Plus, Pencil, Loader2, ShieldCheck, Info, RefreshCw, History as HistoryIcon } from "lucide-react";
import { MultiMethodPaymentDialog } from "./MultiMethodPaymentDialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PaymentMethodPicker, PaymentMethodValue } from "./PaymentMethodPicker";
import { attachPaymentProofs, proofClock } from "@/lib/paymentProofs";


interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  invoiceId: string;
  branchId: string;
  paymentPlanId: string | null;
  invoiceNumber?: string;
  onChanged?: () => void;
}

type EditTarget =
  | { kind: "tx"; row: any }
  | { kind: "invpay"; row: any }
  | null;

export function InvoicePaymentsDialog({
  open,
  onOpenChange,
  invoiceId,
  branchId,
  paymentPlanId,
  invoiceNumber,
  onChanged,
}: Props) {
  const [loading, setLoading] = useState(false);
  const [initialPayments, setInitialPayments] = useState<any[]>([]);
  const [txs, setTxs] = useState<any[]>([]);
  const [plan, setPlan] = useState<any>(null);
  const [addPlanOpen, setAddPlanOpen] = useState(false);
  const [addInvoicePayOpen, setAddInvoicePayOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<EditTarget>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [tab, setTab] = useState("payments");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [{ data: ip }, planRes, txRes] = await Promise.all([
        supabase.from("invoice_payments").select("*").eq("invoice_id", invoiceId).order("created_at"),
        paymentPlanId
          ? supabase.from("payment_plans").select("*").eq("id", paymentPlanId).maybeSingle()
          : Promise.resolve({ data: null } as any),
        paymentPlanId
          ? supabase
              .from("payment_transactions")
              .select("*")
              .eq("payment_plan_id", paymentPlanId)
              .order("created_at")
          : Promise.resolve({ data: [] } as any),
      ]);
      setInitialPayments(ip ?? []);
      setPlan(planRes?.data ?? null);
      setTxs(txRes?.data ?? []);
    } finally {
      setLoading(false);
    }
  }, [invoiceId, paymentPlanId]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  // Realtime subscriptions
  useEffect(() => {
    if (!open) return;
    const channel = supabase
      .channel(`inv-pay-dialog-${invoiceId}-${Date.now()}`)
      .on(
        "postgres_changes" as any,
        { event: "*", schema: "public", table: "invoice_payments", filter: `invoice_id=eq.${invoiceId}` },
        () => load()
      );
    if (paymentPlanId) {
      channel
        .on(
          "postgres_changes" as any,
          { event: "*", schema: "public", table: "payment_transactions", filter: `payment_plan_id=eq.${paymentPlanId}` },
          () => load()
        )
        .on(
          "postgres_changes" as any,
          { event: "*", schema: "public", table: "payment_plans", filter: `id=eq.${paymentPlanId}` },
          () => load()
        );
    }
    channel.subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [open, invoiceId, paymentPlanId, load]);

  const loadHistory = useCallback(async () => {
    const ids: string[] = [
      ...initialPayments.map((p) => p.id),
      ...txs.map((t) => t.id),
    ];
    if (ids.length === 0) {
      setHistory([]);
      return;
    }
    const { data } = await supabase
      .from("audit_log")
      .select("*")
      .eq("action", "payment_edited")
      .in("entity_id", ids)
      .order("created_at", { ascending: false });
    setHistory(data ?? []);
  }, [initialPayments, txs]);

  useEffect(() => {
    if (tab === "history") loadHistory();
  }, [tab, loadHistory]);

  const activeTxs = txs.filter((t) => !t.voided_at && !t.reverses_tx_id);
  const voidedTxs = txs.filter((t) => t.voided_at || t.reverses_tx_id);
  const activeInitial = initialPayments.filter((p) => !p.voided_at && !p.reverses_payment_id);
  const inactiveInitial = initialPayments.filter((p) => p.voided_at || p.reverses_payment_id);

  const totalActive =
    activeInitial.reduce((s, p) => s + Number(p.amount || 0), 0) +
    activeTxs.reduce((s, t) => s + Number(t.amount || 0), 0);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-primary" />
              دفعات الفاتورة {invoiceNumber ? `#${invoiceNumber}` : ""}
              <Button size="sm" variant="ghost" onClick={load} disabled={loading} className="mr-auto h-8">
                <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
              </Button>
            </DialogTitle>
          </DialogHeader>

          <Tabs value={tab} onValueChange={setTab} className="w-full">
            <TabsList className="grid grid-cols-2 mb-3">
              <TabsTrigger value="payments" className="gap-1"><ShieldCheck className="w-4 h-4" /> الدفعات</TabsTrigger>
              <TabsTrigger value="history" className="gap-1"><HistoryIcon className="w-4 h-4" /> سجل التعديلات</TabsTrigger>
            </TabsList>

            <TabsContent value="payments" className="space-y-4 mt-0">
            {/* Info banner */}
            <div className="bg-primary/5 border border-primary/20 rounded-lg p-3 text-xs flex gap-2 leading-relaxed">
              <Info className="w-4 h-4 text-primary shrink-0 mt-0.5" />
              <div>
                <b>تعديل الدفعة</b> يحدّث الرقم أو طريقة الدفع مباشرة في الصف نفسه، وتُحدَّث الخزينة ورصيد العميل والخطة تلقائياً بالفرق.
                كل تعديل يتم تسجيله في <b>سجل التعديلات</b> بالقيمة القديمة والجديدة وسبب التعديل.
              </div>
            </div>

            {/* Plan summary */}
            {plan && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="bg-muted/40 rounded-lg p-2.5 text-center">
                  <div className="text-[11px] text-muted-foreground">إجمالي الخطة</div>
                  <div className="font-bold tabular-nums" dir="ltr">{formatEGP(Number(plan.total_amount || 0))}</div>
                </div>
                <div className="bg-success/10 rounded-lg p-2.5 text-center">
                  <div className="text-[11px] text-muted-foreground">مدفوع</div>
                  <div className="font-bold text-success tabular-nums" dir="ltr">{formatEGP(Number(plan.paid_amount || 0))}</div>
                </div>
                <div className="bg-warning/10 rounded-lg p-2.5 text-center">
                  <div className="text-[11px] text-muted-foreground">متبقي</div>
                  <div className="font-bold text-warning tabular-nums" dir="ltr">{formatEGP(Number(plan.remaining_amount || 0))}</div>
                </div>
              </div>
            )}

            {/* Initial payments (from invoice creation) */}
            {initialPayments.length > 0 && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <div className="text-sm font-bold">
                    الدفعات الأولية ({activeInitial.length} نشطة{inactiveInitial.length ? ` + ${inactiveInitial.length} ملغية/عكسية` : ""})
                  </div>
                  <Button size="sm" onClick={() => setAddInvoicePayOpen(true)} className="gap-1 h-8">
                    <Plus className="w-4 h-4" /> إضافة دفعة على الفاتورة
                  </Button>
                </div>
                <div className="overflow-x-auto rounded-lg border border-border">
                  <PermTable className="w-full text-xs">
                    <thead className="bg-surface-2">
                      <tr className="font-bold">
                        <th className="p-2 text-right">التاريخ</th>
                        <th className="p-2 text-right">النوع</th>
                        <th className="p-2 text-right">الطريقة</th>
                        <th className="p-2 text-center">المبلغ</th>
                        <th className="p-2 text-right">مرجع</th>
                        <th className="p-2 text-right">استلم</th>
                        <th className="p-2 text-center w-24">إجراء</th>
                      </tr>
                    </thead>
                    <tbody>
                      {initialPayments.map((p) => {
                        const isVoided = !!p.voided_at;
                        const isReversal = !!p.reverses_payment_id;
                        return (
                          <tr
                            key={p.id}
                            className={`border-t border-border ${isVoided ? "opacity-50 line-through" : ""} ${isReversal ? "bg-warning/5" : ""}`}
                          >
                            <td className="p-2 tabular-nums" dir="ltr">{new Date(p.created_at).toLocaleString("ar-EG")}</td>
                            <td className="p-2">
                              {isReversal ? (
                                <span className="text-[10px] font-bold bg-warning/20 text-warning px-2 py-0.5 rounded-full">قيد عكسي</span>
                              ) : isVoided ? (
                                <span className="text-[10px] font-bold bg-muted text-muted-foreground px-2 py-0.5 rounded-full">ملغية</span>
                              ) : (
                                <span className="text-[10px] font-bold bg-success/20 text-success px-2 py-0.5 rounded-full">دفعة أولية</span>
                              )}
                            </td>
                            <td className="p-2 font-semibold">{p.payment_method}</td>
                            <td className={`p-2 text-center font-bold tabular-nums ${isReversal ? "text-warning" : "text-success"}`} dir="ltr">
                              {isReversal ? "- " : ""}{formatEGP(Number(p.amount || 0))}
                            </td>
                            <td className="p-2 text-muted-foreground">{p.reference_number ?? "—"}</td>
                            <td className="p-2">{p.received_by_name ?? "—"}</td>
                            <td className="p-2 text-center">
                              {!isVoided && !isReversal && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 gap-1 text-primary hover:bg-primary/10"
                                  onClick={() => setEditTarget({ kind: "invpay", row: p })}
                                >
                                  <Pencil className="w-3.5 h-3.5" /> تعديل
                                </Button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </PermTable>
                </div>
              </div>
            )}

            {/* Plan transactions (voidable) */}
            {paymentPlanId && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <div className="text-sm font-bold">دفعات الخطة ({activeTxs.length} نشطة{voidedTxs.length ? ` + ${voidedTxs.length} ملغية` : ""})</div>
                  <Button size="sm" onClick={() => setAddPlanOpen(true)} className="gap-1 h-8">
                    <Plus className="w-4 h-4" /> إضافة دفعة على الخطة
                  </Button>
                </div>

                {txs.length === 0 ? (
                  <div className="text-center text-xs text-muted-foreground py-6 border border-dashed border-border rounded-lg">
                    لا توجد دفعات على خطة الدفع بعد
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <PermTable className="w-full text-xs">
                      <thead className="bg-surface-2">
                        <tr className="font-bold">
                          <th className="p-2 text-right">التاريخ</th>
                          <th className="p-2 text-right">النوع</th>
                          <th className="p-2 text-right">الطريقة</th>
                          <th className="p-2 text-center">المبلغ</th>
                          <th className="p-2 text-right">مرجع</th>
                          <th className="p-2 text-right">استلم</th>
                          <th className="p-2 text-center w-24">إجراء</th>
                        </tr>
                      </thead>
                      <tbody>
                        {txs.map((t) => {
                          const isVoided = !!t.voided_at;
                          const isReversal = !!t.reverses_tx_id;
                          return (
                            <tr
                              key={t.id}
                              className={`border-t border-border ${isVoided ? "opacity-50 line-through" : ""} ${isReversal ? "bg-warning/5" : ""}`}
                            >
                              <td className="p-2 tabular-nums" dir="ltr">{new Date(t.created_at).toLocaleString("ar-EG")}</td>
                              <td className="p-2">
                                {isReversal ? (
                                  <span className="text-[10px] font-bold bg-warning/20 text-warning px-2 py-0.5 rounded-full">قيد عكسي</span>
                                ) : isVoided ? (
                                  <span className="text-[10px] font-bold bg-muted text-muted-foreground px-2 py-0.5 rounded-full">ملغية</span>
                                ) : (
                                  <span className="text-[10px] font-bold bg-success/20 text-success px-2 py-0.5 rounded-full">
                                    {t.direction === "in" ? "استلام" : "سداد"}
                                  </span>
                                )}
                              </td>
                              <td className="p-2 font-semibold">{t.payment_method}</td>
                              <td className={`p-2 text-center font-bold tabular-nums ${isReversal ? "text-warning" : "text-success"}`} dir="ltr">
                                {isReversal ? "- " : ""}{formatEGP(Number(t.amount || 0))}
                              </td>
                              <td className="p-2 text-muted-foreground">{t.reference_number ?? "—"}</td>
                              <td className="p-2">{t.received_by_name ?? "—"}</td>
                              <td className="p-2 text-center">
                                {!isVoided && !isReversal && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 gap-1 text-primary hover:bg-primary/10"
                                    onClick={() => setEditTarget({ kind: "tx", row: t })}
                                  >
                                    <Pencil className="w-3.5 h-3.5" /> تعديل
                                  </Button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </PermTable>
                  </div>
                )}
              </div>
            )}

            {!paymentPlanId && initialPayments.length === 0 && (
              <div className="text-center">
                <div className="text-sm text-muted-foreground py-4 border border-dashed border-border rounded-lg mb-2">
                  لا توجد دفعات مسجلة على هذه الفاتورة
                </div>
                <Button size="sm" onClick={() => setAddInvoicePayOpen(true)} className="gap-1">
                  <Plus className="w-4 h-4" /> إضافة دفعة
                </Button>
              </div>
            )}

            {/* Totals footer */}
            <div className="bg-primary/5 border-2 border-primary/20 rounded-lg p-3 flex justify-between items-center">
              <span className="font-bold">إجمالي المدفوعات النشطة:</span>
              <span className="text-xl font-extrabold text-primary tabular-nums" dir="ltr">{formatEGP(totalActive)}</span>
            </div>
            </TabsContent>

            <TabsContent value="history" className="space-y-2 mt-0">
              {history.length === 0 ? (
                <div className="text-center text-sm text-muted-foreground py-8 border border-dashed border-border rounded-lg">
                  لا توجد تعديلات مسجلة على دفعات هذه الفاتورة
                </div>
              ) : (
                <div className="space-y-2">
                  {history.map((h) => {
                    const d = h.details || {};
                    const oldV = d.old || {};
                    const newV = d.new || {};
                    const diffs: Array<[string, any, any]> = [];
                    const push = (label: string, a: any, b: any) => {
                      if ((a ?? "") !== (b ?? "") && !(a == null && b == null)) diffs.push([label, a, b]);
                    };
                    push("المبلغ", oldV.amount, newV.amount);
                    push("الطريقة", oldV.payment_method, newV.payment_method);
                    push("رقم مرجعي", oldV.reference_number, newV.reference_number);
                    push("الحساب المحوّل إليه", oldV.transfer_to_account, newV.transfer_to_account);
                    push("الحساب المحوّل منه", oldV.transfer_from_account, newV.transfer_from_account);
                    push("العمولة", oldV.fee_amount, newV.fee_amount);
                    push("المستلم", oldV.received_by_name, newV.received_by_name);
                    return (
                      <div key={h.id} className="border border-border rounded-lg p-3 space-y-2 bg-surface-1">
                        <div className="flex items-center justify-between text-xs text-muted-foreground">
                          <span dir="ltr" className="tabular-nums">{new Date(h.created_at).toLocaleString("ar-EG")}</span>
                          <span className="font-semibold">{h.user_name || "—"}</span>
                        </div>
                        {diffs.length === 0 ? (
                          <div className="text-xs text-muted-foreground">لا توجد تغييرات ملحوظة</div>
                        ) : (
                          <div className="space-y-1">
                            {diffs.map(([label, a, b], i) => (
                              <div key={i} className="text-xs flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-primary">{label}:</span>
                                <span className="line-through text-muted-foreground tabular-nums">{String(a ?? "—")}</span>
                                <span>←</span>
                                <span className="font-bold text-success tabular-nums">{String(b ?? "—")}</span>
                              </div>
                            ))}
                          </div>
                        )}
                        {d.reason && (
                          <div className="text-xs bg-warning/10 rounded p-2">
                            <b>السبب:</b> {d.reason}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </TabsContent>
          </Tabs>

          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>إغلاق</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add new payment on plan */}
      {addPlanOpen && paymentPlanId && plan && (
        <MultiMethodPaymentDialog
          open={addPlanOpen}
          onOpenChange={setAddPlanOpen}
          mode={{ kind: "plan", planId: paymentPlanId }}
          defaultAmount={Math.max(Number(plan.remaining_amount || 0), 0)}
          direction="in"
          title="إضافة دفعة على خطة الدفع"
          onSuccess={() => {
            onChanged?.();
            load();
          }}
        />
      )}

      {/* Add invoice-level payment (works for cash-only invoices too) */}
      <AddInvoicePaymentDialog
        open={addInvoicePayOpen}
        onOpenChange={setAddInvoicePayOpen}
        invoiceId={invoiceId}
        onSuccess={() => {
          onChanged?.();
          load();
        }}
      />

      {/* Edit payment */}
      <MultiMethodPaymentDialog
        open={!!editTarget}
        onOpenChange={(o) => !o && setEditTarget(null)}
        edit={editTarget}
        direction={editTarget?.row?.direction === "out" ? "out" : "in"}
        defaultAmount={0}
        onSuccess={() => {
          setEditTarget(null);
          onChanged?.();
          load();
        }}
      />
    </>
  );
}

/* -------- Add invoice payment (any method) -------- */
function AddInvoicePaymentDialog({
  open,
  onOpenChange,
  invoiceId,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  invoiceId: string;
  onSuccess: () => void;
}) {
  const [method, setMethod] = useState<PaymentMethodValue>({ method: "cash", fee_amount: 0, total_with_fee: 0 });
  const [amount, setAmount] = useState<string>("");
  const [reference, setReference] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setMethod({ method: "cash", fee_amount: 0, total_with_fee: 0 });
      setAmount("");
      setReference("");
    }
  }, [open]);

  const submit = async () => {
    const amt = Number(amount);
    { const accErr = vesselAccountError({ method: method.method, transfer_to_account: method.transfer_to_account, transfer_from_account: method.transfer_from_account });
      if (accErr) { toast.error(accErr); return; } }
    { const feeQ = feeQuestionCheck([{ method: method.method, mode: method.fee_mode, amount: amt }]);
      if (feeQ) { toast.error(feeQ); return; } }
    if (!amt || amt <= 0) {
      toast.error("ادخل مبلغ صحيح");
      return;
    }
    setSaving(true);
    const since = proofClock();
    try {
      const { error } = await supabase.rpc("add_invoice_payment" as any, {
        p_invoice_id: invoiceId,
        p_payment_method: method.method,
        p_amount: method.party_amount ?? amt,   // 0394: amt = what moved in the vessel
        p_reference_number: reference || null,
        p_transfer_to_account: method.transfer_to_account || null,
        p_transfer_from_account: method.transfer_from_account || null,
        p_fee_amount: Number(method.fee_amount || 0),
        p_fee_on_customer: !!method.fee_on_customer,
        p_received_by_name: null,
      });
      if (error) throw error;
      await attachPaymentProofs([{ files: method.proof_files, method: method.method, amount: method.party_amount ?? amt }], since);
      toast.success("تمت إضافة الدفعة");
      onOpenChange(false);
      onSuccess();
    } catch (e: any) {
      toast.error(e.message ?? "فشل حفظ الدفعة");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="max-w-md">
        <DialogHeader>
          <DialogTitle>إضافة دفعة على الفاتورة</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label className="mb-1 block">طريقة الدفع</Label>
            <PaymentMethodPicker amount={Number(amount) || 0} value={method} onChange={setMethod} showReceivedBy otherFee />
          </div>
          <div>
            <FieldTitle>المبلغ</FieldTitle>
            <Input
              type="number"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              className="h-10 text-lg font-bold text-center tabular-nums"
            />
          </div>
          <RecordMoment label="تاريخ ووقت الدفعة" />
          <div>
            <FieldTitle>رقم مرجعي (اختياري)</FieldTitle>
            <Input
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="رقم عملية / إيصال"
              className="h-9"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            إلغاء
          </Button>
          <Button onClick={submit} disabled={saving} className="gap-1">
            {saving && <Loader2 className="w-4 h-4 animate-spin" />} حفظ الدفعة
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
