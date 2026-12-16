import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { PAYMENT_METHOD_LABELS } from "@/lib/paymentMethods";
import { useEffect, useState } from "react";
import { feeQuestionCheck, recordTillFee, NO_FEE_ANSWER, type FeeAnswer } from "@/lib/feeQuestion";
import { FeeField } from "@/components/payments/FeeField";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { createApprovalRequest } from "@/lib/approvalRequests";
import { formatEGP } from "@/lib/format";
import { toast } from "sonner";
import { LEDGER_START } from "@/lib/ledger";
import { rpcErrorText } from "@/lib/rpcError";
import { CancelMoneyChoice, type CancelPreview, type MoneyChoice } from "@/components/documents/CancelMoneyChoice";
import { attachPaymentProofs, proofClock } from "@/lib/paymentProofs";

/**
 * Cancel a purchase invoice (no hard delete — owner rule).
 * Admin: cancel_purchase_invoice RPC (stock out, batches closed, plan cancelled, journal reversed, audit row).
 * Branch manager: sends an approval request carrying the money choice; approving it runs the same RPC.
 * The money paid ON the invoice (migration 0085): stays with the supplier as our advance / the supplier gives it
 * back today / the invoice was wrong and nothing was paid (payments cancelled on their own day).
 */
interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  shipment: { id: string; shipment_number?: string | null; total_cost?: number | null; branch_id?: string | null; invoice_date?: string | null; created_at?: string | null; contacts?: { name?: string | null } | null } | null;
  onDone?: () => void;
}

export function CancelPurchaseDialog({ open, onOpenChange, shipment, onDone }: Props) {
  const { isAdmin, hasRole, tenantId, user, profile } = useAuth();
  const isManager = hasRole("branch_manager");
  // 0264: whoever has «فواتير الشراء ← يلغي» sees the button; anyone but the owner / admin sends it for approval (as before)
  const asRequest = !isAdmin;
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<CancelPreview | null>(null);
  const [choice, setChoice] = useState<MoneyChoice | null>(null);
  const [method, setMethod] = useState("cash");
  // owner 2026-12-05: money the supplier sends back by a transfer asks «العمولة علينا ولا على المورد؟» (0337)
  const [fee, setFee] = useState<FeeAnswer>(NO_FEE_ANSWER);
  const [proofs, setProofs] = useState<File[]>([]);

  useEffect(() => {
    if (!open || !shipment?.id) return;
    setReason(""); setChoice(null); setMethod("cash"); setPreview(null); setProofs([]); setFee(NO_FEE_ANSWER);
    supabase.rpc("document_cancel_preview" as any, { p_doc_type: "shipment", p_doc_id: shipment.id }).then(({ data, error }) => {
      if (error) toast.error(rpcErrorText(error, "إلغاء فاتورة الشراء باختيار الأموال"));
      else setPreview(data as any);
    });
  }, [open, shipment?.id]);

  const label = `فاتورة شراء ${shipment?.shipment_number ?? ""} - ${shipment?.contacts?.name ?? ""}`;
  const isArchive = String(shipment?.invoice_date ?? shipment?.created_at ?? "").slice(0, 10) < LEDGER_START && !!(shipment?.invoice_date ?? shipment?.created_at);
  const direct = Number(preview?.direct ?? 0);
  const toAccount = Number(preview?.to_account ?? 0);
  const needsChoice = !isArchive && (direct > 0.005 || (preview?.void_payments?.length ?? 0) > 0);
  const action = !needsChoice ? "credit" : choice ?? "credit";

  const submit = async () => {
    if (!shipment) return;
    if (!reason.trim()) return toast.error("اكتب سبب الإلغاء");
    if (needsChoice && !choice) return toast.error("اختر سيحدث ماذا في الأموال المدفوعة");
    if (action === "refund") { const fq = feeQuestionCheck([{ method, mode: fee.mode }]); if (fq) return toast.error(fq); }
    const feePart = action === "refund" && ["fixed", "percent", "other_fixed", "other_percent"].includes(fee.mode ?? "") ? { fee_mode: fee.mode, fee_value: Number(fee.value) || 0 } : {};
    setBusy(true);
    if (isAdmin) {
      const proofSince = proofClock();
      const { error } = await (supabase.rpc as any)("cancel_purchase_invoice", {
        p_shipment_id: shipment.id, p_reason: reason.trim(), p_money_action: action, p_refund_method: method,
      });
      setBusy(false);
      if (error) return toast.error(rpcErrorText(error, "إلغاء فاتورة الشراء باختيار الأموال"));
      if (action === "refund" && method !== "cash")
        await attachPaymentProofs([{ files: proofs, method, amount: direct, branchId: shipment.branch_id ?? null, anyAmount: true }], proofSince);
      if (action === "refund" && method !== "cash")
        await recordTillFee({ branchId: shipment.branch_id ?? null, method, amount: null, type: "income", fee });
      toast.success(`تم إلغاء ${label}`);
    } else {
      const ok = await createApprovalRequest({
        tenantId: tenantId!, branchId: shipment.branch_id ?? null,
        entityType: "shipment", entityId: shipment.id, entityLabel: label,
        action: "delete", reason: reason.trim(),
        payload: { money_action: action, refund_method: method, ...feePart },
        requestedBy: user!.id, requestedByName: profile?.name ?? "—",
      });
      setBusy(false);
      if (!ok) return;
    }
    onOpenChange(false);
    onDone?.();
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{asRequest ? "طلب إلغاء فاتورة شراء للموافقة" : "إلغاء فاتورة الشراء"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="grid grid-cols-2 gap-2 rounded-lg bg-surface-2 p-3">
            <div><span className="text-muted-foreground">المورد: </span><b>{shipment?.contacts?.name ?? "—"}</b></div>
            <div><span className="text-muted-foreground">رقم الفاتورة: </span><b className="font-mono">{shipment?.shipment_number ?? "—"}</b></div>
            <div><span className="text-muted-foreground">الإجمالي: </span><b>{formatEGP(shipment?.total_cost ?? 0)}</b></div>
            <div><span className="text-muted-foreground">المدفوع عليها: </span><b>{formatEGP(direct + toAccount)}</b></div>
          </div>
          <div className="space-y-1 rounded-md border border-warning/40 bg-warning/10 p-3 text-xs leading-relaxed">
            <div>• ستبقى الفاتورة ظاهرة بحالة «ملغاة» ولن تُحذف.</div>
            <div>• كميات الأصناف ستخرج من المخزن، وقيد اليومية سيتم عكسه بتاريخ اليوم.</div>
            <div>• الأقساط المتبقية سيتم إلغاؤه.</div>
            <div>• لو جزء من البضاعة تم بيعه أو تم تحويله، الإلغاء سيتم رفضه — أنشئ مرتجع شراء بدلاً منه.</div>
          </div>
          {isArchive && (
            <div className="space-y-1 rounded-md border border-primary/30 bg-primary/5 p-3 text-xs">
              <div className="font-semibold">فاتورة من قبل بداية الدفتر الموحد</div>
              <div>• الباقي عليها يتم خصمه من رصيد المورد الافتتاحي (في حدود هذا الرصيد)، وما دُفع عليها قبل 2026 يصبح رصيدًا مقدمًا لنا لديه.</div>
            </div>
          )}
          <CancelReasonChips value={reason} onChange={setReason} />
          <Textarea placeholder="سبب الإلغاء * (مطلوب)" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
          {needsChoice ? (
            <CancelMoneyChoice
              side="supplier"
              direct={direct}
              toAccount={toAccount}
              preview={preview}
              canCredit
              value={choice}
              method={method}
              onChange={setChoice}
              onMethod={(m) => { setMethod(m); setFee(NO_FEE_ANSWER); }}
              proofs={isAdmin ? proofs : undefined}
              onProofs={isAdmin ? setProofs : undefined}
            />
          ) : null}
          {needsChoice && choice === "refund" && (
            <FeeField amountIsParty otherFee compact method={method} amount={direct} mode={fee.mode} value={fee.value} direction="in" otherSide="المورد"
              vesselLabel={(PAYMENT_METHOD_LABELS as Record<string, string>)[method] ?? method} onChange={(m, v) => setFee({ mode: m, value: v })} />
          )}
          {needsChoice ? null : toAccount > 0.005 ? (
            <div className="rounded-md bg-muted p-3 text-center text-xs text-muted-foreground">
              {formatEGP(toAccount)} تم خصم عليها من فلوسنا عند المورد — سيعودون رصيد لنا لديه لوحدهم.
            </div>
          ) : null}
          {asRequest && <div className="text-xs text-muted-foreground">الطلب سيذهب لمدير الشركة باختيارك، وبعد الموافقة الإلغاء يتم تنفيذه بنفس الخطوات.</div>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>تراجع</Button>
          <Button variant="destructive" onClick={submit} disabled={busy || !reason.trim() || (needsChoice && !choice)}>
            {busy ? "جاري..." : asRequest ? "إرسال الطلب" : "تأكيد الإلغاء"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
