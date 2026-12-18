import { OptionHint } from "@/components/ui/OptionHint";
import { useReview, useReviewBase } from "@/components/review/ReviewBeforeSave";
import { useCountDocLink } from "@/lib/countDocLink";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { HINTS } from "@/lib/optionHintTexts";
import { VesselAccountSelect, useHasVesselAccounts } from "@/components/payments/VesselAccountSelect";
import { feeQuestionCheck } from "@/lib/feeQuestion";
import { FeeField } from "@/components/payments/FeeField";
import type { FeeMode } from "@/lib/paymentFee";
import { vesselAccountError } from "@/lib/vesselAccounts";
import { fetchContactBalance } from "@/lib/contactBalances";
import { LockedRecipientInput, useCurrentUserName } from "@/components/LockedRecipient";
import { saveDocAnnotations } from "@/lib/docAnnotations";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PickerItemsToggle } from "@/components/PickerItemsPreview";
import { focusSection } from "@/lib/sectionFocus";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { BranchLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { useFormDraft } from "@/hooks/useFormDraft";
import { DraftRestoreBar } from "@/components/DraftRestoreBar";
import { Button } from "@/components/ui/button";
import { fetchSideBalance } from "@/lib/ledger";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ReturnDocPicker } from "@/components/ReturnDocPicker";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { VariantLine } from "@/components/VariantChips";
import type { VariantAttrs } from "@/lib/productVariant";
import { formatEGP, formatDateTime, formatDate } from "@/lib/format";
import { toast } from "sonner";
import { docSuccess, docError } from "@/lib/docToast";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { Loader2, Link2, Printer, AlertTriangle, FileText, User as UserIcon, Package, CreditCard, ShieldAlert } from "lucide-react";
import { AddAnotherBar } from "@/components/AddAnotherBar";
import { CollapsibleSection } from "@/components/CollapsibleSection";
import { loadAllPaymentMethods, choosable, PaymentMethodOption, methodRequiresReference, methodAccountLabel } from "@/lib/paymentMethods";
import { InvoiceDateInput } from "@/components/InvoiceDateInput";
import { FieldHint, ReadOnlyBox, FieldTitle } from "@/components/forms/Field";
import { DocHeader, DocTypeTabs, FieldLabel, InvoiceLayout, MobileTotalBar, Panel, PaymentVessels, SaveButtons, SumRow, SumSection, TotalBand } from "@/components/invoice/InvoiceScreen";
import { refundFor, refundRows } from "@/lib/invoiceScreen";
import { ShortcutsGuide } from "@/components/ShortcutsGuide";
import { saleShortcut, isTyping } from "@/lib/saleShortcuts";
import { exportToExcel } from "@/lib/export";
import { evaluateReturnPolicy } from "@/lib/returnPolicy";
import { useAuth } from "@/contexts/AuthContext";
import { logAudit } from "@/lib/roles";
import { cairoTodayDay } from "@/lib/cairoDate";
import { attachPaymentProofs, proofClock } from "@/lib/paymentProofs";
import { PaymentProofInput } from "@/components/payments/PaymentProofInput";
import { refundStateOf, canEditReturn, capsForEdit, fullEditDiff, oldAmountByProduct, oldQtyByProduct } from "@/lib/returnEdit";
import { submitDocumentEdit, submitMessage } from "@/lib/documentEdit";

interface Line extends VariantAttrs {
  invoice_item_id: string;
  product_id: string;
  product_name: string;
  unit_refund: number;
  /** the unit price on the invoice (after its discount) — the refund per piece may be lowered, never raised above it */
  max_unit: number;
  sold_qty: number;
  already_returned: number;
  max_qty: number;
  quantity: number;
}

const COMMON_REASONS = [
  "منتج تالف / معيب",
  "خطأ في الطلب",
  "عدم مطابقة المواصفات",
  "غير راضي عن المنتج",
  "أخرى",
];

type RefundMode = "cash" | "transfer" | "balance" | "mixed";

export default function NewSaleReturn() {
  const { id: branchId } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const presetInvoiceId = params.get("invoice");
  // «تعديل المرتجع» (0131): ?edit=<return id> opens this screen with the old return; saving cancels it and records
  // the new one on the old day (edit_sale_return).
  const editId = params.get("edit");
  const [editOld, setEditOld] = useState<{ id: string; number: string; total: number; day: string; qty: Record<string, number> } | null>(null);
  // the old return's quantity and money per product (edit mode) — for its prices and the full «قبل ← بعد»
  const oldAmounts = useRef<Record<string, { qty: number; amount: number }>>({});
  const [editReason, setEditReason] = useState("");
  const nav = useNavigate();

  const [invoice, setInvoice] = useState<any>(null);
  const [customer, setCustomer] = useState<any>(null);
  // the customer's ONE balance in this branch (+ = مدين لنا عنده) — owner 2026-11-14: the cashier asks him whether he
  // takes the money back or it comes off what he owes
  const [accountNet, setAccountNet] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    setAccountNet(null);
    if (!customer?.id) return;
    fetchSideBalance(customer.id, branchId).then((b) => {
      if (live && b) setAccountNet(Math.round(((b.customer_balance ?? 0) - (b.supplier_balance ?? 0)) * 100) / 100);
    }).catch(() => {});
    return () => { live = false; };
  }, [customer?.id, branchId]);
  const [lines, setLines] = useState<Line[]>([]);
  // 0353: opened from «مراجعة الفروقات» ⋮: once the document is picked, the item gets the difference's quantity; linked after the save
  const countLink = useCountDocLink("مرتجع لفرق الجرد: اختر فاتورة البيع التي فيها الصنف، وستُكتب الكمية وحدها.");
  const countApplied = useRef<string | null>(null);
  useEffect(() => {
    if (!countLink.active || !lines.length) return;
    const key = lines.map((l) => (l as any).invoice_item_id ?? (l as any).shipment_item_id ?? l.product_id).join(",");
    if (countApplied.current === key) return;
    countApplied.current = key;
    if (!lines.some((l) => l.product_id === countLink.productId)) {
      toast.warning("الصنف المطلوب من الجرد ليس في هذا المستند — اختر مستندًا آخر فيه الصنف");
      return;
    }
    setLines((ls) => ls.map((l) => l.product_id === countLink.productId ? { ...l, quantity: Math.min(countLink.qty || 1, Number(l.max_qty) || 0) } : l));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines.length, countLink.active]);

  const [reasonPick, setReasonPick] = useState(COMMON_REASONS[0]);
  const [reasonOther, setReasonOther] = useState("");
  const [notes, setNotes] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const __me = useCurrentUserName();
  useEffect(() => { if (__me && recipientName !== __me) setRecipientName(__me); }, [__me, recipientName]);
  const [invoiceDate, setInvoiceDate] = useState(cairoTodayDay());
  const [busy, setBusy] = useState(false);
  const { markClean } = useUnsavedChanges(lines.some((l) => (l.quantity ?? 0) > 0), "لديك مرتجع بيع غير محفوظ. هل تريد المغادرة وفقدان البيانات؟");
  const [openSections, setOpenSections] = useState({ customer: true, products: true, payment: true, summary: true });
  const toggleSection = (k: keyof typeof openSections) => setOpenSections((s) => focusSection(s, k));


  // Refund
  const [methodOptions, setMethodOptions] = useState<PaymentMethodOption[]>([]);
  const [refundMode, setRefundMode] = useState<RefundMode>("cash");
  const [transferMethod, setTransferMethod] = useState<string>("vodafone");
  // owner 2026-12-05: «العمولة علينا ولا على العميل؟» on the money paid back by a transfer (0336 record_return_fee)
  const [refundFee, setRefundFee] = useState<{ mode?: FeeMode; value: string }>({ value: "" });
  const [refundRef, setRefundRef] = useState("");
  const [refundProofs, setRefundProofs] = useState<File[]>([]);
  const [refundAccount, setRefundAccount] = useState("");
  const hasAccounts = useHasVesselAccounts(transferMethod);
  const [cashPart, setCashPart] = useState(0);
  const [transferPart, setTransferPart] = useState(0);
  const [balancePart, setBalancePart] = useState(0);

  // Invoice picker
  const [pickOpen, setPickOpen] = useState(false);

  // Print dialog
  const [printOpen, setPrintOpen] = useState(false);
  const [savedNumber, setSavedNumber] = useState("");

  // Return-window override
  const { user, profile, isOwner, canInBranch } = useAuth();
  const review = useReview(branchId);
  const reviewBase = useReviewBase(branchId);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const [overrideMeta, setOverrideMeta] = useState<{ daysSince: number; windowDays: number } | null>(null);
  const [overrideApproved, setOverrideApproved] = useState<{ reason: string; daysSince: number; windowDays: number } | null>(null);
  const [pendingDraft, setPendingDraft] = useState<boolean>(false);

  useEffect(() => {
    loadAllPaymentMethods().then((m) => setMethodOptions((m ?? []).filter((x) => choosable(x) && x.value !== "cash")));
  }, []);

  const pickInvoice = useCallback(async (invId: string, editQty?: Record<string, number>) => {
    setPickOpen(false);
    const { data: inv } = await supabase
      .from("invoices")
      .select("id, invoice_number, total, created_at, contact_id, contacts:contact_id(id, name, phone)")
      .eq("id", invId).maybeSingle();
    if (!inv) return toast.error("الفاتورة غير موجودة");
    // TODO Phase 2.2B: Remove after contacts.balance column is dropped
    if ((inv as any).contact_id && (inv as any).contacts) {
      
      (inv as any).contacts.balance = await fetchContactBalance((inv as any).contact_id);
    }
    const { data: items } = await supabase
      .from("invoice_items").select("id, product_id, product_name, brand, model, color, product_type, capacity, size, quantity, selling_price, line_discount, total")
      .eq("invoice_id", invId);

    // Already-returned per product on this invoice
    const { data: prevReturns } = await supabase
      .from("returns").select("id, status").eq("invoice_id", invId).eq("status", "active");
    const prevReturnIds = (prevReturns ?? []).map((r: any) => r.id);
    const prevByProduct: Record<string, number> = {};
    if (prevReturnIds.length) {
      const { data: prevItems } = await supabase
        .from("return_items").select("product_id, quantity").in("return_id", prevReturnIds);
      (prevItems ?? []).forEach((it: any) => {
        if (!it.product_id) return;
        prevByProduct[it.product_id] = (prevByProduct[it.product_id] ?? 0) + Number(it.quantity);
      });
    }

    const newLines: Line[] = (items ?? [])
      .filter((it: any) => it.product_id)
      .map((it: any) => {
        const qty = Number(it.quantity);
        const unit_refund = qty > 0 ? Number(it.total) / qty : Number(it.selling_price);
        const ret = prevByProduct[it.product_id] ?? 0;
        const max = Math.max(0, qty - ret);
        return {
          invoice_item_id: it.id,
          product_id: it.product_id,
          product_name: it.product_name,
          brand: it.brand ?? null,
          model: it.model ?? null,
          color: it.color ?? null,
          product_type: it.product_type ?? null,
          capacity: it.capacity ?? null,
          size: it.size ?? null,
          unit_refund,
          max_unit: unit_refund,
          sold_qty: qty,
          already_returned: ret,
          max_qty: max,
          quantity: 0, // owner design 2026-12-04: tick (✓) what comes back; an edit pre-fills the old return below
        };
      });

    if (editQty) {
      // the old return counts as not there: its pieces are free again and pre-filled
      const caps = capsForEdit(newLines.map((l) => ({ product_id: l.product_id, doc_qty: l.sold_qty, already_returned: l.already_returned })), editQty);
      newLines.forEach((l, i) => Object.assign(l, caps[i]));
      // and the price per piece it refunded (owner 2026-11-29: the price is editable, up to the invoice's)
      newLines.forEach((l) => {
        const o = oldAmounts.current[l.product_id];
        if (o && o.qty > 0) l.unit_refund = Math.min(l.max_unit, Math.round((o.amount / o.qty) * 100) / 100);
      });
    }

    setInvoice(inv);
    setCustomer((inv as any).contacts ?? null);
    setLines(newLines);
    if (!editQty) toast.success(`تم تحميل ${newLines.length} منتج من الفاتورة`);
  }, []);

  // Edit mode: load the old return, its lines and its refund method
  useEffect(() => {
    if (!editId) return;
    (async () => {
      const { data: r } = await supabase
        .from("returns")
        .select("id, invoice_id, return_number, status, invoice_date, created_at, migration_batch_id, reason, notes, refund_method, refund_reference, refund_account, total_refund, refund_cash_amount, refund_transfer_amount, refund_balance_amount")
        .eq("id", editId).maybeSingle();
      if (!r) { toast.error("المرتجع غير موجود"); return; }
      if (!canEditReturn(r as any, canInBranch("returns.update", branchId!))) {
        toast.error("لا يمكن تعديل هذا المرتجع (ملغي، أو قبل 2026، أو غير معك صلاحية «تعديل المرتجعات»)");
        nav(`/branch/${branchId}/sale-returns/${editId}`);
        return;
      }
      const { data: its } = await supabase.from("return_items").select("product_id, quantity, refund").eq("return_id", editId);
      const qty = oldQtyByProduct((its ?? []) as any);
      oldAmounts.current = oldAmountByProduct(((its ?? []) as any[]).map((x) => ({ product_id: x.product_id, quantity: x.quantity, amount: x.refund })));
      const rr: any = r;
      const day = String(rr.invoice_date ?? rr.created_at ?? "");
      setEditOld({ id: rr.id, number: rr.return_number, total: Number(rr.total_refund ?? 0), day, qty });
      if (rr.reason && COMMON_REASONS.includes(rr.reason)) setReasonPick(rr.reason);
      else if (rr.reason) { setReasonPick("أخرى"); setReasonOther(rr.reason); }
      setNotes(rr.notes ?? "");
      // the saved refund: its way AND its parts (a «مختلط» opened with empty parts before)
      const rs = refundStateOf(rr as any);
      setRefundMode(rs.mode as RefundMode);
      if (rs.method) setTransferMethod(rs.method);
      if (rs.mode === "mixed") { setCashPart(rs.cash); setTransferPart(rs.transfer); setBalancePart(rs.balance); }
      setRefundRef(rr.refund_reference ?? "");
      setRefundAccount(rr.refund_account ?? "");
      // 0395: the fee of the transfer back opens as it was saved (payment = on us, receipt = on the customer)
      const { data: fv } = await supabase.from("vouchers").select("type, amount")
        .eq("source_type", "return_fee").eq("source_id", editId).eq("status", "active").maybeSingle();
      if (fv) setRefundFee({ mode: (fv as any).type === "receipt" ? "other_fixed" : "fixed", value: String(Number((fv as any).amount)) });
      await pickInvoice(rr.invoice_id, qty);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId]);

  // Preload from URL ?invoice=
  useEffect(() => {
    if (presetInvoiceId && !invoice) pickInvoice(presetInvoiceId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetInvoiceId]);

  const updateLine = (i: number, patch: Partial<Line>) =>
    setLines(lines.map((l, idx) => idx === i ? { ...l, ...patch } : l));

  // ===== تسهيل إدخال الكميات: فوكس تلقائي + انتقال للصنف اللي بعده =====
  const qtyRefs = useRef<Array<HTMLInputElement | null>>([]);

  const focusNextQty = (from: number) => {
    for (let j = from + 1; j < lines.length; j++) {
      const el = qtyRefs.current[j];
      if (el && !el.disabled) { el.focus(); el.select?.(); return; }
    }
  };

  useEffect(() => {
    if (!openSections.products || lines.length === 0) return;
    const t = setTimeout(() => {
      const el = qtyRefs.current.find((x) => x && !x.disabled);
      el?.focus();
      el?.select?.();
    }, 120);
    return () => clearTimeout(t);
  }, [openSections.products, lines.length]);


  // ===== Local autosave (crash / accidental reload safety net) =====
  const draftSnapshot = {
    invoiceId: invoice?.id ?? null,
    lines,
    reasonPick, reasonOther, notes, invoiceDate,
    refundMode, transferMethod, refundRef, refundAccount,
    cashPart, transferPart, balancePart,
  };
  const formDraft = useFormDraft<typeof draftSnapshot>(
    "sale-return",
    [user?.id, branchId],
    draftSnapshot,
    !!invoice && lines.length > 0 && !busy && !editId,
  );
  const restoreDraft = async () => {
    const d = formDraft.draft?.data;
    if (!d?.invoiceId) return;
    await pickInvoice(d.invoiceId);
    setLines((cur) =>
      cur.map((l) => {
        const saved = (d.lines ?? []).find((x: Line) => x.product_id === l.product_id);
        return saved ? { ...l, quantity: Math.min(saved.quantity, l.max_qty), unit_refund: Math.min(l.max_unit, Math.max(0, Number(saved.unit_refund ?? l.unit_refund))) } : l;
      }),
    );
    setReasonPick(d.reasonPick ?? reasonPick);
    setReasonOther(d.reasonOther ?? "");
    setNotes(d.notes ?? "");
    setInvoiceDate(d.invoiceDate ?? invoiceDate);
    setRefundMode(d.refundMode ?? "cash");
    setTransferMethod(d.transferMethod ?? "vodafone");
    setRefundRef(d.refundRef ?? "");
    setRefundAccount(d.refundAccount ?? "");
    formDraft.dismiss();
  };

  const total = lines.reduce((s, l) => s + l.quantity * l.unit_refund, 0);

  useEffect(() => {
    if (refundMode === "cash") { setCashPart(total); setTransferPart(0); setBalancePart(0); }
    else if (refundMode === "transfer") { setCashPart(0); setTransferPart(total); setBalancePart(0); }
    else if (refundMode === "balance") { setCashPart(0); setTransferPart(0); setBalancePart(total); }
    else if (refundMode === "mixed" && total > 0) {
      // (total 0 = the lines are still loading — an edit keeps its saved split)
      // the money part stays, the rest of the (new) total goes on his account
      const money = Math.min(total, cashPart + transferPart);
      if (cashPart > total) setCashPart(total); else if (transferPart > total) setTransferPart(total);
      setBalancePart(Math.max(0, Math.round((total - money) * 100) / 100));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refundMode, total]);
  // «طريقة الاسترداد» rows (one money vessel + the rest on his account), src/lib/invoiceScreen.ts
  const refundState = { mode: refundMode, cash: cashPart, transfer: transferPart, balance: balancePart, method: transferMethod };
  const applyRefund = (method: string | null, amount: number) => {
    const r = refundFor(method, amount, total, transferMethod);
    if (r.method !== transferMethod) setRefundFee({ value: "" });
    setTransferMethod(r.method); setCashPart(r.cash); setTransferPart(r.transfer); setBalancePart(r.balance); setRefundMode(r.mode);
  };

  const mixedSum = cashPart + transferPart + balancePart;
  const mixedValid = refundMode !== "mixed" || Math.abs(mixedSum - total) < 0.01;
  const finalReason = reasonPick === "أخرى" ? reasonOther.trim() : reasonPick;

  // `approved` is passed by the owner-override dialog: the state update of overrideApproved is not visible yet
  // inside the same call (stale closure), so it used to re-open the dialog and never save.
  const submit = async (asDraft = false, approved: { reason: string; daysSince: number; windowDays: number } | null = null) => {
    if (busy) return;
    if (!invoice) return toast.error("اختر فاتورة أولاً");
    if (!finalReason) return toast.error("اكتب السبب");
    const activeLines = lines.filter((l) => l.quantity > 0);
    if (activeLines.length === 0) return toast.error("اختر منتج واحد على الأقل لإرجاعه");
    for (const l of activeLines) {
      if (l.quantity > l.max_qty) return toast.error(`الكمية أكبر من المتاح للمنتج ${l.product_name} (متاح: ${l.max_qty})`);
    }
    if (editId && !editReason.trim()) return toast.error("اكتب سبب التعديل");
    for (const l of activeLines) {
      if (l.unit_refund < 0 || l.unit_refund > l.max_unit + 0.005) return toast.error(`سعر «${l.product_name}» يجب أن يبقى من 0 حتى سعره في الفاتورة (${formatEGP(l.max_unit)})`);
    }
    const fullDiff = editId && editOld ? fullEditDiff(oldAmounts.current, activeLines.map((l) => ({ product_id: l.product_id, product_name: l.product_name, quantity: l.quantity, unit: l.unit_refund })), formatEGP, Object.fromEntries(lines.map((l) => [l.product_id, l.product_name]))) : [];
    if (editId && editOld && fullDiff.length === 0 && !window.confirm("الكميات والأسعار كما هي — تحفظ التعديل (السبب / الملاحظات / طريقة الرد) أيضاً؟")) return;
    if (!asDraft) {
      if (!mixedValid) return toast.error("مجموع التوزيع يجب أن يساوي إجمالي المرتجع");
      const needsRef = refundMode === "transfer" || (refundMode === "mixed" && transferPart > 0);
      // 0244: رقم العملية optional; the company account is required when the vessel has accounts
      if (needsRef && methodRequiresReference(transferMethod)
          && vesselAccountError({ method: transferMethod, transfer_to_account: refundAccount, transfer_from_account: refundAccount }))
        return toast.error("اختر حسابنا الذي الأموال تم تحويلها منه" );
      if (refundMode === "balance" && !customer) return toast.error("لا يمكن الإضافة لحساب العميل (الفاتورة نقدي)");
      if (refundMode === "mixed" && balancePart > 0 && !customer) return toast.error("لا يمكن الإضافة لحساب العميل (الفاتورة نقدي)");
      if (refundMode === "mixed" && cashPart > 0 && transferPart > 0) return toast.error("الأموال التي ستعود بطريقة واحدة (نقداً أو تحويلاً) — والباقي ينزل من حسابه");
      if (!editId && transferPart > 0) {
        const feeQ = feeQuestionCheck([{ method: transferMethod, mode: refundFee.mode }]);
        if (feeQ) return toast.error(feeQ);
      }

      // Return-window policy (skipped when this call is already an approved owner override, and for an edit:
      // the return already exists and only the owner edits)
      if (!editId && !(approved ?? overrideApproved)) {
        const policy = await evaluateReturnPolicy({
          invoiceId: invoice.id,
          invoiceDate: (invoice as any).invoice_date ?? invoice.created_at,
          isOwner,
        });
        if (policy.status === "blocked") {
          toast.error(`انتهت فترة الإرجاع (${policy.windowDays} يوم — الفاتورة من ${policy.daysSince} يوم). تواصل مع المالك للموافقة.`);
          return;
        }
        if (policy.status === "override_required") {
          setOverrideMeta({ daysSince: policy.daysSince, windowDays: policy.windowDays });
          setOverrideReason("");
          setPendingDraft(asDraft);
          setOverrideOpen(true);
          return;
        }
      }
    }
    if (!asDraft) {
      const ok = await review({
        title: editId ? "تعديل مرتجع بيع" : "مرتجع بيع",
        rows: [...reviewBase(),
          { label: "الفاتورة", value: `${invoice?.invoice_number ?? ""}${invoice?.contacts?.name ? ` — ${invoice.contacts.name}` : ""}` },
          ...lines.filter((l) => l.quantity > 0).map((l) => ({ label: l.product_name, value: `${l.quantity} × ${formatEGP(l.unit_refund)}` })),
          cashPart > 0 && { label: "يسترد نقدي", value: formatEGP(cashPart) },
          transferPart > 0 && { label: `يسترد ${transferMethod}`, value: formatEGP(transferPart) },
          balancePart > 0 && { label: "على حسابه", value: formatEGP(balancePart) },
          { label: "السبب", value: finalReason }, { label: "ملاحظات", value: notes.trim() }],
        amount: total, amountLabel: "قيمة المرتجع",
        effects: [{ label: "المخزن", after: `+${lines.reduce((t, l) => t + (l.quantity || 0), 0)} قطعة` },
          cashPart + transferPart > 0 && { label: "الخزينة", after: `−${formatEGP(cashPart + transferPart)}` }].filter(Boolean) as any,
      });
      if (!ok) return;
    }

    setBusy(true);
    try {
      // the money part goes out by ONE method (one till row); «مختلط» = that money + the rest on his account
      const refundMethodFinal = refundMode === "transfer" ? transferMethod
        : refundMode === "mixed" ? (transferPart > 0 ? transferMethod : "cash") : refundMode;
      const proofSince = proofClock();
      const itemsPayload = activeLines.map((l) => ({ product_id: l.product_id, quantity: l.quantity, refund: l.quantity * l.unit_refund }));
      if (editId) {
        // One transaction on the server: old return cancelled, new one on the old day (0131)
        // 0141: the owner's edit runs now; anybody else's goes to the owner as «طلب موافقة» with «قبل ← بعد»
        const label = `مرتجع بيع ${editOld?.number ?? ""}`.trim();
        const sub = await submitDocumentEdit({
          entity: "sale_return", entityId: editId, label, reason: editReason.trim(),
          payload: { rpc: "edit_sale_return", args: {
            _return_id: editId, _edit_reason: editReason.trim(), _reason: finalReason, _notes: notes.trim() || null,
            _refund_method: refundMethodFinal, _refund_reference: refundRef.trim() || null, _refund_account: refundAccount.trim() || null,
            _items: itemsPayload,
            // 0395: the fee follows the edit (none = no fee; not touched = the old fee carried over)
            _fee_mode: transferPart > 0 ? (refundFee.mode ?? null) : "none", _fee_value: Number(refundFee.value) || 0 },
            diff: fullDiff },
        });
        if (sub.mode === "requested") {
          formDraft.clear(); markClean();
          toast.success(submitMessage(sub, label));
          nav(-1);
          return;
        }
        const er = sub.result;
        if (!er) throw new Error("فشل التعديل");
        if (transferPart > 0) await attachPaymentProofs([{ files: refundProofs, method: transferMethod, amount: transferPart, branchId }], proofSince);
        try { await supabase.rpc("redistribute_installments_after_return" as any, { _invoice_id: invoice.id }); } catch { /* no plan */ }
        formDraft.clear(); markClean();
        const e: any = er;
        const back = Number(e.cash_refund ?? 0) + Number(e.transfer_refund ?? 0);
        docSuccess({
          title: `تم تعديل المرتجع ${e.old_return_number} ← ${e.return_number}`,
          docNumber: e.return_number,
          amount: Number(e.total_refund ?? total),
          description:
            `قبل: ${formatEGP(Number(e.old_total ?? 0))} • بعد: ${formatEGP(Number(e.total_refund ?? 0))}` +
            (Number(e.applied_to_debt ?? 0) > 0 ? ` • على حسابه: ${formatEGP(Number(e.applied_to_debt))}` : "") +
            (back > 0 ? ` • مرتجع أموال: ${formatEGP(back)}` : "") +
            " • القديم تم إلغاؤه بنفس التاريخ",
        });
        setSavedNumber(e.return_number);
        setPrintOpen(true);
        return;
      }
      await countLink.arm("sale_return");
      const { data: rr, error } = await supabase.rpc("register_sale_return_full" as any, {
        _invoice_id: invoice.id,
        _reason: finalReason,
        _notes: notes.trim() || null,
        _status: "active",
        _refund_method: refundMethodFinal,
        _refund_reference: refundRef.trim() || null,
        _refund_account: refundAccount.trim() || null,
        _refund_cash_amount: cashPart,
        _refund_transfer_amount: transferPart,
        _refund_balance_amount: balancePart,
        _items: itemsPayload as any,
      });
      if (error || !rr) throw error ?? new Error("فشل الحفظ");
      await countLink.link("sale_return", (rr as any).id);
      if (transferPart > 0) await attachPaymentProofs([{ files: refundProofs, method: transferMethod, amount: transferPart, branchId }], proofSince);
      const number = (rr as any).return_number as string;
      if (recipientName.trim() && (rr as any).id) {
        try { await saveDocAnnotations("sale_return", (rr as any).id, recipientName, notes); } catch (e) { console.warn(e); }
      }
      const appliedToDebt = Number((rr as any).applied_to_debt ?? 0);
      const cashBack = Number((rr as any).cash_refund ?? 0) + Number((rr as any).transfer_refund ?? 0);

      // Persist invoice_date if backdated (admin-only)
      const today = cairoTodayDay();
      if (invoiceDate && invoiceDate !== today && (rr as any).id) {
        // Central dated path (admin-only; moves the journal and treasury rows with the return).
        const { error: dErr } = await (supabase.rpc as any)("update_return_sovereign", {
          p_kind: "sale_return", p_return_id: (rr as any).id, p_date: invoiceDate, p_notes: null,
        });
        if (dErr) console.warn("invoice_date update blocked:", dErr.message);
      }
      // the fee WE carry on the transfer back (after the date, so it sits on the return's day)
      if (transferPart > 0 && (rr as any).id && ["fixed", "percent", "other_fixed", "other_percent"].includes(refundFee.mode ?? "")) {   // 0394: «على الطرف» = our income
        const { error: fErr } = await supabase.rpc("record_return_fee" as any, {
          p_kind: "sale_return", p_return_id: (rr as any).id, p_fee_mode: refundFee.mode, p_fee_value: Number(refundFee.value) || 0,
        });
        if (fErr) toast.error(`تم حفظ المرتجع لكن العمولة لم تُسجَّل: ${fErr.message}`);
      }

      // Stock, treasury, invoice returned quantities and customer balance are updated atomically in the database.
      // Redistribute installments if this invoice has a payment plan
      try {
        const { data: rd } = await supabase.rpc("redistribute_installments_after_return" as any, { _invoice_id: invoice.id });
        const r = rd as any;
        if (r?.cancelled_all) {
          toast.message(`المرتجع تجاوز قيمة المتبقي — تم إلغاء كل الأقساط (فائض ${r.overpayment} ج.م)`);
        } else if (r?.updated_installments > 0) {
          toast.message(`تم إعادة توزيع ${r.updated_installments} قسط بعد المرتجع`);
        }
      } catch (e) { /* ignore if no plan */ }

      formDraft.clear(); markClean();
      docSuccess({
        title: "تم تسجيل مرتجع البيع بنجاح",
        docNumber: number,
        amount: total,
        description:
          `عدد الأصناف: ${activeLines.length}` +
          (appliedToDebt > 0 ? ` • تم خصمه من الدين: ${formatEGP(appliedToDebt)}` : "") +
          (cashBack > 0 ? ` • تم ردّه نقداً من الخزينة: ${formatEGP(cashBack)}` : ""),
      });
      setSavedNumber(number);
      if (newAfterSaveRef.current) { newAfterSaveRef.current = false; resetForNew(); return; }
      setPrintOpen(true);

    } catch (err: any) {
      newAfterSaveRef.current = false;
      docError({ title: editId ? "فشل تعديل مرتجع البيع" : "فشل حفظ مرتجع البيع", description: err.message ?? "خطأ غير متوقع" });
    } finally {
      setBusy(false);
    }
  };

  const confirmOwnerOverride = async () => {
    const reason = overrideReason.trim();
    if (!reason) return toast.error("اكتب سبب التجاوز");
    if (!overrideMeta || !invoice) return;
    const meta = { reason, daysSince: overrideMeta.daysSince, windowDays: overrideMeta.windowDays };
    setOverrideApproved(meta);
    setOverrideOpen(false);
    try {
      await logAudit({
        userId: user!.id,
        userName: profile?.name ?? "",
        action: "UPDATE",
        entity: "return_owner_override",
        entityId: invoice.id,
        details: {
          invoice_id: invoice.id,
          invoice_number: invoice.invoice_number,
          days_since: meta.daysSince,
          window_days: meta.windowDays,
          reason,
          owner_id: user!.id,
        },
      });
    } catch (error) {
      console.error("تعذر تسجيل موافقة تجاوز مدة المرتجع", error);
    }
    await submit(pendingDraft, meta);
    setOverrideApproved(null);
  };

  // Keys of the invoice screens (owner design 2026-12-04, src/lib/saleShortcuts.ts): F2 the original invoice,
  // F3 the quantity, F8 nothing back on the selected line, F9 save, F10 save & new
  const newAfterSaveRef = useRef(false);
  const [selLine, setSelLine] = useState<number | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const resetForNew = () => {
    setInvoice(null); setCustomer(null); setLines([]); setNotes(""); setReasonPick(COMMON_REASONS[0]); setReasonOther("");
    setRefundMode("cash"); setRefundRef(""); setRefundAccount(""); setRefundProofs([]); setSelLine(null); setRefundFee({ value: "" });
    setInvoiceDate(cairoTodayDay()); formDraft.clear(); markClean();
  };
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    if (e.defaultPrevented || pickOpen || document.querySelector("[role=dialog][data-state=open]")) return;
    const a = saleShortcut(e, isTyping(document.activeElement));
    if (!a) return;
    const sel = selLine != null && selLine < lines.length ? selLine : null;
    switch (a) {
      case "search": if (!editId) { e.preventDefault(); setPickOpen(true); } return;
      case "qty": { e.preventDefault(); const el = qtyRefs.current[sel ?? 0]; el?.focus(); el?.select?.(); return; }
      case "remove_line": if (sel != null) { e.preventDefault(); updateLine(sel, { quantity: 0 }); } return;
      case "save": case "save_print": e.preventDefault(); submit(false); return;
      case "save_new": e.preventDefault(); if (!editId) newAfterSaveRef.current = true; submit(false); return;
      case "help": e.preventDefault(); setShortcutsOpen(true); return;
    }
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
  const exportLines = () => {
    const rows = lines.filter((l) => l.quantity > 0);
    if (!rows.length) { toast.error("علّم الأصناف المرتجعة أولاً"); return; }
    exportToExcel("مرتجع بيع جديد", [{ name: "الأصناف", rows: rows.map((l, n) => ({
      "#": n + 1, "الصنف": l.product_name, "المباع": l.sold_qty, "كمية المرتجع": l.quantity, "السعر": l.unit_refund, "قيمة المرتجع": l.quantity * l.unit_refund,
    })) }]);
  };
  const refundOptions = methodOptions.map((o) => ({ value: o.value, label: o.label.replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, ""), direct: (o as any).direct ?? null }));

  const printReceipt = (size: "thermal" | "a4") => {
    const html = `<!doctype html><html dir="rtl"><head><meta charset="utf-8"><title>${savedNumber}</title>
      <style>
        body{font-family:system-ui,Arial;padding:${size === "thermal" ? "8px" : "24px"};max-width:${size === "thermal" ? "80mm" : "210mm"};margin:auto}
        h2{margin:4px 0;text-align:center}
        table{width:100%;border-collapse:collapse;margin-top:8px;font-size:13px}
        td,th{border-bottom:1px dashed #999;padding:4px;text-align:right}
        .tot{font-weight:bold;font-size:16px;margin-top:8px;display:flex;justify-content:space-between}
        .meta{font-size:12px;color:#444;margin:4px 0}
      </style></head><body>
      <h2>إيصال مرتجع بيع</h2>
      <div class="meta">رقم: ${savedNumber}</div>
      <div class="meta">فاتورة: ${invoice?.invoice_number}</div>
      <div class="meta">العميل: ${customer?.name ?? "نقدي"}</div>
      <div class="meta">التاريخ: ${formatDateTime(new Date().toISOString())}</div>
      <div class="meta">السبب: ${finalReason}</div>
      <table><thead><tr><th>المنتج</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody>
        ${lines.filter((l) => l.quantity > 0).map((l) => `<tr><td>${l.product_name}</td><td>${l.quantity}</td><td>${formatEGP(l.unit_refund)}</td><td>${formatEGP(l.quantity * l.unit_refund)}</td></tr>`).join("")}
      </tbody></table>
      <div class="tot"><span>إجمالي المسترد</span><span>${formatEGP(total)}</span></div>
      ${cashPart > 0 ? `<div class="meta">نقدي: ${formatEGP(cashPart)}</div>` : ""}
      ${transferPart > 0 ? `<div class="meta">تحويل: ${formatEGP(transferPart)} (${transferMethod})${refundRef ? " - " + refundRef : ""}</div>` : ""}
      ${balancePart > 0 ? `<div class="meta">على حساب العميل: ${formatEGP(balancePart)}</div>` : ""}
      <script>window.onload=()=>{window.print();setTimeout(()=>window.close(),300)}</script>
      </body></html>`;
    const w = window.open("", "_blank", "width=600,height=800");
    if (!w) return;
    w.document.write(html); w.document.close();
  };

  const rRows = refundRows(refundState);
  return (
    <BranchLayout>
      {editId ? (
        <PageHeader title={`تعديل مرتجع بيع ${editOld?.number ?? ""}`} subtitle="عند الحفظ: المرتجع القديم يتم إلغاؤه والجديد يُسجَّل بنفس تاريخه" />
      ) : (<>
        <h1 className="sr-only">مرتجع بيع جديد</h1>
        <DocTypeTabs current="sale_return" branchId={branchId!} onShortcuts={() => setShortcutsOpen(true)} />
      </>)}
      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto" dir="rtl">
          <DialogHeader><DialogTitle>اختصارات شاشات الفواتير</DialogTitle></DialogHeader>
          <div className="text-xs text-muted-foreground">في المرتجع: F2 يختار الفاتورة الأصلية بدل البحث عن صنف.</div>
          <ShortcutsGuide compact />
        </DialogContent>
      </Dialog>

      {editId && editOld && (
        <div dir="rtl" className="mb-3 rounded-xl border-2 border-primary/40 bg-primary/5 p-3 text-sm font-medium space-y-1">
          <div className="font-extrabold text-primary">✏️ تعدّل المرتجع {editOld.number} — قيمته {formatEGP(editOld.total)} — بتاريخ {formatDate(editOld.day)}</div>
          <div>ما سيحدث عند الحفظ: يُلغى المرتجع القديم (ويبقى في القائمة ملغياً) ويُسجَّل مرتجع جديد بنفس التاريخ وبنفس الفاتورة. وفي هذا اليوم تُظهر الخزينة والمخزن والقيد الفرق فقط.</div>
        </div>
      )}

      {formDraft.draft && !invoice && !editId && (
        <DraftRestoreBar savedAt={formDraft.draft.savedAt} summary={`${formDraft.draft.data.lines?.length ?? 0} صنف`}
          onRestore={restoreDraft} onDismiss={formDraft.clear} />
      )}

      <InvoiceLayout
        main={<>
          {/* ============ العميل والسبب والتاريخ ============ */}
          <DocHeader testId="sr-party"
            party={<>
              <FieldLabel>العميل *</FieldLabel>
              <ReadOnlyBox><span className="truncate">{customer?.name ?? (invoice ? "نقدي" : "يُملأ من الفاتورة")}</span></ReadOnlyBox>
            </>}
            middle={[<div key="reason">
              <FieldLabel>السبب *</FieldLabel>
              <Select value={reasonPick} onValueChange={setReasonPick}>
                  <SelectTrigger className="h-10"><SelectValue /></SelectTrigger>
                  <SelectContent>{COMMON_REASONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
                </Select>
                {reasonPick === "أخرى" && <Input value={reasonOther} onChange={(e) => setReasonOther(e.target.value)} placeholder="اكتب السبب" className="mt-1.5 h-10" />}
            </div>]}
            date={editId ? (<>
              <FieldLabel>تاريخ المرتجع</FieldLabel>
              <ReadOnlyBox>{editOld ? formatDate(editOld.day) : "…"} <span className="text-[11px] font-normal text-muted-foreground">(نفس التاريخ)</span></ReadOnlyBox>
              <FieldHint>تعديل المرتجع يبقى على تاريخه.</FieldHint>
            </>) : <InvoiceDateInput value={invoiceDate} onChange={setInvoiceDate} label="تاريخ المرتجع" />}
            below={invoice && customer && accountNet != null && (
              <div className="text-xs text-muted-foreground">
                رصيد حسابه: <b className={accountNet > 0.005 ? "text-success" : accountNet < -0.005 ? "text-destructive" : ""}>{formatEGP(Math.abs(accountNet))} {accountNet > 0.005 ? "مدين" : accountNet < -0.005 ? "دائن" : "صفر"}</b>
                {customer?.phone && <span dir="ltr" className="font-mono mr-3">{customer.phone}</span>}
              </div>
            ) || null}
          />

          {/* ============ الفاتورة الأصلية وأصنافها ============ */}
          <Panel testId="sr-lines">
            {editId ? (
              <div className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm">فاتورة البيع الأصلية: <b className="font-mono">{invoice?.invoice_number ?? "…"}</b></div>
            ) : (
              <ReturnDocPicker kind="sale" branchId={branchId!} open={pickOpen} onOpenChange={setPickOpen} onPick={(id) => pickInvoice(id)}>
                <button type="button" data-testid="pick-original"
                  className="w-full rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm text-warning text-right flex items-center gap-2 hover:bg-warning/15">
                  <FileText className="w-4 h-4 shrink-0" />
                  {invoice
                    ? <span className="truncate">الفاتورة <b className="font-mono">{invoice.invoice_number}</b> — {formatEGP(invoice.total)} <span className="text-xs">(اضغط لتغييرها)</span></span>
                    : <span>اختر فاتورة البيع الأصلية <span dir="ltr">(F2)</span> ← أصنافها تظهر لتعلّم ما تريد إرجاعه</span>}
                </button>
              </ReturnDocPicker>
            )}
            {!invoice ? (
              <div className="mt-3 p-6 text-center text-muted-foreground text-sm border border-dashed border-border rounded-lg">
                <Package className="w-8 h-8 mx-auto mb-1 opacity-40" /> اختر الفاتورة الأصلية لعرض أصنافها
              </div>
            ) : lines.length === 0 ? (
              <div className="mt-3 p-6 text-center text-muted-foreground text-sm">لا توجد منتجات قابلة للإرجاع في هذه الفاتورة</div>
            ) : (
              <div className="mt-3 overflow-x-auto rounded-lg border border-border">
                <table className="w-full min-w-[560px] text-sm table-fixed border-collapse" data-no-resize data-testid="sr-lines-table">
                  <colgroup><col className="w-10" /><col /><col className="w-16" /><col className="w-24" /><col className="w-32" /><col className="w-28" /></colgroup>
                  <thead><tr className="bg-muted/60 text-xs text-muted-foreground">
                    <th className="p-2 font-medium">✓</th>
                    <th className="p-2 text-right font-medium">الصنف</th>
                    <th className="p-2 font-medium">المباع</th>
                    <th className="p-2 font-medium">كمية المرتجع</th>
                    <th className="p-2 font-medium">السعر</th>
                    <th className="p-2 font-medium">قيمة المرتجع</th>
                  </tr></thead>
                  <tbody>
                    {lines.map((l, i) => {
                      const on = l.quantity > 0;
                      return (
                        <tr key={l.invoice_item_id} onFocusCapture={() => setSelLine(i)} className={`border-t border-border ${on ? "bg-warning/5" : ""} ${selLine === i ? "outline outline-1 -outline-offset-1 outline-primary/60" : ""}`}>
                          <td className="p-2 text-center">
                            <input type="checkbox" className="w-4 h-4" checked={on} disabled={l.max_qty === 0} aria-label={`إرجاع ${l.product_name}`}
                              onChange={(e) => { updateLine(i, { quantity: e.target.checked ? Math.max(1, l.max_qty) : 0 }); if (e.target.checked) setTimeout(() => { qtyRefs.current[i]?.focus(); qtyRefs.current[i]?.select?.(); }, 30); }} />
                          </td>
                          <td className="p-2 min-w-0">
                            <div className="font-semibold leading-snug line-clamp-2">{l.product_name}</div>
                            <VariantLine attrs={l as any} className="block" />
                            {l.already_returned > 0 && <div className="text-[11px] text-muted-foreground">مرتجع سابق {l.already_returned} — متاح {l.max_qty}</div>}
                          </td>
                          <td className="p-2 text-center tabular-nums">{l.sold_qty}</td>
                          <td className="p-1.5">
                            <Input ref={(el) => { qtyRefs.current[i] = el; }} type="number" min={0} max={l.max_qty} value={l.quantity} disabled={l.max_qty === 0}
                              aria-label={`كمية المرتجع — ${l.product_name}`} className="h-8 text-center tabular-nums"
                              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); focusNextQty(i); } }}
                              onChange={(e) => updateLine(i, { quantity: Math.max(0, Math.min(l.max_qty, Number(e.target.value))) })} />
                          </td>
                          <td className="p-1.5">
                            {/* owner 2026-11-29: the refund per piece can be lowered, never above the invoice's price */}
                            <Input type="number" min={0} max={l.max_unit} step="0.01" value={l.unit_refund} disabled={l.max_qty === 0}
                              aria-label={`سعر الوحدة — ${l.product_name}`} className="h-8 text-center tabular-nums" title={`سعره في الفاتورة ${formatEGP(l.max_unit)}`}
                              onChange={(e) => updateLine(i, { unit_refund: Math.max(0, Math.min(l.max_unit, Number(e.target.value) || 0)) })} />
                          </td>
                          <td className="p-2 text-center font-bold tabular-nums">{formatEGP(l.quantity * l.unit_refund)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          {/* ============ الملاحظات ============ */}
          <Panel testId="sr-notes">
            <div className="grid gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <div><FieldLabel>ملاحظات</FieldLabel><Textarea rows={1} value={notes} onChange={(e) => setNotes(e.target.value)} className="resize-none min-h-9 text-sm" /></div>
              <div><FieldLabel>المستلم</FieldLabel><LockedRecipientInput value={recipientName} className="" /></div>
            </div>
            {editId && editOld && (
              <div className="space-y-1.5 border-t border-border mt-3 pt-2">
                <div className="text-xs font-bold text-muted-foreground">قبل ← بعد</div>
                {(() => {
                  const d = fullEditDiff(oldAmounts.current, lines.filter((l) => l.quantity > 0).map((l) => ({ product_id: l.product_id, product_name: l.product_name, quantity: l.quantity, unit: l.unit_refund })), formatEGP, Object.fromEntries(lines.map((l) => [l.product_id, l.product_name])));
                  return d.length === 0
                    ? <div className="text-xs text-muted-foreground">الكميات والأسعار كما هي</div>
                    : d.map((t) => <div key={t} className="text-xs" data-testid="return-edit-diff">{t}</div>);
                })()}
                <FieldLabel>سبب التعديل *</FieldLabel>
                <Textarea rows={2} value={editReason} onChange={(e) => setEditReason(e.target.value)} placeholder="مثال: العميل أعد الكنكة فقط والغسالة تم تسجيلها بالغلط" />
                <div className="mt-1.5"><CancelReasonChips value={editReason} onChange={setEditReason} kind="edit" /></div>
              </div>
            )}
          </Panel>
        </>}

        aside={<>
          <SumSection n={1} title="الحساب">
            <SumRow label="عدد الأصناف" value={lines.filter((l) => l.quantity > 0).length} />
            <SumRow label="إجمالي الكمية" value={lines.reduce((t, l) => t + l.quantity, 0)} />
            <SumRow label="مجموع المرتجع" value={formatEGP(total)} valueClass="font-semibold" />
          </SumSection>
          <TotalBand tone="amber" label="إجمالي المسترد" value={total} testId="sr-total" />

          {customer && accountNet != null && accountNet > 0.005 && refundMode !== "balance" && (cashPart + transferPart) > 0 && (
            <div className="rounded-md border border-warning/50 bg-warning/10 p-2 text-xs flex flex-wrap items-center justify-between gap-2">
              <span>العميل عليه <b>{formatEGP(accountNet)}</b> — الأفضل تنزل المرتجع من حسابه بدل ما ترجعله فلوس.</span>
              <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => applyRefund(null, 0)}>نزّلها من حسابه</Button>
            </div>
          )}
          <PaymentVessels title="طريقة الاسترداد (يخرج منا)" hint={<OptionHint {...HINTS.saleReturnMoney} testId="hint-sale-return-money" />} options={refundOptions} rows={rRows} total={total} maxRows={1}
            creditActive={refundMode === "balance"} creditLabel="خصم من رصيده" canCredit={!!customer}
            creditHint="المرتجع كله ينزل من حساب العميل"
            onPick={(m) => applyRefund(m, rRows[0]?.amount && refundMode === "mixed" ? rRows[0].amount : total)}
            onCredit={() => applyRefund(null, 0)}
            onAmount={(_i, v) => applyRefund(rRows[0]?.method ?? "cash", v)}
            onRemove={() => customer ? applyRefund(null, 0) : toast.error("بيع نقدي من غير عميل: المرتجع يرجع فلوس")}
            onAddRow={() => {}}
            details={(i) => {
              const m = rRows[i]?.method;
              if (!m || m === "cash") return null;
              return (
                <div className="mt-1.5 grid grid-cols-2 gap-1.5 rounded-md bg-muted/40 p-2">
                  <div className="col-span-2"><FieldLabel>{hasAccounts ? "حسابنا اللي بنحوّل منه *" : methodAccountLabel(transferMethod)}</FieldLabel>
                    <VesselAccountSelect sending method={transferMethod} className="h-8" value={refundAccount} onChange={setRefundAccount} /></div>
                  <div className="col-span-2"><FieldLabel>رقم العملية</FieldLabel>
                    <Input value={refundRef} onChange={(e) => setRefundRef(e.target.value)} className="h-8" placeholder="اختياري" /></div>
                  <div className="col-span-2"><PaymentProofInput compact files={refundProofs} onChange={setRefundProofs} /></div>
                  <div className="col-span-2">
                    <FeeField compact method={transferMethod} amount={transferPart} mode={refundFee.mode} value={refundFee.value}
                      direction="out" otherSide="العميل" party="العميل"
                      vesselLabel={refundOptions.find((o) => o.value === transferMethod)?.label ?? transferMethod}
                      otherFee amountIsParty onChange={(m, v) => setRefundFee({ mode: m, value: v })} />
                  </div>
                </div>
              );
            }} />

          {editId ? (
            <Button onClick={() => submit(false)} disabled={busy || total === 0 || !invoice || !editOld} className="w-full h-11 font-bold" data-testid="save-invoice">
              {busy && <Loader2 className="w-4 h-4 animate-spin" />} حفظ التعديل
            </Button>
          ) : (
            <SaveButtons tone="amber" busy={busy} disabled={total === 0 || !invoice} saveLabel="حفظ المرتجع"
              onSave={() => submit(false)} onSaveNew={() => { newAfterSaveRef.current = true; submit(false); }}
              onExcel={exportLines} onNew={() => { if (!lines.some((l) => l.quantity > 0) || window.confirm("هتفضّي المرتجع الحالي؟")) resetForNew(); }} />
          )}
        </>} />

      {!editId && <MobileTotalBar label="إجمالي المسترد" total={total} onSave={() => submit(false)} busy={busy} disabled={total === 0 || !invoice} />}

      {/* Invoice picker */}

      {/* Owner override — return window exceeded */}
      <Dialog open={overrideOpen} onOpenChange={(o) => { setOverrideOpen(o); if (!o) setPendingDraft(false); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-warning">
              <ShieldAlert className="w-5 h-5" /> تجاوز فترة الإرجاع
            </DialogTitle>
            <DialogDescription>
              {overrideMeta && (
                <>فترة الإرجاع المسموح بها: <b>{overrideMeta.windowDays} يوم</b>. هذه الفاتورة مرّ عليها <b>{overrideMeta.daysSince} يوم</b>. بصفتك المالك يمكنك التجاوز مع تسجيل السبب.</>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <FieldTitle>سبب التجاوز (مطلوب)</FieldTitle>
            <Textarea rows={3} value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} placeholder="اكتب سبب واضح للسماح بالمرتجع بعد انتهاء الفترة" />
          </div>
          <DialogFooter className="gap-2 flex-row">
            <Button variant="outline" onClick={() => setOverrideOpen(false)}>إلغاء</Button>
            <Button onClick={confirmOwnerOverride} className="bg-warning text-warning-foreground hover:bg-warning/90 gap-2">
              <ShieldAlert className="w-4 h-4" /> متابعة بصفتي المالك
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Print dialog */}
      <Dialog open={printOpen} onOpenChange={(o) => { setPrintOpen(o); if (!o) nav(`/branch/${branchId}/invoices?tab=sale_return`); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>طباعة إيصال المرتجع</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">تم حفظ مرتجع البيع رقم {savedNumber}.</p>
          <DialogFooter className="gap-2 flex-row">
            <Button variant="outline" onClick={() => { setPrintOpen(false); nav(`/branch/${branchId}/invoices?tab=sale_return`); }}>تخطي</Button>
            <Button variant="outline" onClick={() => printReceipt("thermal")} className="gap-2"><Printer className="w-4 h-4" />حرارية</Button>
            <Button onClick={() => printReceipt("a4")} className="gap-2"><Printer className="w-4 h-4" />A4</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </BranchLayout>
  );
}
