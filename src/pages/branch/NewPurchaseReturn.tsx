import { useAccountNet } from "@/components/contact/CurrentBalance";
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

  const [reasonPick, setReasonPick] = useState(COMMON_REASONS[0]);
  const [reasonOther, setReasonOther] = useState("");
  const [notes, setNotes] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const __me = useCurrentUserName();
  useEffect(() => { if (__me && recipientName !== __me) setRecipientName(__me); }, [__me, recipientName]);
  const [invoiceDate, setInvoiceDate] = useState(cairoTodayDay());
  const [busy, setBusy] = useState(false);
  useUnsavedChanges(lines.some((l) => (l.quantity ?? 0) > 0), "لديك مردود شراء غير محفوظ. هل تريد المغادرة وفقدان البيانات؟");
  const [openSections, setOpenSections] = useState({ supplier: true, products: true, payment: true, summary: true });
  const toggleSection = (k: keyof typeof openSections) => setOpenSections((s) => focusSection(s, k));


  // Refund
  const [methodOptions, setMethodOptions] = useState<PaymentMethodOption[]>([]);
  const [refundMode, setRefundMode] = useState<RefundMode>("cash");
  const [transferMethod, setTransferMethod] = useState<string>("vodafone");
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
      .select("id, arrival_date, total_cost, notes, contact_id, contacts:contact_id(id, name, phone), shipment_items(id, product_id, product_name, brand, model, color, product_type, capacity, size, quantity, cost_price)")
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
          quantity: max,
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
      if (!r) { toast.error("المردود غير موجود"); return; }
      if (!r.shipment_id || !canEditReturn(r, canInBranch("returns.update", branchId!))) {
        toast.error("لا يمكن تعديل هذا المردود (ملغي، أو قبل 2026، أو غير معك صلاحية «تعديل المردودات»، أو غير مربوط بفاتورة)");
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
  }, [refundMode, total]);

  const mixedSum = cashPart + transferPart + balancePart;
  const mixedValid = refundMode !== "mixed" || Math.abs(mixedSum - total) < 0.01;
  const finalReason = reasonPick === "أخرى" ? reasonOther.trim() : reasonPick;

  const submit = async (asDraft = false) => {
    if (busy) return;
    if (!shipment) return toast.error("اختر فاتورة شراء أولاً");
    if (!supplier) return toast.error("الفاتورة بدون مورد");
    if (!finalReason) return toast.error("اكتب السبب");
    const activeLines = lines.filter((l) => l.quantity > 0);
    if (activeLines.length === 0) return toast.error("اختر منتج واحد على الأقل لإرجاعه");
    for (const l of activeLines) {
      if (l.quantity > l.max_qty) return toast.error(`الكمية أكبر من المتاح للمنتج ${l.product_name} (متاح: ${l.max_qty})`);
    }
    if (editId && !editReason.trim()) return toast.error("اكتب سبب التعديل");
    for (const l of activeLines) {
      if (!(l.unit_cost >= l.min_unit - 0.005)) return toast.error(`سعر مردود «${l.product_name}» لا يمكن أن يكون أقل من سعره في فاتورة الشراء (${formatEGP(l.min_unit)})`);
    }
    const fullDiff = editId && editOld ? fullEditDiff(oldAmounts.current, activeLines.map((l) => ({ product_id: l.product_id, product_name: l.product_name, quantity: l.quantity, unit: l.unit_cost })), formatEGP, Object.fromEntries(lines.map((l) => [l.product_id, l.product_name]))) : [];
    if (editId && editOld && fullDiff.length === 0 && !window.confirm("الكميات والأسعار كما هي — تحفظ التعديل (السبب / الملاحظات / طريقة الرد) أيضاً؟")) return;
    if (!asDraft) {
      if (!mixedValid) return toast.error("مجموع التوزيع يجب أن يساوي إجمالي المردود");
      const needsRef = refundMode === "transfer" || (refundMode === "mixed" && transferPart > 0);
      // 0244: رقم العملية optional; the company account is required when the vessel has accounts
      if (needsRef && methodRequiresReference(transferMethod)
          && vesselAccountError({ method: transferMethod, transfer_to_account: refundAccount, transfer_from_account: refundAccount }))
        return toast.error("اختر حسابنا الذي الأموال تم تحويلها عليه" );
    }

    // 0274: the split is saved as chosen; on account beyond what we owe him makes him owe us — ask first
    if (!asDraft && balancePart > 0 && supplier?.id) {
      const sb = (await fetchSideBalances([supplier.id], branchId).catch(() => new Map())).get(supplier.id) as any;
      const warn = onAccountWarning(balancePart, Number(sb?.supplier_balance ?? 0) + (editId && editOld ? Number(editOld.balance ?? 0) : 0));
      if (warn && !window.confirm(warn)) return;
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
        const { shipment_id: _s, invoice_date: _d, recipient_name: _r, ...rest } = header;
        // 0141: the owner's edit runs now; anybody else's goes to the owner as «طلب موافقة» with «قبل ← بعد»
        const label = `مردود شراء ${editOld?.number ?? ""}`.trim();
        const sub = await submitDocumentEdit({
          entity: "purchase_return", entityId: editId, label, reason: editReason.trim(),
          payload: { rpc: "edit_purchase_return", args: { _return_id: editId, _edit_reason: editReason.trim(), p_header: rest, p_items: itemsPayload },
            diff: fullDiff },
        });
        if (sub.mode === "requested") {
          formDraft.clear();
          toast.success(submitMessage(sub, label));
          nav(-1);
          return;
        }
        const er: any = sub.result;
        if (!er) throw new Error("فشل التعديل");
        if (transferPart > 0) await attachPaymentProofs([{ files: refundProofs, method: transferMethod, amount: transferPart, alt: Number(er.refund_transfer_amount ?? 0), branchId }], proofSince);
        formDraft.clear();
        const back = Number(er.refund_cash_amount ?? 0) + Number(er.refund_transfer_amount ?? 0);
        docSuccess({
          title: `تم تعديل المردود ${er.old_return_number} ← ${er.return_number}`,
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
      const { data: pr, error } = await (supabase.rpc as any)("create_purchase_return", {
        p_header: header,
        p_items: itemsPayload,
      });
      if (error || !pr) throw error ?? new Error("فشل الحفظ");
      if (transferPart > 0) await attachPaymentProofs([{ files: refundProofs, method: transferMethod, amount: transferPart, alt: Number((pr as any).refund_transfer_amount ?? 0), branchId }], proofSince);
      const number = (pr as any).return_number as string;
      // The DB rewrites the settlement split (supplier debt first, surplus back as cash).
      const appliedToDebt = Number((pr as any).refund_balance_amount ?? 0);
      const cashBack = Number((pr as any).refund_cash_amount ?? 0) + Number((pr as any).refund_transfer_amount ?? 0);

      // Inventory deduction (products + product_batches FIFO, branch-scoped) and the
      // treasury inflow for the cash/transfer portion are both handled atomically by
      // DB triggers: `apply_purchase_return_item` and `process_purchase_return_refund`.
      // Supplier balance = supplier side of the unified ledger (no netting). No client-side writes here.

      formDraft.clear();
      docSuccess({
        title: "تم تسجيل مردود الشراء بنجاح",
        docNumber: number,
        amount: total,
        description:
          `عدد الأصناف: ${activeLines.length}` +
          (appliedToDebt > 0 ? ` • تم خصمه من ذمة المورد: ${formatEGP(appliedToDebt)}` : "") +
          (cashBack > 0 ? ` • دخل الخزينة نقداً: ${formatEGP(cashBack)}` : ""),
      });
      setSavedNumber(number);
      setPrintOpen(true);

    } catch (err: any) {
      docError({ title: editId ? "فشل تعديل مردود الشراء" : "فشل حفظ مردود الشراء", description: err.message ?? "خطأ غير متوقع" });
    } finally {
      setBusy(false);
    }
  };

  // Shortcuts
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        submit(false);
      } else if (e.key === "Escape" && !busy && !pickOpen) {
        nav(`/branch/${branchId}/invoices?tab=purchase_return`);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, lines, shipment, refundMode, cashPart, transferPart, balancePart, refundRef, finalReason, pickOpen]);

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
      <h2>إيصال مردود شراء</h2>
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

  return (
    <BranchLayout>
      <PageHeader
        title={editId ? `تعديل مردود شراء ${editOld?.number ?? ""}` : "مردود شراء جديد"}
        subtitle={editId ? "عند الحفظ: المردود القديم يتم إلغاؤه والجديد يُسجَّل بنفس تاريخه" : "إرجاع بضاعة إلى المورد"}
      />

      {editId && editOld && (
        <div dir="rtl" className="mb-4 rounded-xl border-2 border-primary/40 bg-primary/5 p-4 text-sm font-medium space-y-1">
          <div className="font-extrabold text-primary">✏️ تعدّل المردود {editOld.number} — قيمته {formatEGP(editOld.total)} — بتاريخ {formatDate(editOld.day)}</div>
          <div>ما سيحدث عند الحفظ: يُلغى المردود القديم (ويبقى في القائمة ملغياً) ويُسجَّل مردود جديد بنفس التاريخ وبنفس فاتورة الشراء. وفي هذا اليوم تُظهر الخزينة والمخزن والقيد الفرق فقط.</div>
        </div>
      )}

      {formDraft.draft && !shipment && !editId && (
        <DraftRestoreBar
          savedAt={formDraft.draft.savedAt}
          summary={`${formDraft.draft.data.lines?.length ?? 0} صنف`}
          onRestore={restoreDraft}
          onDismiss={formDraft.clear}
        />
      )}

      <div className="space-y-4">
        {/* 1) Supplier + shipment link */}
        <CollapsibleSection
          title="بيانات المورد والفاتورة"
          icon={<UserIcon className="w-5 h-5" />}
          open={openSections.supplier}
          accent="blue"
          onToggle={() => toggleSection("supplier")}
        >
          <div className="p-5 space-y-4">
            <div className="grid md:grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label className="text-sm font-bold text-foreground flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-primary" /> المورد *
                </Label>
                <div className="h-10 px-3 rounded-md border border-border bg-muted/40 flex items-center text-sm font-semibold">
                  {supplier?.name ?? "اختر الفاتورة لعرض المورد"}
                </div>
              </div>
              <div className="space-y-2">
                {editId ? (
                  <>
                    <Label className="text-sm font-bold text-foreground">تاريخ المردود</Label>
                    <div className="h-10 px-3 rounded-md border border-border bg-muted/40 flex items-center text-sm font-semibold">
                      {editOld ? formatDate(editOld.day) : "…"} <span className="text-[11px] text-muted-foreground mr-2">(نفس تاريخ المردود القديم)</span>
                    </div>
                  </>
                ) : (
                  <InvoiceDateInput value={invoiceDate} onChange={setInvoiceDate} label="تاريخ المردود" />
                )}
              </div>
              <div className="space-y-2">
                <Label className="text-sm font-bold text-foreground flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-primary" /> فاتورة الشراء
                </Label>
                {editId ? (
                  <div className="h-10 px-3 rounded-md border border-border bg-muted/40 flex items-center text-sm font-semibold">
                    {shipment?.arrival_date ?? "…"}
                  </div>
                ) : (
                <ReturnDocPicker kind="purchase" branchId={branchId!} open={pickOpen} onOpenChange={setPickOpen} onPick={(id) => pickShipment(id)}>
                  <Button variant="outline" className="gap-2 w-full h-10 border-primary/40 text-primary hover:bg-primary/10">
                    <FileText className="w-4 h-4" /> {shipment ? "تغيير الفاتورة" : "اختر فاتورة الشراء"}
                  </Button>
                </ReturnDocPicker>
                )}
              </div>
            </div>
            {shipment && (
              <div className="p-3 rounded-lg border border-primary/30 bg-primary/5 text-sm flex flex-wrap items-center gap-x-4 gap-y-1">
                {supplier?.phone && <span dir="ltr" className="font-mono">{supplier.phone}</span>}
                {supplier && supplierNet && (
                  <span data-testid="return-balance">الرصيد الحالي <span className="text-[11px] text-muted-foreground">({supplierNet.scope})</span>: <b className={netTone(supplierNet.net)}>{netText(supplierNet.net)}</b></span>
                )}
                <span>فاتورة: <b className="font-mono text-primary">{shipment.arrival_date}</b></span>
                <span>الإجمالي: <b className="text-primary">{formatEGP(shipment.total_cost)}</b></span>
              </div>
            )}
            {shipment && (
              <div className="text-xs text-success flex items-center gap-1">
                <Link2 className="w-3 h-3" />مرتبط بفاتورة شراء — امتلأت المنتجات والأسعار تلقائياً
              </div>
            )}
          </div>
        </CollapsibleSection>

        {/* 2) Products */}
        <CollapsibleSection
          title="المنتجات المُرتجعة"
          icon={<Package className="w-5 h-5" />}
          open={openSections.products}
          accent="amber"
          onToggle={() => toggleSection("products")}
        >
          <div className="p-5">
            {!shipment ? (
              <div className="text-center text-sm text-muted-foreground py-8">اختر فاتورة لعرض المنتجات</div>
            ) : lines.length === 0 ? (
              <div className="text-center text-sm text-muted-foreground py-8">لا توجد منتجات قابلة للإرجاع في هذه الفاتورة</div>
            ) : (
              <div className="space-y-2">
                {(() => {
                  // بنعرض كل الأصناف دايماً عشان اليوزر يقدر يدخل كميات لأكتر من صنف
                  const visible = lines.map((l, i) => ({ l, i }));
                  return (
                    <>
                      {visible.map(({ l, i }) => (
                  <div key={l.shipment_item_id ?? i} className="grid grid-cols-12 gap-2 items-center p-2 border rounded">
                    <div className="col-span-5 text-sm">
                      <div className="font-medium">{l.product_name}</div>
                      <VariantLine attrs={l as any} className="block" />
                      <div className="text-[11px] text-muted-foreground">
                        مستلم: {l.received_qty}
                        {l.already_returned > 0 && <> • مردود سابق: {l.already_returned}</>}
                        {" • "}<b>متاح للإرجاع: {l.max_qty}</b>
                      </div>
                    </div>
                    <div className="col-span-2">
                      <Input
                        ref={(el) => { qtyRefs.current[i] = el; }}
                        type="number"
                        min={0}
                        max={l.max_qty}
                        value={l.quantity}
                        disabled={l.max_qty === 0}
                        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); focusNextQty(i); } }}
                        onChange={(e) => {
                          const v = Math.max(0, Math.min(l.max_qty, Number(e.target.value)));
                          updateLine(i, { quantity: v });
                        }}
                      />
                    </div>
                    <div className="col-span-3 text-sm text-muted-foreground text-center">
                      {/* owner 2026-11-29: the price is typed — the invoice's or higher, never lower */}
                      <Input type="number" min={l.min_unit} step="0.01" value={l.unit_cost} disabled={l.max_qty === 0}
                        aria-label={`سعر الوحدة — ${l.product_name}`} className="h-8 text-center tabular-nums"
                        onChange={(e) => updateLine(i, { unit_cost: Number(e.target.value) || 0 })}
                        onBlur={() => { if (!(l.unit_cost >= l.min_unit)) updateLine(i, { unit_cost: l.min_unit }); }} />
                      <div className="text-[10px] mt-0.5">سعره في الفاتورة {formatEGP(l.min_unit)} (أو أكثر)</div>
                    </div>
                    <div className="col-span-2 text-sm text-center font-bold text-primary">
                      {formatEGP(l.quantity * l.unit_cost)}
                    </div>
                  </div>
                      ))}
                      {/* شريط «صنف آخر» — بالنقر الصريح ينقلك إلى أول صنف ما زال فارغاً */}
                      {lines.some((x) => x.max_qty > 0 && (x.quantity ?? 0) === 0) && (
                        <AddAnotherBar
                          label="صنف آخر"
                          hint="— اضغط هنا للانتقال للصنف الذي بعده"
                          onActivate={() => {
                            const idx = lines.findIndex((x) => x.max_qty > 0 && (x.quantity ?? 0) === 0);
                            if (idx >= 0) { qtyRefs.current[idx]?.focus(); qtyRefs.current[idx]?.select?.(); }
                          }}
                        />
                      )}
                    </>
                  );
                })()}

              </div>

            )}
          </div>
        </CollapsibleSection>

        {/* 3) Refund + reason + notes */}
        <CollapsibleSection
          title="طريقة الاسترداد والسبب"
          icon={<CreditCard className="w-5 h-5" />}
          open={openSections.payment}
          accent="violet"
          onToggle={() => toggleSection("payment")}
        >
          <div className="p-5 space-y-4">
            <div className="grid md:grid-cols-2 gap-4">
              <div>
                <Label>السبب *</Label>
                <Select value={reasonPick} onValueChange={setReasonPick}>
                  <SelectTrigger className="mt-1.5"><SelectValue /></SelectTrigger>
                  <SelectContent>{COMMON_REASONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
                </Select>
                {reasonPick === "أخرى" && (
                  <Input value={reasonOther} onChange={(e) => setReasonOther(e.target.value)} placeholder="اكتب السبب" className="mt-2" />
                )}
              </div>
              <div>
                <Label>المستلم</Label>
                <LockedRecipientInput value={recipientName} className="mt-1.5" />
              </div>
              <div>
                <Label>ملاحظات</Label>
                <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-1.5" />
              </div>
            </div>

            <div className="space-y-3">
              <Label>طريقة الاسترداد *</Label>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                {([
                  { v: "cash" as RefundMode, lbl: "💵 استلام نقدي" },
                  { v: "transfer" as RefundMode, lbl: "📱 تحويل" },
                  { v: "balance" as RefundMode, lbl: "📒 على حساب المورد" },
                  { v: "mixed" as RefundMode, lbl: "⚖️ مختلط" },
                ]).map((o) => (
                  <button
                    key={o.v}
                    type="button"
                    onClick={() => setRefundMode(o.v)}
                    className={`text-sm px-3 py-2 rounded-md border ${refundMode === o.v ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:bg-muted"}`}
                  >
                    {o.lbl}
                  </button>
                ))}
              </div>

              {(refundMode === "transfer" || (refundMode === "mixed" && transferPart > 0)) && (
                <div className="grid md:grid-cols-3 gap-3 p-3 rounded-lg bg-muted/30 border">
                  <div>
                    <Label className="text-xs">طريقة التحويل</Label>
                    <Select value={transferMethod} onValueChange={setTransferMethod}>
                      <SelectTrigger className="mt-1.5"><SelectValue /></SelectTrigger>
                      <SelectContent>{methodOptions.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-xs">رقم العملية (اختياري)</Label>
                    <Input value={refundRef} onChange={(e) => setRefundRef(e.target.value)} className="mt-1.5" placeholder="رقم التحويل" />
                  </div>
                  <div className="col-span-full">
                    <PaymentProofInput compact files={refundProofs} onChange={setRefundProofs} />
                  </div>
                  <div>
                    <Label className="text-xs">{hasAccounts ? "حسابنا الذي الأموال تم تحويلها عليه *" : methodAccountLabel(transferMethod)}</Label>
                    <VesselAccountSelect method={transferMethod} className="mt-1.5" value={refundAccount} onChange={setRefundAccount} />
                  </div>
                </div>
              )}

              {refundMode === "mixed" && (
                <div className="grid md:grid-cols-3 gap-3 p-3 rounded-lg bg-muted/30 border">
                  <div>
                    <Label className="text-xs">المبلغ النقدي</Label>
                    <Input type="number" step="0.01" value={cashPart} onChange={(e) => setCashPart(Number(e.target.value))} className="mt-1.5" />
                  </div>
                  <div>
                    <Label className="text-xs">المبلغ المُحوَّل</Label>
                    <Input type="number" step="0.01" value={transferPart} onChange={(e) => setTransferPart(Number(e.target.value))} className="mt-1.5" />
                  </div>
                  <div>
                    <Label className="text-xs">على حساب المورد</Label>
                    <Input type="number" step="0.01" value={balancePart} onChange={(e) => setBalancePart(Number(e.target.value))} className="mt-1.5" />
                  </div>
                  <div className={`md:col-span-3 text-xs ${mixedValid ? "text-success" : "text-destructive"} flex items-center gap-1`}>
                    {!mixedValid && <AlertTriangle className="w-3 h-3" />}
                    المجموع: {formatEGP(mixedSum)} / المطلوب: {formatEGP(total)}
                  </div>
                </div>
              )}
            </div>
          </div>
        </CollapsibleSection>

        {/* 4) Summary + save */}
        <CollapsibleSection
          title="الملخص والحفظ"
          icon={<FileText className="w-5 h-5" />}
          open={openSections.summary}
          accent="indigo"
          onToggle={() => toggleSection("summary")}
        >
          <div className="p-5 space-y-3">
            <div className="font-bold text-lg">ملخص المردود</div>
            <div className="flex justify-between text-sm"><span>عدد الأصناف</span><Badge variant="secondary">{lines.filter((l) => l.quantity > 0).length}</Badge></div>
            <div className="flex justify-between text-sm"><span>إجمالي الكمية</span><Badge variant="secondary">{lines.reduce((s, l) => s + l.quantity, 0)}</Badge></div>
            <div className="border-t pt-3 flex justify-between text-xl">
              <span>الإجمالي</span>
              <b className="text-primary">{formatEGP(total)}</b>
            </div>
            {refundMode === "balance" && supplier && total > 0 && (
              <div className="text-xs bg-warning/10 border border-warning/30 rounded p-2 flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 text-warning" />
                <span>رصيد المورد سيتم تعديله من {formatEGP(supplier.balance ?? 0)} إلى {formatEGP(Number(supplier.balance ?? 0) - total)}</span>
              </div>
            )}
            {editId && editOld && (
              <div className="space-y-2 border-t pt-3">
                <div className="text-xs font-bold text-muted-foreground">قبل ← بعد</div>
                {(() => {
                  const d = fullEditDiff(oldAmounts.current, lines.filter((l) => l.quantity > 0).map((l) => ({ product_id: l.product_id, product_name: l.product_name, quantity: l.quantity, unit: l.unit_cost })), formatEGP, Object.fromEntries(lines.map((l) => [l.product_id, l.product_name])));
                  return d.length === 0
                    ? <div className="text-xs text-muted-foreground">الكميات والأسعار كما هي</div>
                    : d.map((t) => <div key={t} className="text-xs" data-testid="return-edit-diff">{t}</div>);
                })()}
                <Label className="text-xs">سبب التعديل *</Label>
                <Textarea rows={2} value={editReason} onChange={(e) => setEditReason(e.target.value)} placeholder="مثال: المورد استلم 3 فقط غير 5" />
              </div>
            )}
            <div className="grid grid-cols-1 gap-2">
              <Button onClick={() => submit(false)} disabled={busy || total === 0 || !shipment || (!!editId && !editOld)} className="w-full gap-2" size="lg">
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                {editId ? "حفظ التعديل" : "حفظ مردود الشراء"}
              </Button>
            </div>

            <p className="text-[11px] text-muted-foreground text-center">Ctrl+S للحفظ — Esc للإلغاء</p>
          </div>
        </CollapsibleSection>
      </div>


      {/* Shipment picker */}

      {/* Print dialog */}
      <Dialog open={printOpen} onOpenChange={(o) => { setPrintOpen(o); if (!o) nav(`/branch/${branchId}/invoices?tab=purchase_return`); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>طباعة إيصال المردود</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">تم حفظ مردود الشراء رقم {savedNumber}.</p>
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
