import { OptionHint } from "@/components/ui/OptionHint";
import { useReview, useReviewBase } from "@/components/review/ReviewBeforeSave";
import { useCountDocLink } from "@/lib/countDocLink";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { HINTS } from "@/lib/optionHintTexts";
import { useAccountNet } from "@/components/contact/CurrentBalance";
import { feeQuestionCheck } from "@/lib/feeQuestion";
import { FeeField } from "@/components/payments/FeeField";
import type { FeeMode } from "@/lib/paymentFee";
import { netText, netTone } from "@/lib/netBalance";
import { VesselAccountSelect, useHasVesselAccounts } from "@/components/payments/VesselAccountSelect";
import { vesselAccountError } from "@/lib/vesselAccounts";
import { fetchContactBalance } from "@/lib/contactBalances";
import { onAccountWarning } from "@/lib/purchaseReturnWarning";
import { fetchSideBalances } from "@/lib/ledger";
import { LockedRecipientInput, useCurrentUserName } from "@/components/LockedRecipient";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ReturnDocPicker } from "@/components/ReturnDocPicker";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { VariantLine } from "@/components/VariantChips";
import type { VariantAttrs } from "@/lib/productVariant";
import { formatEGP, formatDateTime, formatDate } from "@/lib/format";
import { InvoiceDateInput } from "@/components/InvoiceDateInput";
import { BackdateDrawerQuestion } from "@/components/shifts/BackdateDrawerQuestion";
import { BACKDATE_MISSING, backdateMissing } from "@/lib/backdateDrawer";
import { FieldHint, ReadOnlyBox } from "@/components/forms/Field";
import { toast } from "sonner";
import { docSuccess, docError } from "@/lib/docToast";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { Loader2, Link2, Printer, AlertTriangle, FileText, User as UserIcon, Package, CreditCard } from "lucide-react";
import { AddAnotherBar } from "@/components/AddAnotherBar";
import { CollapsibleSection } from "@/components/CollapsibleSection";
import { loadAllPaymentMethods, choosable, PaymentMethodOption, methodRequiresReference, methodAccountLabel } from "@/lib/paymentMethods";
import { cairoTodayDay } from "@/lib/cairoDate";
import { attachPaymentProofs, proofClock } from "@/lib/paymentProofs";
import { PaymentProofInput } from "@/components/payments/PaymentProofInput";
import { refundStateOf, canEditReturn, capsForEdit, fullEditDiff, oldAmountByProduct, oldQtyByProduct } from "@/lib/returnEdit";
import { submitDocumentEdit, submitMessage } from "@/lib/documentEdit";
import { DocHeader, DocTypeTabs, FieldLabel, InvoiceLayout, MobileTotalBar, Panel, PaymentVessels, SaveButtons, SumRow, SumSection, TotalBand } from "@/components/invoice/InvoiceScreen";
import { refundFor, refundRows } from "@/lib/invoiceScreen";
import { ShortcutsGuide } from "@/components/ShortcutsGuide";
import { saleShortcut, isTyping } from "@/lib/saleShortcuts";
import { exportToExcel } from "@/lib/export";

interface Line extends VariantAttrs {
  shipment_item_id?: string;
  product_id: string;
  product_name: string;
  unit_cost: number;
  /** the price on the purchase invoice — a purchase return goes back at it or higher, never lower (server too) */
  min_unit: number;
  received_qty: number;
  already_returned: number;
  max_qty: number;
  quantity: number;
}

const COMMON_REASONS = [
  "منتج تالف / معيب",
  "خطأ في الطلب",
  "عدم مطابقة المواصفات",
  "زيادة في الكمية",
  "اتفاق مع المورد",
  "أخرى",
];

type RefundMode = "cash" | "transfer" | "balance" | "mixed";

export default function NewPurchaseReturn() {
  const { id: branchId } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const presetShipmentId = params.get("shipment");
  const { user, canInBranch } = useAuth();
  const review = useReview(branchId);
  const reviewBase = useReviewBase(branchId);
  // «تعديل المرتجع» (0131): ?edit=<return id> — saving cancels the old return and records the new one on its day
  const editId = params.get("edit");
  const [editOld, setEditOld] = useState<{ id: string; number: string; total: number; day: string; qty: Record<string, number>; balance?: number } | null>(null);
  // the old return's quantity and money per product (edit mode) — for its prices and the full «قبل ← بعد»
  const oldAmounts = useRef<Record<string, { qty: number; amount: number }>>({});
  const [editReason, setEditReason] = useState("");
  const nav = useNavigate();

  const [shipment, setShipment] = useState<any>(null);
  const [supplier, setSupplier] = useState<any>(null);
  const supplierNet = useAccountNet(supplier?.id ?? null, branchId);
  const [lines, setLines] = useState<Line[]>([]);
  // 0353: opened from «مراجعة الفروقات» ⋮: once the document is picked, the item gets the difference's quantity; linked after the save
  const countLink = useCountDocLink("مرتجع لفرق الجرد: اختر فاتورة الشراء التي فيها الصنف، وستُكتب الكمية وحدها.");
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
  const { markClean } = useUnsavedChanges(lines.some((l) => (l.quantity ?? 0) > 0), "لديك مرتجع شراء غير محفوظ. هل تريد المغادرة وفقدان البيانات؟");
  const [openSections, setOpenSections] = useState({ supplier: true, products: true, payment: true, summary: true });
  const toggleSection = (k: keyof typeof openSections) => setOpenSections((s) => focusSection(s, k));


  // Refund
  const [methodOptions, setMethodOptions] = useState<PaymentMethodOption[]>([]);
  const [refundMode, setRefundMode] = useState<RefundMode>("cash");
  const [transferMethod, setTransferMethod] = useState<string>("vodafone");
  // owner 2026-12-05: «العمولة علينا ولا على المورد؟» on the money he sends back by a transfer (0336 record_return_fee)
  const [refundFee, setRefundFee] = useState<{ mode?: FeeMode; value: string }>({ value: "" });
  const [refundRef, setRefundRef] = useState("");
  const [refundProofs, setRefundProofs] = useState<File[]>([]);
  const [refundAccount, setRefundAccount] = useState("");
  const hasAccounts = useHasVesselAccounts(transferMethod);
  const [cashPart, setCashPart] = useState(0);
  const [transferPart, setTransferPart] = useState(0);
  const [balancePart, setBalancePart] = useState(0);

  // Shipment picker
  const [pickOpen, setPickOpen] = useState(false);

  // Print dialog
  const [printOpen, setPrintOpen] = useState(false);
  const [savedNumber, setSavedNumber] = useState("");

  useEffect(() => {
    loadAllPaymentMethods().then((m) => setMethodOptions((m ?? []).filter((x) => choosable(x) && x.value !== "cash")));
  }, []);

  const pickShipment = useCallback(async (shipId: string, editQty?: Record<string, number>) => {
    setPickOpen(false);
    const { data: sh } = await supabase
      .from("shipments")
      .select("id, shipment_number, arrival_date, total_cost, notes, contact_id, contacts:contact_id(id, name, phone), shipment_items(id, product_id, product_name, brand, model, color, product_type, capacity, size, quantity, cost_price)")
      .eq("id", shipId).maybeSingle();
    if (!sh) return toast.error("الفاتورة غير موجودة");
    // TODO Phase 2.2B: Remove after contacts.balance column is dropped
    if ((sh as any).contact_id && (sh as any).contacts) {
      
      (sh as any).contacts.balance = await fetchContactBalance((sh as any).contact_id, "supplier");
    }

    // Already-returned per product on this shipment
    const { data: prevReturns } = await supabase
      .from("purchase_returns" as any).select("id, status").eq("shipment_id", shipId).eq("status", "active");
    const prevIds = (prevReturns ?? []).map((r: any) => r.id);
    const prevByProduct: Record<string, number> = {};
    if (prevIds.length) {
      const { data: prevItems } = await supabase
        .from("purchase_return_items" as any)
        .select("product_id, quantity").in("purchase_return_id", prevIds);
      (prevItems ?? []).forEach((it: any) => {
        if (!it.product_id) return;
        prevByProduct[it.product_id] = (prevByProduct[it.product_id] ?? 0) + Number(it.quantity);
      });
    }

    // Stock for cap
    const productIds = ((sh as any).shipment_items ?? []).map((it: any) => it.product_id).filter(Boolean);
    const stockById: Record<string, number> = {};
    if (productIds.length) {
      const { data: prods } = await supabase.from("products").select("id, quantity").in("id", productIds);
      (prods ?? []).forEach((p: any) => { stockById[p.id] = Number(p.quantity ?? 0); });
    }

    const newLines: Line[] = ((sh as any).shipment_items ?? [])
      .filter((it: any) => it.product_id)
      .map((it: any) => {
        const recv = Number(it.quantity);
        const ret = prevByProduct[it.product_id] ?? 0;
        const inStock = stockById[it.product_id] ?? 0;
        const max = Math.max(0, Math.min(recv - ret, inStock));
        return {
          shipment_item_id: it.id,
          product_id: it.product_id,
          product_name: it.product_name,
          brand: it.brand ?? null,
          model: it.model ?? null,
          color: it.color ?? null,
          product_type: it.product_type ?? null,
          capacity: it.capacity ?? null,
          size: it.size ?? null,
          unit_cost: Number(it.cost_price),
          min_unit: Number(it.cost_price),
          received_qty: recv,
          already_returned: ret,
          max_qty: max,
          quantity: 0, // owner design 2026-12-04: tick (✓) what goes back; an edit pre-fills the old return below
        };
      });

    if (editQty) {
      // the old return counts as not there: its pieces are back in stock and pre-filled
      const caps = capsForEdit(newLines.map((l) => ({ product_id: l.product_id, doc_qty: l.received_qty, already_returned: l.already_returned, stock: stockById[l.product_id] ?? 0 })), editQty);
      newLines.forEach((l, i) => Object.assign(l, caps[i]));
      // and the price per piece it went back at (owner 2026-11-29: typed, never below the invoice's)
      newLines.forEach((l) => {
        const o = oldAmounts.current[l.product_id];
        if (o && o.qty > 0) l.unit_cost = Math.max(l.min_unit, Math.round((o.amount / o.qty) * 100) / 100);
      });
    }

    setShipment(sh);
    setSupplier((sh as any).contacts ?? null);
    setLines(newLines);
    if (!editQty) toast.success(`تم تحميل ${newLines.length} منتج من الفاتورة`);
  }, []);

  // Edit mode: load the old return, its lines and its refund method
  useEffect(() => {
    if (!editId) return;
    (async () => {
      const { data: r } = await (supabase.from("purchase_returns" as any) as any)
        .select("id, shipment_id, return_number, status, invoice_date, created_at, migration_batch_id, reason, notes, refund_method, refund_reference, refund_account, total_amount, refund_cash_amount, refund_transfer_amount, refund_balance_amount")
        .eq("id", editId).maybeSingle();
      if (!r) { toast.error("المرتجع غير موجود"); return; }
      if (!r.shipment_id || !canEditReturn(r, canInBranch("returns.update", branchId!))) {
        toast.error("لا يمكن تعديل هذا المرتجع (ملغي، أو قبل 2026، أو غير معك صلاحية «تعديل المرتجعات»، أو غير مربوط بفاتورة)");
        nav(`/branch/${branchId}/purchase-returns/${editId}`);
        return;
      }
      const { data: its } = await (supabase.from("purchase_return_items" as any) as any).select("product_id, quantity, total").eq("purchase_return_id", editId);
      const qty = oldQtyByProduct(its ?? []);
      oldAmounts.current = oldAmountByProduct(((its ?? []) as any[]).map((x) => ({ product_id: x.product_id, quantity: x.quantity, amount: x.total })));
      setEditOld({ id: r.id, number: r.return_number, total: Number(r.total_amount ?? 0), day: String(r.invoice_date ?? r.created_at ?? ""), qty, balance: Number(r.refund_balance_amount ?? 0) });
      if (r.reason && COMMON_REASONS.includes(r.reason)) setReasonPick(r.reason);
      else if (r.reason) { setReasonPick("أخرى"); setReasonOther(r.reason); }
      setNotes(r.notes ?? "");
      // the saved refund: its way AND its parts (a «مختلط» opened with empty parts before)
      const rs = refundStateOf(r as any);
      setRefundMode(rs.mode as RefundMode);
      if (rs.method) setTransferMethod(rs.method);
      if (rs.mode === "mixed") { setCashPart(rs.cash); setTransferPart(rs.transfer); setBalancePart(rs.balance); }
      setRefundRef(r.refund_reference ?? "");
      setRefundAccount(r.refund_account ?? "");
      // 0395: the fee of the transfer he sent back opens as it was saved (payment = on us, receipt = on the supplier)
      const { data: fv } = await supabase.from("vouchers").select("type, amount")
        .eq("source_type", "return_fee").eq("source_id", editId).eq("status", "active").maybeSingle();
      if (fv) setRefundFee({ mode: (fv as any).type === "receipt" ? "other_fixed" : "fixed", value: String(Number((fv as any).amount)) });
      await pickShipment(r.shipment_id, qty);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId]);

  // Preload from URL ?shipment=
  useEffect(() => {
    if (presetShipmentId && !shipment) pickShipment(presetShipmentId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetShipmentId]);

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
    shipmentId: shipment?.id ?? null,
    lines,
    reasonPick, reasonOther, notes, invoiceDate,
    refundMode, transferMethod, refundRef, refundAccount,
    cashPart, transferPart, balancePart,
  };
  const formDraft = useFormDraft<typeof draftSnapshot>(
    "purchase-return",
    [user?.id, branchId],
    draftSnapshot,
    !!shipment && lines.length > 0 && !busy && !editId,
  );
  const restoreDraft = async () => {
    const d = formDraft.draft?.data;
    if (!d?.shipmentId) return;
    await pickShipment(d.shipmentId);
    setLines((cur) =>
      cur.map((l) => {
        const saved = (d.lines ?? []).find((x: Line) => x.product_id === l.product_id);
        return saved ? { ...l, quantity: Math.min(saved.quantity, l.max_qty), unit_cost: Math.max(l.min_unit, Number(saved.unit_cost ?? l.unit_cost)) } : l;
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

  const total = lines.reduce((s, l) => s + l.quantity * l.unit_cost, 0);

  useEffect(() => {
    if (refundMode === "cash") { setCashPart(total); setTransferPart(0); setBalancePart(0); }
    else if (refundMode === "transfer") { setCashPart(0); setTransferPart(total); setBalancePart(0); }
    else if (refundMode === "balance") { setCashPart(0); setTransferPart(0); setBalancePart(total); }
    else if (refundMode === "mixed" && total > 0) {
      // (total 0 = the lines are still loading — an edit keeps its saved split)
      const money = Math.min(total, cashPart + transferPart);
      if (cashPart > total) setCashPart(total); else if (transferPart > total) setTransferPart(total);
      setBalancePart(Math.max(0, Math.round((total - money) * 100) / 100));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refundMode, total]);
  const refundState = { mode: refundMode, cash: cashPart, transfer: transferPart, balance: balancePart, method: transferMethod };
  const applyRefund = (method: string | null, amount: number) => {
    const r = refundFor(method, amount, total, transferMethod);
    if (r.method !== transferMethod) setRefundFee({ value: "" });
    setTransferMethod(r.method); setCashPart(r.cash); setTransferPart(r.transfer); setBalancePart(r.balance); setRefundMode(r.mode);
  };

  const mixedSum = cashPart + transferPart + balancePart;
  const mixedValid = refundMode !== "mixed" || Math.abs(mixedSum - total) < 0.01;
  const finalReason = reasonPick === "أخرى" ? reasonOther.trim() : reasonPick;

  const submit = async (asDraft = false) => {
    if (busy) return;
    if (!shipment) return toast.error("اختر فاتورة شراء أولاً");
    if (!supplier) return toast.error("الفاتورة بدون مورد");
    if (!finalReason) return toast.error("اكتب السبب");
    if (!editId && backdateMissing()) return toast.error(BACKDATE_MISSING);   // 0381 «دخلت الدرج الآن؟»
    const activeLines = lines.filter((l) => l.quantity > 0);
    if (activeLines.length === 0) return toast.error("اختر منتج واحد على الأقل لإرجاعه");
    for (const l of activeLines) {
      if (l.quantity > l.max_qty) return toast.error(`الكمية أكبر من المتاح للمنتج ${l.product_name} (متاح: ${l.max_qty})`);
    }
    if (editId && !editReason.trim()) return toast.error("اكتب سبب التعديل");
    for (const l of activeLines) {
      if (!(l.unit_cost >= l.min_unit - 0.005)) return toast.error(`سعر مرتجع «${l.product_name}» لا يمكن أن يكون أقل من سعره في فاتورة الشراء (${formatEGP(l.min_unit)})`);
    }
    const fullDiff = editId && editOld ? fullEditDiff(oldAmounts.current, activeLines.map((l) => ({ product_id: l.product_id, product_name: l.product_name, quantity: l.quantity, unit: l.unit_cost })), formatEGP, Object.fromEntries(lines.map((l) => [l.product_id, l.product_name]))) : [];
    if (editId && editOld && fullDiff.length === 0 && !window.confirm("الكميات والأسعار كما هي — تحفظ التعديل (السبب / الملاحظات / طريقة الرد) أيضاً؟")) return;
    if (!asDraft) {
      if (!mixedValid) return toast.error("مجموع التوزيع يجب أن يساوي إجمالي المرتجع");
      const needsRef = refundMode === "transfer" || (refundMode === "mixed" && transferPart > 0);
      // 0244: رقم العملية optional; the company account is required when the vessel has accounts
      if (needsRef && methodRequiresReference(transferMethod)
          && vesselAccountError({ method: transferMethod, transfer_to_account: refundAccount, transfer_from_account: refundAccount }))
        return toast.error("اختر حسابنا الذي الأموال تم تحويلها عليه" );
      if (!editId && refundMode === "transfer" && transferPart > 0) {
        const feeQ = feeQuestionCheck([{ method: transferMethod, mode: refundFee.mode }]);
        if (feeQ) return toast.error(feeQ);
      }
    }

    // 0274: the split is saved as chosen; on account beyond what we owe him makes him owe us — ask first
    if (!asDraft && balancePart > 0 && supplier?.id) {
      const sb = (await fetchSideBalances([supplier.id], branchId).catch(() => new Map())).get(supplier.id) as any;
      const warn = onAccountWarning(balancePart, Number(sb?.supplier_balance ?? 0) + (editId && editOld ? Number(editOld.balance ?? 0) : 0));
      if (warn && !window.confirm(warn)) return;
    }
    if (!asDraft) {
      const ok = await review({
        title: editId ? "تعديل مرتجع شراء" : "مرتجع شراء",
        rows: [...reviewBase(),
          { label: "فاتورة الشراء", value: `${shipment?.shipment_number ?? ""}${supplier?.name ? ` — ${supplier.name}` : ""}` },
          ...lines.filter((l) => l.quantity > 0).map((l) => ({ label: l.product_name, value: `${l.quantity} × ${formatEGP(l.unit_cost)}` })),
          cashPart > 0 && { label: "المورد يرجّع نقدي", value: formatEGP(cashPart) },
          transferPart > 0 && { label: `المورد يرجّع ${transferMethod}`, value: formatEGP(transferPart) },
          balancePart > 0 && { label: "يُخصم من حسابه", value: formatEGP(balancePart) }],
        amount: total, amountLabel: "قيمة المرتجع",
        effects: [{ label: "المخزن", after: `−${lines.reduce((t, l) => t + (l.quantity || 0), 0)} قطعة` },
          cashPart + transferPart > 0 && { label: "الخزينة", after: `+${formatEGP(cashPart + transferPart)}` }].filter(Boolean) as any,
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const refundMethodFinal = refundMode === "transfer" ? transferMethod : refundMode;
      // Header + lines in one transaction on the server (create_purchase_return, SEC-004): quantities are
      // checked against the purchase invoice, unit cost and total come from it, backdating is admin-only.
      const proofSince = proofClock();
      const header = {
        shipment_id: shipment.id,
        reason: finalReason,
        notes: notes.trim() || null,
        recipient_name: recipientName.trim() || null,
        refund_method: refundMethodFinal,
        refund_reference: refundRef.trim() || null,
        refund_account: refundAccount.trim() || null,
        refund_cash_amount: cashPart,
        refund_transfer_amount: transferPart,
        refund_balance_amount: balancePart,
        invoice_date: invoiceDate,
      };
      // the typed price per piece (create_purchase_return refuses one below the invoice's)
      const itemsPayload = activeLines.map((l) => ({ shipment_item_id: l.shipment_item_id, quantity: l.quantity, unit_cost: l.unit_cost }));
      if (editId) {
        // One transaction on the server: old return cancelled, new one on the old day (0131). The server keeps the
        // old recipient and the same purchase invoice; the date comes from the old return.
        const { shipment_id: _s, invoice_date: _d, recipient_name: _r, ...hdr } = header;
        // 0395: the fee follows the edit (none = no fee; not touched = the old fee carried over)
        const rest = { ...hdr, fee_mode: refundMode === "transfer" && transferPart > 0 ? (refundFee.mode ?? null) : "none",
          fee_value: Number(refundFee.value) || 0 };
        // 0141: the owner's edit runs now; anybody else's goes to the owner as «طلب موافقة» with «قبل ← بعد»
        const label = `مرتجع شراء ${editOld?.number ?? ""}`.trim();
        const sub = await submitDocumentEdit({
          entity: "purchase_return", entityId: editId, label, reason: editReason.trim(),
          payload: { rpc: "edit_purchase_return", args: { _return_id: editId, _edit_reason: editReason.trim(), p_header: rest, p_items: itemsPayload },
            diff: fullDiff },
        });
        if (sub.mode === "requested") {
          formDraft.clear(); markClean();
          toast.success(submitMessage(sub, label));
          nav(-1);
          return;
        }
        const er: any = sub.result;
        if (!er) throw new Error("فشل التعديل");
        if (transferPart > 0) await attachPaymentProofs([{ files: refundProofs, method: transferMethod, amount: transferPart, alt: Number(er.refund_transfer_amount ?? 0), branchId }], proofSince);
        formDraft.clear(); markClean();
        const back = Number(er.refund_cash_amount ?? 0) + Number(er.refund_transfer_amount ?? 0);
        docSuccess({
          title: `تم تعديل المرتجع ${er.old_return_number} ← ${er.return_number}`,
          docNumber: er.return_number,
          amount: Number(er.total_amount ?? total),
          description:
            `قبل: ${formatEGP(Number(er.old_total ?? 0))} • بعد: ${formatEGP(Number(er.total_amount ?? 0))}` +
            (Number(er.refund_balance_amount ?? 0) > 0 ? ` • من ذمة المورد: ${formatEGP(Number(er.refund_balance_amount))}` : "") +
            (back > 0 ? ` • دخل الخزينة: ${formatEGP(back)}` : "") +
            " • القديم تم إلغاؤه بنفس التاريخ",
        });
        setSavedNumber(er.return_number);
        setPrintOpen(true);
        return;
      }
      await countLink.arm("purchase_return");
      const { data: pr, error } = await (supabase.rpc as any)("create_purchase_return", {
        p_header: header,
        p_items: itemsPayload,
      });
      if (error || !pr) throw error ?? new Error("فشل الحفظ");
      await countLink.link("purchase_return", (pr as any).id);
      if (transferPart > 0) await attachPaymentProofs([{ files: refundProofs, method: transferMethod, amount: transferPart, alt: Number((pr as any).refund_transfer_amount ?? 0), branchId }], proofSince);
      const number = (pr as any).return_number as string;
      // the fee WE carry on the transfer he sent back
      if (refundMode === "transfer" && transferPart > 0 && (pr as any).id && ["fixed", "percent", "other_fixed", "other_percent"].includes(refundFee.mode ?? "")) {   // 0394: «على الطرف» = our income
        const { error: fErr } = await supabase.rpc("record_return_fee" as any, {
          p_kind: "purchase_return", p_return_id: (pr as any).id, p_fee_mode: refundFee.mode, p_fee_value: Number(refundFee.value) || 0,
        });
        if (fErr) toast.error(`تم حفظ المرتجع لكن العمولة لم تُسجَّل: ${fErr.message}`);
      }
      // The DB rewrites the settlement split (supplier debt first, surplus back as cash).
      const appliedToDebt = Number((pr as any).refund_balance_amount ?? 0);
      const cashBack = Number((pr as any).refund_cash_amount ?? 0) + Number((pr as any).refund_transfer_amount ?? 0);

      // Inventory deduction (products + product_batches FIFO, branch-scoped) and the
      // treasury inflow for the cash/transfer portion are both handled atomically by
      // DB triggers: `apply_purchase_return_item` and `process_purchase_return_refund`.
      // Supplier balance = supplier side of the unified ledger (no netting). No client-side writes here.

      formDraft.clear(); markClean();
      docSuccess({
        title: "تم تسجيل مرتجع الشراء بنجاح",
        docNumber: number,
        amount: total,
        description:
          `عدد الأصناف: ${activeLines.length}` +
          (appliedToDebt > 0 ? ` • تم خصمه من ذمة المورد: ${formatEGP(appliedToDebt)}` : "") +
          (cashBack > 0 ? ` • دخل الخزينة نقداً: ${formatEGP(cashBack)}` : ""),
      });
      setSavedNumber(number);
      if (newAfterSaveRef.current) { newAfterSaveRef.current = false; resetForNew(); return; }
      setPrintOpen(true);

    } catch (err: any) {
      newAfterSaveRef.current = false;
      docError({ title: editId ? "فشل تعديل مرتجع الشراء" : "فشل حفظ مرتجع الشراء", description: err.message ?? "خطأ غير متوقع" });
    } finally {
      setBusy(false);
    }
  };

  // Keys of the invoice screens (owner design 2026-12-04): F2 the purchase invoice, F3 the quantity, F8 nothing back
  // on the selected line, F9 save, F10 save & new
  const newAfterSaveRef = useRef(false);
  const [selLine, setSelLine] = useState<number | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const resetForNew = () => {
    setShipment(null); setSupplier(null); setLines([]); setNotes(""); setReasonPick(COMMON_REASONS[0]); setReasonOther("");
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
    exportToExcel("مرتجع شراء جديد", [{ name: "الأصناف", rows: rows.map((l, n) => ({
      "#": n + 1, "الصنف": l.product_name, "المشترى": l.received_qty, "كمية المرتجع": l.quantity, "السعر": l.unit_cost, "قيمة المرتجع": l.quantity * l.unit_cost,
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
      <h2>إيصال مرتجع شراء</h2>
      <div class="meta">رقم: ${savedNumber}</div>
      <div class="meta">المورد: ${supplier?.name}</div>
      <div class="meta">التاريخ: ${formatDateTime(new Date().toISOString())}</div>
      <div class="meta">السبب: ${finalReason}</div>
      <table><thead><tr><th>المنتج</th><th>الكمية</th><th>التكلفة</th><th>الإجمالي</th></tr></thead><tbody>
        ${lines.filter((l) => l.quantity > 0).map((l) => `<tr><td>${l.product_name}</td><td>${l.quantity}</td><td>${formatEGP(l.unit_cost)}</td><td>${formatEGP(l.quantity * l.unit_cost)}</td></tr>`).join("")}
      </tbody></table>
      <div class="tot"><span>الإجمالي</span><span>${formatEGP(total)}</span></div>
      ${cashPart > 0 ? `<div class="meta">نقدي: ${formatEGP(cashPart)}</div>` : ""}
      ${transferPart > 0 ? `<div class="meta">تحويل: ${formatEGP(transferPart)} (${transferMethod})${refundRef ? " - " + refundRef : ""}</div>` : ""}
      ${balancePart > 0 ? `<div class="meta">على حساب المورد: ${formatEGP(balancePart)}</div>` : ""}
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
        <PageHeader title={`تعديل مرتجع شراء ${editOld?.number ?? ""}`} subtitle="عند الحفظ: المرتجع القديم يتم إلغاؤه والجديد يُسجَّل بنفس تاريخه" />
      ) : (<>
        <h1 className="sr-only">مرتجع شراء جديد</h1>
        <DocTypeTabs current="purchase_return" branchId={branchId!} onShortcuts={() => setShortcutsOpen(true)} />
      </>)}
      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto" dir="rtl">
          <DialogHeader><DialogTitle>اختصارات شاشات الفواتير</DialogTitle></DialogHeader>
          <div className="text-xs text-muted-foreground">في المرتجع: F2 يختار فاتورة الشراء الأصلية بدل البحث عن صنف.</div>
          <ShortcutsGuide compact />
        </DialogContent>
      </Dialog>

      {editId && editOld && (
        <div dir="rtl" className="mb-3 rounded-xl border-2 border-primary/40 bg-primary/5 p-3 text-sm font-medium space-y-1">
          <div className="font-extrabold text-primary">✏️ تعدّل المرتجع {editOld.number} — قيمته {formatEGP(editOld.total)} — بتاريخ {formatDate(editOld.day)}</div>
          <div>ما سيحدث عند الحفظ: يُلغى المرتجع القديم (ويبقى في القائمة ملغياً) ويُسجَّل مرتجع جديد بنفس التاريخ وبنفس فاتورة الشراء. وفي هذا اليوم تُظهر الخزينة والمخزن والقيد الفرق فقط.</div>
        </div>
      )}

      {formDraft.draft && !shipment && !editId && (
        <DraftRestoreBar savedAt={formDraft.draft.savedAt} summary={`${formDraft.draft.data.lines?.length ?? 0} صنف`}
          onRestore={restoreDraft} onDismiss={formDraft.clear} />
      )}

      <InvoiceLayout
        main={<>
          <DocHeader testId="pr-party"
            party={<>
              <FieldLabel>المورد *</FieldLabel>
              <ReadOnlyBox><span className="truncate">{supplier?.name ?? "يُملأ من الفاتورة"}</span></ReadOnlyBox>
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
            below={shipment && supplier && supplierNet && (
              <div className="text-xs text-muted-foreground" data-testid="return-balance">
                الرصيد الحالي <span className="text-[11px]">({supplierNet.scope})</span>: <b className={netTone(supplierNet.net)}>{netText(supplierNet.net)}</b>
                {supplier?.phone && <span dir="ltr" className="font-mono mr-3">{supplier.phone}</span>}
              </div>
            ) || null}
          />

          <Panel testId="pr-lines">
            {editId ? (
              <div className="rounded-md border border-violet-500/40 bg-violet-500/10 px-3 py-2 text-sm">فاتورة الشراء الأصلية: <b className="font-mono">{shipment?.shipment_number ?? shipment?.arrival_date ?? "…"}</b></div>
            ) : (
              <ReturnDocPicker kind="purchase" branchId={branchId!} open={pickOpen} onOpenChange={setPickOpen} onPick={(id) => pickShipment(id)}>
                <button type="button" data-testid="pick-original"
                  className="w-full rounded-md border border-violet-500/50 bg-violet-500/10 px-3 py-2 text-sm text-violet-700 dark:text-violet-300 text-right flex items-center gap-2 hover:bg-violet-500/15">
                  <FileText className="w-4 h-4 shrink-0" />
                  {shipment
                    ? <span className="truncate">فاتورة الشراء <b className="font-mono">{shipment.shipment_number ?? shipment.arrival_date}</b> — {formatEGP(shipment.total_cost)} <span className="text-xs">(اضغط لتغييرها)</span></span>
                    : <span>اختر فاتورة الشراء الأصلية <span dir="ltr">(F2)</span> ← أصنافها تظهر لتعلّم ما تريد إرجاعه</span>}
                </button>
              </ReturnDocPicker>
            )}
            {!shipment ? (
              <div className="mt-3 p-6 text-center text-muted-foreground text-sm border border-dashed border-border rounded-lg">
                <Package className="w-8 h-8 mx-auto mb-1 opacity-40" /> اختر فاتورة الشراء لعرض أصنافها
              </div>
            ) : lines.length === 0 ? (
              <div className="mt-3 p-6 text-center text-muted-foreground text-sm">لا توجد منتجات قابلة للإرجاع في هذه الفاتورة</div>
            ) : (
              <div className="mt-3 overflow-x-auto rounded-lg border border-border">
                <table className="w-full min-w-[560px] text-sm table-fixed border-collapse" data-no-resize data-testid="pr-lines-table">
                  <colgroup><col className="w-10" /><col /><col className="w-16" /><col className="w-24" /><col className="w-32" /><col className="w-28" /></colgroup>
                  <thead><tr className="bg-muted/60 text-xs text-muted-foreground">
                    <th className="p-2 font-medium">✓</th>
                    <th className="p-2 text-right font-medium">الصنف</th>
                    <th className="p-2 font-medium">المشترى</th>
                    <th className="p-2 font-medium">كمية المرتجع</th>
                    <th className="p-2 font-medium">السعر</th>
                    <th className="p-2 font-medium">قيمة المرتجع</th>
                  </tr></thead>
                  <tbody>
                    {lines.map((l, i) => {
                      const on = l.quantity > 0;
                      return (
                        <tr key={l.shipment_item_id ?? i} onFocusCapture={() => setSelLine(i)} className={`border-t border-border ${on ? "bg-violet-500/5" : ""} ${selLine === i ? "outline outline-1 -outline-offset-1 outline-primary/60" : ""}`}>
                          <td className="p-2 text-center">
                            <input type="checkbox" className="w-4 h-4" checked={on} disabled={l.max_qty === 0} aria-label={`إرجاع ${l.product_name}`}
                              onChange={(e) => { updateLine(i, { quantity: e.target.checked ? Math.max(1, l.max_qty) : 0 }); if (e.target.checked) setTimeout(() => { qtyRefs.current[i]?.focus(); qtyRefs.current[i]?.select?.(); }, 30); }} />
                          </td>
                          <td className="p-2 min-w-0">
                            <div className="font-semibold leading-snug line-clamp-2">{l.product_name}</div>
                            <VariantLine attrs={l as any} className="block" />
                            {l.already_returned > 0 && <div className="text-[11px] text-muted-foreground">مرتجع سابق {l.already_returned} — متاح {l.max_qty}</div>}
                          </td>
                          <td className="p-2 text-center tabular-nums">{l.received_qty}</td>
                          <td className="p-1.5">
                            <Input ref={(el) => { qtyRefs.current[i] = el; }} type="number" min={0} max={l.max_qty} value={l.quantity} disabled={l.max_qty === 0}
                              aria-label={`كمية المرتجع — ${l.product_name}`} className="h-8 text-center tabular-nums"
                              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); focusNextQty(i); } }}
                              onChange={(e) => updateLine(i, { quantity: Math.max(0, Math.min(l.max_qty, Number(e.target.value))) })} />
                          </td>
                          <td className="p-1.5">
                            {/* owner 2026-11-29: the price is typed — the invoice's or higher, never lower */}
                            <Input type="number" min={l.min_unit} step="0.01" value={l.unit_cost} disabled={l.max_qty === 0}
                              aria-label={`سعر الوحدة — ${l.product_name}`} className="h-8 text-center tabular-nums" title={`سعره في فاتورة الشراء ${formatEGP(l.min_unit)}`}
                              onChange={(e) => updateLine(i, { unit_cost: Number(e.target.value) || 0 })}
                              onBlur={() => { if (!(l.unit_cost >= l.min_unit)) updateLine(i, { unit_cost: l.min_unit }); }} />
                          </td>
                          <td className="p-2 text-center font-bold tabular-nums">{formatEGP(l.quantity * l.unit_cost)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel testId="pr-notes">
            <div className="grid gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <div><FieldLabel>ملاحظات</FieldLabel><Textarea rows={1} value={notes} onChange={(e) => setNotes(e.target.value)} className="resize-none min-h-9 text-sm" /></div>
              <div><FieldLabel>المستلم</FieldLabel><LockedRecipientInput value={recipientName} className="" /></div>
            </div>
            {editId && editOld && (
              <div className="space-y-1.5 border-t border-border mt-3 pt-2">
                <div className="text-xs font-bold text-muted-foreground">قبل ← بعد</div>
                {(() => {
                  const d = fullEditDiff(oldAmounts.current, lines.filter((l) => l.quantity > 0).map((l) => ({ product_id: l.product_id, product_name: l.product_name, quantity: l.quantity, unit: l.unit_cost })), formatEGP, Object.fromEntries(lines.map((l) => [l.product_id, l.product_name])));
                  return d.length === 0
                    ? <div className="text-xs text-muted-foreground">الكميات والأسعار كما هي</div>
                    : d.map((t) => <div key={t} className="text-xs" data-testid="return-edit-diff">{t}</div>);
                })()}
                <FieldLabel>سبب التعديل *</FieldLabel>
                <Textarea rows={2} value={editReason} onChange={(e) => setEditReason(e.target.value)} placeholder="مثال: رجّعنا غسالة واحدة بس للمورد" />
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
          <TotalBand tone="violet" label="إجمالي المرتجع" value={total} testId="pr-total" />

          {!editId && <BackdateDrawerQuestion branchId={branchId} date={invoiceDate} direction="in"
            cashAmount={rRows.filter((x: any) => x.method === "cash").reduce((t: number, x: any) => t + (Number(x.amount) || 0), 0)} />}
          <PaymentVessels title="المورد هيرجّع (يدخل إلينا)" hint={<OptionHint {...HINTS.purchaseReturnMoney} testId="hint-purchase-return-money" />} options={refundOptions} rows={rRows} total={total} maxRows={1}
            creditActive={refundMode === "balance"} creditLabel="على حساب المورد" canCredit={!!supplier}
            creditHint="المرتجع كله يقلّل اللي علينا للمورد"
            onPick={(m) => applyRefund(m, rRows[0]?.amount && refundMode === "mixed" ? rRows[0].amount : total)}
            onCredit={() => applyRefund(null, 0)}
            onAmount={(_i, v) => applyRefund(rRows[0]?.method ?? "cash", v)}
            onRemove={() => applyRefund(null, 0)}
            onAddRow={() => {}}
            details={(i) => {
              const m = rRows[i]?.method;
              if (!m || m === "cash") return null;
              return (
                <div className="mt-1.5 grid grid-cols-2 gap-1.5 rounded-md bg-muted/40 p-2">
                  <div className="col-span-2"><FieldLabel>{hasAccounts ? "حسابنا اللي وصلت عليه *" : methodAccountLabel(transferMethod)}</FieldLabel>
                    <VesselAccountSelect method={transferMethod} className="h-8" value={refundAccount} onChange={setRefundAccount} /></div>
                  <div className="col-span-2"><FieldLabel>رقم العملية</FieldLabel>
                    <Input value={refundRef} onChange={(e) => setRefundRef(e.target.value)} className="h-8" placeholder="اختياري" /></div>
                  <div className="col-span-2"><PaymentProofInput compact files={refundProofs} onChange={setRefundProofs} /></div>
                  {refundMode === "transfer" && (
                    <div className="col-span-2">
                      <FeeField compact method={transferMethod} amount={transferPart} mode={refundFee.mode} value={refundFee.value}
                        direction="in" otherSide="المورد" party="المورد"
                        vesselLabel={refundOptions.find((o) => o.value === transferMethod)?.label ?? transferMethod}
                        otherFee amountIsParty onChange={(m, v) => setRefundFee({ mode: m, value: v })} />
                    </div>
                  )}
                </div>
              );
            }} />

          {editId ? (
            <Button onClick={() => submit(false)} disabled={busy || total === 0 || !shipment || !editOld} className="w-full h-11 font-bold" data-testid="save-invoice">
              {busy && <Loader2 className="w-4 h-4 animate-spin" />} حفظ التعديل
            </Button>
          ) : (
            <SaveButtons tone="violet" busy={busy} disabled={total === 0 || !shipment} saveLabel="حفظ المرتجع"
              onSave={() => submit(false)} onSaveNew={() => { newAfterSaveRef.current = true; submit(false); }}
              onExcel={exportLines} onNew={() => { if (!lines.some((l) => l.quantity > 0) || window.confirm("هتفضّي المرتجع الحالي؟")) resetForNew(); }} />
          )}
        </>} />

      {!editId && <MobileTotalBar label="إجمالي المرتجع" total={total} onSave={() => submit(false)} busy={busy} disabled={total === 0 || !shipment} />}

      {/* Shipment picker */}

      {/* Print dialog */}
      <Dialog open={printOpen} onOpenChange={(o) => { setPrintOpen(o); if (!o) nav(`/branch/${branchId}/invoices?tab=purchase_return`); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>طباعة إيصال المرتجع</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">تم حفظ مرتجع الشراء رقم {savedNumber}.</p>
          <DialogFooter className="gap-2 flex-row">
            <Button variant="outline" onClick={() => { setPrintOpen(false); nav(`/branch/${branchId}/invoices?tab=purchase_return`); }}>تخطي</Button>
            <Button variant="outline" onClick={() => printReceipt("thermal")} className="gap-2"><Printer className="w-4 h-4" />حرارية</Button>
            <Button onClick={() => printReceipt("a4")} className="gap-2"><Printer className="w-4 h-4" />A4</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </BranchLayout>
  );
}
