import { fetchSpendable, spendNumbers, spendTotal } from "@/lib/spendable";
import { useReview, useReviewBase } from "@/components/review/ReviewBeforeSave";
import { OptionHint } from "@/components/ui/OptionHint";
import { useCountDocLink } from "@/lib/countDocLink";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { HINTS } from "@/lib/optionHintTexts";
import { validateTransferPayment } from "@/lib/paymentMethods";
import { feeQuestionCheck } from "@/lib/feeQuestion";
import { LockedRecipientInput, useCurrentUserName } from "@/components/LockedRecipient";
import { cn } from "@/lib/utils";
import { useEffect, useRef, useState } from "react";
import { focusSection } from "@/lib/sectionFocus";
import { useNavigate, useParams } from "react-router-dom";
import { BranchLayout } from "@/components/layout/Layouts";
import { useFormDraft } from "@/hooks/useFormDraft";
import { DraftRestoreBar } from "@/components/DraftRestoreBar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/fetchAll";
import { useAuth } from "@/contexts/AuthContext";
import { PackStepper } from "@/components/PackUnits";
import { useDirtySnapshot, useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { logAudit } from "@/lib/roles";
import { formatDateTime, formatEGP } from "@/lib/format";
import { toast } from "sonner";
import { docSuccess, docError, docWarning } from "@/lib/docToast";
import { Loader2, Plus, Trash2, Upload, ImageIcon, UserPlus, ChevronDown, ChevronUp, User as UserIcon, Wallet, Package, CreditCard, FileText } from "lucide-react";
import { CollapsibleSection } from "@/components/CollapsibleSection";
import { uploadProductImage } from "@/lib/uploadImage";
import { PaymentPlanSelector, defaultPlan, PaymentPlanState } from "@/components/PaymentPlanSelector";
import { createPaymentPlanWithInitial, planPayments } from "@/lib/paymentPlans";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { PartyCombobox } from "@/components/PartyCombobox";
import { getContactsByIds, searchContacts } from "@/lib/contactLookup";
import { ShipmentLineProductCell } from "@/components/ShipmentLineProductCell";

import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { useDocEditQuestions } from "@/components/docEdit/DocEditQuestions";
import { docEditMode } from "@/lib/docEditAccess";
import { activeReturnsOf, chainSteps, fieldDiff, lineDiff, returnEditEffect, submitDocumentEdit, submitMessage, type DiffLine } from "@/lib/documentEdit";
import { momentIso } from "@/lib/editLines";
import { fetchDocumentStatus } from "@/lib/ledger";
import { InvoiceDateInput } from "@/components/InvoiceDateInput";
import { BackdateDrawerQuestion } from "@/components/shifts/BackdateDrawerQuestion";
import { BACKDATE_MISSING, backdateMissing } from "@/lib/backdateDrawer";
import { ProductImage } from "@/components/ProductImage";
import { ImageField } from "@/components/ImageField";
import { AttributePicker } from "@/components/AttributePicker";
import { VariantAttributesFields } from "@/components/VariantAttributesFields";
import { ColorPicker } from "@/components/ColorPicker";
import { ShipmentPaymentsPanel } from "@/components/ShipmentPaymentsPanel";
import { AddAnotherBar } from "@/components/AddAnotherBar";
import { cairoTodayDay } from "@/lib/cairoDate";
import { saveContact } from "@/lib/contactWrites";
import { attachPaymentProofs, proofClock } from "@/lib/paymentProofs";
import { AmountModeSwitch, DocHeader, DocTypeTabs, EditDocBanner, EditModeChip, EditSaveSection, FieldLabel, InvoiceLayout, LineNumberInput, MobileTotalBar, Panel, PaymentVessels, SaveButtons, SumRow, SumSection, TotalBand, afterTyping } from "@/components/invoice/InvoiceScreen";
import { splitParty, withFee, type PaymentSplit as PlanSplit } from "@/components/PaymentPlanSelector";
import { VesselAccountSelect } from "@/components/payments/VesselAccountSelect";
import { PaymentProofInput } from "@/components/payments/PaymentProofInput";
import { FeeField } from "@/components/payments/FeeField";
import { loadAllPaymentMethods, choosable, type PaymentMethodOption } from "@/lib/paymentMethods";
import { filterProductsBySearch } from "@/lib/search";
import { isTyping, moveIndex, saleShortcut } from "@/lib/saleShortcuts";
import { ShortcutsGuide } from "@/components/ShortcutsGuide";
import { exportToExcel } from "@/lib/export";
import { Search, Pencil } from "lucide-react";
import { confirmLeave } from "@/lib/leaveGuard";
import { Field, FieldHint, FieldTitle } from "@/components/forms/Field";

interface Line {
  id?: string | null;
  product_id: string | null;
  product_name: string;
  sku: string;
  quantity: number;
  cost_price: number;
  discount_percent: number;
  discount_amount: number;
  image: string;
  brand?: string;
  model?: string;
  color?: string;
  product_type?: string;
  capacity?: string;
  size?: string;
  uploadingImg?: boolean;
}

// صافي السطر بعد الخصم (نسبة + مبلغ ثابت معاً)
const lineNet = (l: Line) => {
  const gross = (Number(l.quantity) || 0) * (Number(l.cost_price) || 0);
  const afterPct = gross - (gross * (Number(l.discount_percent) || 0)) / 100;
  return Math.max(0, afterPct - (Number(l.discount_amount) || 0));
};
/** a line's discount in money (% and amount together) — for «قبل ← بعد» of an edit */
const lineDiscountMoney = (l: Line) => Math.max(0, (Number(l.quantity) || 0) * (Number(l.cost_price) || 0) - lineNet(l));
/** «5%» / «150 ج.م» / «0» — the invoice discount or VAT as the owner reads it in «قبل ← بعد» */
const amountText = (type: "amount" | "percent", v: number) =>
  !(Number(v) > 0) ? "0" : type === "percent" ? `${Number(v)}%` : `${Number(v).toLocaleString("en-US")} ج.م`;

// توليد كود فريد للمنتج الجديد
const genSku = () =>
  `SKU-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;

export default function NewShipment() {
  const { id: branchId, shipmentId } = useParams<{ id: string; shipmentId?: string }>();
  const isEdit = !!shipmentId;
  const { user, profile, isAdmin, isOwner, hasRole, tenantId, canInBranch } = useAuth();
  const review = useReview(branchId);
  const reviewBase = useReviewBase(branchId);
  const isManager = hasRole("branch_manager");
  // payments of a purchase being edited: also whoever the owner gave «يعدل مباشرة» on purchases (not only by job title)
  const canEditPayments = isAdmin || isOwner || isManager || docEditMode(canInBranch, "shipment", branchId) === "direct";
  // 0323: «يعدل مباشرة» = runs at once (answers the questions himself, like the owner); else a request
  const editDirect = isOwner || docEditMode(canInBranch, "shipment", branchId) === "direct";
  const nav = useNavigate();

  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [priceList, setPriceList] = useState<any[]>([]);
  const [supplierId, setSupplierId] = useState("");
  /** Money we already paid this supplier («تحت حسابنا عنده») — used on this invoice only if chosen (0082). */
  const [supplierAdvance, setSupplierAdvance] = useState(0);
  const [arrival, setArrival] = useState(cairoTodayDay());
  const [invoiceDate, setInvoiceDate] = useState(cairoTodayDay());
  const [receivedBy, setReceivedBy] = useState(profile?.name ?? "");
  const [shipping, setShipping] = useState(0);
  const [customs, setCustoms] = useState(0);
  const [otherCost, setOtherCost] = useState(0);
  const [otherDesc, setOtherDesc] = useState("");
  const [admin, setAdmin] = useState(0);
  const [invDiscType, setInvDiscType] = useState<"amount" | "percent">("amount");
  const [invDiscValue, setInvDiscValue] = useState(0);
  const [vatType, setVatType] = useState<"amount" | "percent">("percent");
  const [vatValue, setVatValue] = useState(0);

  const [notes, setNotes] = useState("");
  const [confirmEditOpen, setConfirmEditOpen] = useState(false);
  const [affectedBatches, setAffectedBatches] = useState(0);
  const [lines, setLines] = useState<Line[]>([]);
  const [activeLine, setActiveLine] = useState<number | null>(null);

  const [busy, setBusy] = useState(false);
  // owner design 2026-12-04: the payment rows of the summary column ARE the plan — no rows = «آجل»
  const emptyPlan = (): PaymentPlanState => ({ ...defaultPlan(), mode: "credit", paidNow: 0, splits: [] });
  const [plan, setPlan] = useState<PaymentPlanState>(emptyPlan());
  const payTouchedRef = useRef(false);
  const [methodOptions, setMethodOptions] = useState<PaymentMethodOption[]>([]);
  const [wallets, setWallets] = useState<Record<string, number> | null>(null);
  // keyboard flow + search (same keys as the sale screen, src/lib/saleShortcuts.ts)
  const [search, setSearch] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [hit, setHit] = useState(0);
  const [selLine, setSelLine] = useState<number | null>(null);
  const pendingLineRef = useRef<number | null>(null);
  const openAfterSaveRef = useRef<"" | "open" | "pdf">("");
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [supplierDlg, setSupplierDlg] = useState(false);
  const [newSup, setNewSup] = useState({ name: "", contact_person: "", phone: "", address: "" });
  const [savingSup, setSavingSup] = useState(false);
  const [showExtrasBreakdown, setShowExtrasBreakdown] = useState(false);
  const [openSections, setOpenSections] = useState({ supplier: true, extras: true, products: true, payment: true, summary: true });
  const toggleSection = (k: keyof typeof openSections) => setOpenSections((s) => focusSection(s, k));

  // ===== Local autosave (crash / accidental reload safety net) =====
  const draftSnapshot = { supplierId, arrival, invoiceDate, receivedBy, shipping, customs, otherCost, otherDesc, admin, invDiscType, invDiscValue, vatType, vatValue, notes, lines, plan };
  const formDraft = useFormDraft<typeof draftSnapshot>(
    "purchase",
    [user?.id, branchId],
    draftSnapshot,
    !isEdit && lines.length > 0 && !busy,
  );
  const restoreDraft = () => {
    const d = formDraft.draft?.data;
    if (!d) return;
    setSupplierId(d.supplierId ?? "");
    setArrival(d.arrival ?? arrival);
    setInvoiceDate(d.invoiceDate ?? invoiceDate);
    setReceivedBy(d.receivedBy ?? receivedBy);
    setShipping(d.shipping ?? 0);
    setCustoms(d.customs ?? 0);
    setOtherCost(d.otherCost ?? 0);
    setOtherDesc(d.otherDesc ?? "");
    setAdmin(d.admin ?? 0);
    setInvDiscType(d.invDiscType ?? "amount");
    setInvDiscValue(d.invDiscValue ?? 0);
    setVatType(d.vatType ?? "percent");
    setVatValue(d.vatValue ?? 0);
    setNotes(d.notes ?? "");
    setLines(d.lines ?? []);
    if (d.plan) { payTouchedRef.current = true; setPlan(d.plan); }
    formDraft.dismiss();
  };

  const createSupplier = async () => {
    if (!newSup.name.trim()) return toast.error("اسم الشركة مطلوب");
    if (!tenantId) return toast.error("لا يوجد حساب مرتبط — جرّب تعمل تسجيل خروج ودخول مرة أخرى");
    setSavingSup(true);
    const { data, error } = await saveContact(null, {
      type: "supplier",
      name: newSup.name.trim(),
      contact_person: newSup.contact_person.trim() || null,
      phone: newSup.phone.trim() || null,
      address: newSup.address.trim() || null,
    });
    setSavingSup(false);
    if (error || !data) return toast.error(error?.message ?? "فشل الإضافة");
    setSuppliers([data, ...suppliers]);
    window.dispatchEvent(new Event("party:refresh"));

    setSupplierId(data.id);
    setSupplierDlg(false);
    setNewSup({ name: "", contact_person: "", phone: "", address: "" });
    toast.success("تمت إضافة المورد");
  };


  const loadProducts = () => {
    if (!branchId) return;
    // every product of the branch — a plain read stops at 1,000 rows and the search would miss the rest
    fetchAllRows<any>(() => supabase.from("products").select("*").eq("branch_id", branchId).is("archived_at", null).order("name").order("id"))
      .then(setProducts).catch(() => setProducts([]));
  };

  useEffect(() => {
    if (!branchId) return;
    // Only used to show the "no suppliers yet" prompt; picking is server-searched.
    searchContacts(branchId, "supplier", "", 1).then(setSuppliers).catch(() => setSuppliers([]));
    loadProducts();
    supabase.from("price_list_items_public").select("product_name, display_price").order("product_name").then(({ data }) => setPriceList((data ?? []).map((d: any) => ({ product_name: d.product_name, market_price: d.display_price, new_price: d.display_price }))));
  }, [branchId]);

  // realtime: keep products list fresh while editing the shipment
  useRealtimeRefresh(["products"], loadProducts);

  // Prefill shipping/customs from supplier's last shipment (new mode only)
  const [lastShipping, setLastShipping] = useState<number | null>(null);
  const [lastCustoms, setLastCustoms] = useState<number | null>(null);
  useEffect(() => {
    if (isEdit || !supplierId) { setLastShipping(null); setLastCustoms(null); return; }
    supabase.from("shipments")
      .select("shipping_cost, customs_cost")
      .eq("contact_id", supplierId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data }) => {
        if (!data) return;
        const s = Number((data as any).shipping_cost ?? 0);
        const c = Number((data as any).customs_cost ?? 0);
        setLastShipping(s);
        setLastCustoms(c);
        setShipping((cur) => cur === 0 && s > 0 ? s : cur);
        setCustoms((cur) => cur === 0 && c > 0 ? c : cur);
        if (s > 0 || c > 0) setShowExtrasBreakdown(true);
      });
  }, [supplierId, isEdit]);

  useEffect(() => {
    setSupplierAdvance(0);
    if (isEdit || !supplierId) return;
    let off = false;
    import("@/lib/ledger").then(({ fetchSideBalance }) => fetchSideBalance(supplierId))
      .then((b) => { if (!off) setSupplierAdvance(Math.max(0, Number(b?.supplier_advance) || 0)); })
      .catch(() => { /* no advance shown if the ledger cannot be read */ });
    return () => { off = true; };
  }, [supplierId, isEdit]);

  useEffect(() => {
    if (profile?.name && !receivedBy) setReceivedBy(profile.name);
  }, [profile]);

  const [editReason, setEditReason] = useState("");
  // 0141: the lines as they were (for «قبل ← بعد»), the total, and the questions before the edit is sent
  type EditHead = { arrival: string; shipping: number; customs: number; other: number; otherDesc: string; admin: number; discount: string; vat: string; notes: string };
  const origEdit = useRef<{ lines: DiffLine[]; total: number; paid: number; number: string; savedAt: string | null; dateInput: string; head: EditHead; supplierName: string; supplierId: string } | null>(null);
  // 0375: the supplier chosen in the edit (its name for «قبل ← بعد»)
  const [editSupplierName, setEditSupplierName] = useState("");
  const { ask: askEdit, dialog: editQuestionsDialog } = useDocEditQuestions();
  const [loadedEdit, setLoadedEdit] = useState(false);
  // «هل تريد مغادرة الصفحة؟»: a new invoice once it has lines; an edit only once something changed (like the sale edit)
  const editDirty = useDirtySnapshot(draftSnapshot, isEdit && loadedEdit);
  const { markClean } = useUnsavedChanges(isEdit ? editDirty : lines.length > 0,
    isEdit ? "لديك تعديلات على فاتورة الشراء لم تُحفظ. هل تريد المغادرة وفقدان التعديلات؟" : "لديك فاتورة شراء غير محفوظة. هل تريد المغادرة وفقدان البيانات؟");
  // the total the screen showed when the edit opened (the base of «زيادة / نقص» and of «الإجمالي: قبل ← بعد»)
  const openedTotal = useRef<number | null>(null);
  const __me = useCurrentUserName();
  useEffect(() => { if (!isEdit && __me && receivedBy !== __me) setReceivedBy(__me); }, [__me, receivedBy]);

  // Load shipment data in edit mode
  useEffect(() => {
    if (!isEdit || !shipmentId || loadedEdit) return;
    (async () => {
      const { data: s } = await supabase.from("shipments").select("*").eq("id", shipmentId).maybeSingle();
      const { data: it } = await supabase.from("shipment_items").select("*").eq("shipment_id", shipmentId);
      if (!s) { toast.error("فاتورة الشراء غير موجودة"); return; }
      setSupplierId(s.contact_id ?? "");
      setArrival((s.arrival_date ?? "").slice(0, 10));
      let loadedDate = cairoTodayDay();
      if ((s as any).invoice_date) {
        const d = new Date((s as any).invoice_date as string);
        const pad = (n: number) => String(n).padStart(2, "0");
        loadedDate = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
      }
      setInvoiceDate(loadedDate);
      setReceivedBy(s.received_by ?? "");
      setShipping(Number(s.shipping_cost ?? 0));
      setCustoms(Number((s as any).customs_cost ?? 0));
      setOtherCost(Number((s as any).other_cost ?? 0));
      setOtherDesc((s as any).other_cost_description ?? "");
      setAdmin(Number(s.admin_cost ?? 0));
      setInvDiscType(((s as any).discount_type === "percent" ? "percent" : "amount"));
      setInvDiscValue(Number((s as any).discount_value ?? 0));
      setVatType(((s as any).vat_type === "amount" ? "amount" : "percent"));
      setVatValue(Number((s as any).vat_value ?? 0));
      setNotes(s.notes ?? "");
      setLines((it ?? []).map((r: any) => ({
        id: r.id,
        product_id: r.product_id,
        product_name: r.product_name,
        sku: "",
        quantity: Number(r.quantity),
        cost_price: Number(r.cost_price),
        discount_percent: Number(r.discount_percent ?? 0),
        discount_amount: Number(r.discount_amount ?? 0),
        image: "",
        brand: r.brand ?? "",
        model: r.model ?? "",
        color: r.color ?? "",
        product_type: r.product_type ?? "",
        capacity: r.capacity ?? "",
        size: r.size ?? "",
      })));
      const supplierName = s.contact_id ? ((await getContactsByIds(branchId, [s.contact_id]).catch(() => []))[0]?.name ?? "") : "";
      origEdit.current = {
        lines: (it ?? []).map((r: any) => {
          const l = { quantity: Number(r.quantity), cost_price: Number(r.cost_price), discount_percent: Number(r.discount_percent ?? 0), discount_amount: Number(r.discount_amount ?? 0) } as Line;
          return { product_id: r.product_id, name: r.product_name, qty: l.quantity, price: l.cost_price, discount: lineDiscountMoney(l) };
        }),
        total: Number((s as any).total_cost ?? 0), paid: 0,
        number: (s as any).shipment_number ?? shipmentId.slice(0, 8),
        savedAt: (s as any).invoice_date ?? (s as any).created_at ?? null,
        dateInput: loadedDate,
        head: {
          arrival: (s.arrival_date ?? "").slice(0, 10), shipping: Number(s.shipping_cost ?? 0), customs: Number((s as any).customs_cost ?? 0),
          other: Number((s as any).other_cost ?? 0), otherDesc: (s as any).other_cost_description ?? "", admin: Number(s.admin_cost ?? 0),
          discount: amountText((s as any).discount_type === "percent" ? "percent" : "amount", Number((s as any).discount_value ?? 0)),
          vat: amountText((s as any).vat_type === "amount" ? "amount" : "percent", Number((s as any).vat_value ?? 0)),
          notes: s.notes ?? "",
        },
        supplierName, supplierId: s.contact_id ?? "",
      };
      setEditSupplierName(supplierName);
      setLoadedEdit(true);
      // Count related batches for the edit-confirmation modal
      const { count } = await supabase
        .from("product_batches" as any)
        .select("id", { count: "exact", head: true })
        .eq("shipment_id", shipmentId);
      setAffectedBatches(count ?? 0);
      if (Number(s.customs_cost ?? 0) > 0 || Number(s.other_cost ?? 0) > 0) setShowExtrasBreakdown(true);
    })();
  }, [isEdit, shipmentId, loadedEdit]);

  const addLine = () => {
    setLines((prev) => {
      const next = [...prev, { product_id: null, product_name: "", sku: genSku(), quantity: 1, cost_price: 0, discount_percent: 0, discount_amount: 0, image: "", brand: "", model: "", color: "", product_type: "", capacity: "", size: "" }];
      setActiveLine(next.length - 1);
      return next;
    });
  };

  // ===== تنظيف الأصناف الفاضية =====
  const isLineBlank = (l: Line) =>
    !l.product_name.trim() && !l.product_id && !(Number(l.cost_price) > 0) && !l.brand?.trim() && !l.model?.trim();

  const isLineComplete = (l: Line) =>
    !!l.product_name.trim() &&
    Number(l.quantity) > 0 &&
    Number(l.cost_price) > 0 &&
    (!!l.product_id || (!!l.brand?.trim() && !!l.model?.trim()));

  /** آخر صنف اتملى بالكامل؟ يبقى نعرض شريط «منتج آخر» */
  const canAddAnother = lines.length === 0 || lines.every(isLineComplete);

  /** طي الصنف الحالي وفتح صنف جديد فاضي */
  const addAnother = () => {
    setActiveLine(null);
    addLine();
  };


  // لما نسيب قسم المنتجات: نتخلص من الأصناف الفاضية
  useEffect(() => {
    if (isEdit || openSections.products) return;
    setLines((prev) => {
      const clean = prev.filter((l) => !isLineBlank(l));
      return clean.length === prev.length ? prev : clean;
    });
  }, [isEdit, openSections.products]);





  const itemsGross = lines.reduce((s, l) => s + l.quantity * l.cost_price, 0);
  const itemsDiscount = lines.reduce((s, l) => s + (l.quantity * l.cost_price - lineNet(l)), 0);
  const itemsNet = itemsGross - itemsDiscount;

  const totalExtras = Number(shipping || 0) + Number(customs || 0) + Number(otherCost || 0);

  // خصم على إجمالي الفاتورة (بالجنيه أو بالنسبة) — يطبق على صافي البضاعة قبل المصاريف
  const invoiceDiscountAmount = Math.min(
    itemsNet,
    Math.max(
      0,
      invDiscType === "percent"
        ? (itemsNet * Math.min(100, Math.max(0, Number(invDiscValue) || 0))) / 100
        : Number(invDiscValue) || 0,
    ),
  );
  const netAfterInvoiceDiscount = Math.max(0, itemsNet - invoiceDiscountAmount);
  const discFactor = itemsNet > 0 ? netAfterInvoiceDiscount / itemsNet : 1;

  // Real-time proportional distribution by line value
  const distribution = lines.map((l) => {
    const net = lineNet(l);
    const unitBefore = l.quantity > 0 ? net / l.quantity : Number(l.cost_price) || 0;
    const baseUnit = unitBefore * discFactor;
    // نصيب الصنف من خصم الفاتورة (بالتناسب مع قيمة الصنف وكميته)
    const invDiscShare = itemsNet > 0 ? (net / itemsNet) * invoiceDiscountAmount : 0;
    const invDiscUnit = l.quantity > 0 ? invDiscShare / l.quantity : 0;
    const invDiscPct = net > 0 ? (invDiscShare / net) * 100 : 0;
    const lineShare = itemsNet > 0 ? (net / itemsNet) * totalExtras : 0;
    const unitExtra = l.quantity > 0 ? lineShare / l.quantity : 0;
    const trueUnit = baseUnit + unitExtra;
    return { line: l, net, unitBefore, baseUnit, invDiscShare, invDiscUnit, invDiscPct, unitExtra, lineShare, trueUnit };
  });


  const updateLine = (i: number, patch: Partial<Line>) => {
    const copy = [...lines];
    copy[i] = { ...copy[i], ...patch };
    setLines(copy);
  };

  const removeLine = (i: number) => {
    setLines(lines.filter((_, idx) => idx !== i));
    setActiveLine((cur) => (cur === null ? null : cur === i ? null : cur > i ? cur - 1 : cur));
  };


  // ضريبة القيمة المضافة — بتتحسب على صافي البضاعة بعد خصم الفاتورة (نسبة أو مبلغ ثابت)
  const vatAmount = Math.max(
    0,
    vatType === "percent"
      ? (netAfterInvoiceDiscount * Math.min(100, Math.max(0, Number(vatValue) || 0))) / 100
      : Number(vatValue) || 0,
  );

  const grandTotal = netAfterInvoiceDiscount + totalExtras + Number(admin || 0) + vatAmount;
  useEffect(() => { if (isEdit && loadedEdit && openedTotal.current == null) openedTotal.current = grandTotal; }, [isEdit, loadedEdit, grandTotal]);

  // ---- «قبل ← بعد» of an edit (owner 2026-12-12: the same box as the sale edit) ----
  const editLineChanges = (): string[] => {
    const o = origEdit.current;
    if (!o) return [];
    return lineDiff(o.lines, lines.map((l) => ({ product_id: l.product_id, name: l.product_name, qty: Number(l.quantity), price: Number(l.cost_price), discount: lineDiscountMoney(l) })));
  };
  const editHeadChanges = (): string[] => {
    const o = origEdit.current;
    if (!o) return [];
    const supplier = supplierId && supplierId !== o.supplierId ? [`المورد: «${o.supplierName || "—"}» ← «${editSupplierName || "المورد الجديد"}»`] : [];
    return [...supplier, ...fieldDiff([
      { label: "تاريخ الوصول", before: o.head.arrival, after: arrival },
      { label: "مصاريف الشحن", before: o.head.shipping, after: shipping, money: true },
      { label: "الجمارك", before: o.head.customs, after: customs, money: true },
      { label: "مصاريف أخرى", before: o.head.other, after: otherCost, money: true },
      { label: "وصف المصاريف الأخرى", before: o.head.otherDesc, after: otherDesc },
      { label: "مصاريف إدارية", before: o.head.admin, after: admin, money: true },
      { label: "خصم الفاتورة", before: o.head.discount, after: amountText(invDiscType, invDiscValue) },
      { label: "الضريبة", before: o.head.vat, after: amountText(vatType, vatValue) },
      { label: "الملاحظات", before: o.head.notes, after: notes },
    ])];
  };
  const editDateChanged = () => !!origEdit.current && invoiceDate !== origEdit.current.dateInput && !!momentIso(invoiceDate);
  const editChanges = (): string[] => {
    const o = origEdit.current;
    if (!o) return [];
    const out = [...editLineChanges(), ...editHeadChanges()];
    if (editDateChanged()) out.push(`تاريخ ووقت الفاتورة: ${formatDateTime(o.savedAt)} ← ${formatDateTime(momentIso(invoiceDate))}`);
    const base = openedTotal.current;
    if (out.length && base != null && Math.abs(base - grandTotal) > 0.01) out.push(`الإجمالي: ${formatEGP(base)} ← ${formatEGP(grandTotal)}`);
    return out;
  };

  // ---- «الدفع (يخرج منا)»: rows ↔ the plan (mode / paid now follow the rows) ----
  const planOf = (splits: PlanSplit[], total = grandTotal): PaymentPlanState => {
    const sum = splits.reduce((t, x) => t + (Number(x.amount) || 0), 0);
    return { ...plan, splits: splits.map(withFee), paidNow: +sum.toFixed(2),
      mode: splits.length === 0 ? "credit" : sum >= total - 0.01 ? "full" : "partial", method: splits[0] as any };
  };
  const newSplit = (method: string, amount: number, follow = false): PlanSplit =>
    ({ id: crypto.randomUUID(), method: method as any, amount, fee_amount: 0, follow });
  const pickPay = (m: string) => {
    payTouchedRef.current = true;
    const cur = plan.splits;
    if (!cur.length) return setPlan(planOf([newSplit(m, Math.max(0, +grandTotal.toFixed(2)), true)]));
    if (cur.some((x) => x.method === m)) return;
    const at = cur.length - 1;
    setPlan(planOf(cur.map((x, i) => i === at ? { ...x, method: m as any, reference_number: "", transfer_to_account: "", transfer_from_account: "", fee_mode: undefined, fee_value: undefined, proof_files: undefined } : x)));
  };
  const payCredit = () => { payTouchedRef.current = true; setPlan(planOf([])); };
  const paySplit = (idx: number, patch: Partial<PlanSplit>) => {
    payTouchedRef.current = true;
    setPlan(planOf(plan.splits.map((x, i) => i === idx ? { ...x, ...patch } : x)));
  };
  const payRemove = (idx: number) => { payTouchedRef.current = true; setPlan(planOf(plan.splits.filter((_, i) => i !== idx))); };
  const payAddRow = () => {
    payTouchedRef.current = true;
    const used = new Set(plan.splits.map((x) => x.method as string));
    const next = ["cash", ...methodOptions.map((o) => o.value)].find((m) => !used.has(m)) ?? "cash";
    const rest = Math.max(0, +(grandTotal - plan.splits.reduce((t, x) => t + (Number(x.amount) || 0), 0)).toFixed(2));
    setPlan(planOf([...plan.splits.map((x) => ({ ...x, follow: false })), newSplit(next, rest)]));
  };
  // the automatic cash row follows the total; a new purchase starts «نقدي (الدرج)» for the whole total
  useEffect(() => {
    if (isEdit) return;
    setPlan((p) => {
      const sp = p.splits;
      const follows = sp.length === 1 && sp[0].follow && Math.abs(Number(sp[0].amount) - grandTotal) > 0.001;
      const splits = follows ? [{ ...sp[0], amount: Math.max(0, +grandTotal.toFixed(2)) }] : sp;
      const sum = splits.reduce((t, x) => t + (Number(x.amount) || 0), 0);
      const mode = splits.length === 0 ? "credit" : sum >= grandTotal - 0.01 ? "full" : "partial";
      if (!follows && mode === p.mode) return p;
      return { ...p, splits: splits.map(withFee), paidNow: +sum.toFixed(2), mode };
    });
  }, [grandTotal, isEdit]);
  useEffect(() => {
    if (isEdit || payTouchedRef.current || lines.length === 0) return;
    setPlan((p) => p.splits.length ? p : { ...p, splits: [newSplit("cash", Math.max(0, +grandTotal.toFixed(2)), true)], paidNow: +grandTotal.toFixed(2), mode: "full" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines.length, isEdit]);
  useEffect(() => {
    loadAllPaymentMethods().then((opts) => setMethodOptions(opts.filter(choosable))).catch(() => {});
  }, []);

  // ===== رصيد خزنة الفرع — الدفع النقدي مش مسموح لو الخزنة فاضية =====
  const [treasuryBalance, setTreasuryBalance] = useState<number | null>(null);
  const fetchTreasuryBalance = async (): Promise<number | null> => {
    if (!branchId) return null;
    // What the branch may pay from now — the same rule the server checks (0363: a shared wallet = its whole balance,
    // cash and dedicated numbers = the branch's own money).
    try {
      const m = await fetchSpendable(branchId);
      const bal = spendTotal(m);
      setTreasuryBalance(bal);
      setWallets(spendNumbers(m));
      return bal;
    } catch { return null; }
  };
  useEffect(() => { fetchTreasuryBalance(); }, [branchId]);

  const plannedPaidNow = (() => {
    if (plan.mode === "credit") return 0;
    if (plan.mode === "full") return grandTotal;
    // 0394: what is booked on the supplier (a split holds what moved in the vessel)
    const splitsSum = (plan.splits ?? []).reduce((s: number, l: any) => s + splitParty(l, "out"), 0);
    return (plan.splits ?? []).length ? +splitsSum.toFixed(2) : Number(plan.paidNow || 0);
  })();
  const vesselPaidNow = plan.mode === "credit" ? 0 : (plan.splits ?? []).length
    ? (plan.splits ?? []).reduce((s: number, l: any) => s + (Number(l.amount) || 0), 0) : plannedPaidNow;
  const overTreasury = treasuryBalance !== null && vesselPaidNow > treasuryBalance + 0.01;


  const handleProductChange = (i: number, productId: string) => {
    const p = products.find((x) => x.id === productId);
    if (p) updateLine(i, { product_id: p.id, product_name: p.name, sku: p.sku, cost_price: Number(p.cost_price), image: p.image ?? "", brand: p.brand ?? "", model: p.model ?? "", color: p.color ?? "", product_type: p.product_type ?? "", capacity: p.capacity ?? "", size: p.size ?? "" });
    else updateLine(i, { product_id: productId });
  };

  // اختيار منتج من الـ price list (للمنتجات الجديدة على الفرع)
  const handlePriceListPick = (i: number, plId: string) => {
    const pl = priceList.find((x) => x.id === plId);
    if (!pl) return;
    updateLine(i, {
      product_id: null,
      product_name: pl.product_name,
      sku: pl.sku || genSku(),
      cost_price: Number(pl.new_price ?? pl.market_price ?? 0),
      image: pl.image ?? "",
    });
  };

  const onPickLineImage = async (i: number, file: File) => {
    updateLine(i, { uploadingImg: true });
    try {
      const url = await uploadProductImage(file, branchId!);
      updateLine(i, { image: url, uploadingImg: false });
      toast.success("تم رفع الصورة");
    } catch (e: any) {
      updateLine(i, { uploadingImg: false });
      toast.error(e.message ?? "فشل رفع الصورة");
    }
  };

  const submitEdit = async (skipConfirm = false) => {
    if (!shipmentId) return;
    if (!lines.length) return toast.error("لا يمكن حفظ فاتورة شراء بدون أصناف");
    for (const l of lines) {
      if (!l.product_name.trim() || l.quantity <= 0 || l.cost_price < 0)
        return toast.error("تأكد من بيانات كل المنتجات");
      if (l.product_id === null && (!l.brand?.trim() || !l.model?.trim()))
        return toast.error(`أدخل الماركة والموديل للصنف الجديد: ${l.product_name}`);
    }

    // what changed: the lines / expenses / notes go through edit_shipment, the date through update_shipment_date
    const bodyChanged = editLineChanges().length > 0 || editHeadChanges().length > 0;
    const newDateIso = editDateChanged() ? momentIso(invoiceDate) : null;
    const diff = editChanges();
    if (!bodyChanged && !newDateIso) { toast.info("لم يتم تعديل أي بيانات"); return; }

    // Admin: confirm impact on future profit before saving
    if (isAdmin && !skipConfirm && affectedBatches > 0 && bodyChanged) {
      setConfirmEditOpen(true);
      return;
    }
    const header = {
      // 0375: another supplier moves the invoice (the server ignores the same one)
      ...(supplierId && supplierId !== origEdit.current?.supplierId ? { contact_id: supplierId } : {}),
      arrival_date: arrival,
      received_by: receivedBy.trim(),
      shipping_cost: Number(shipping || 0),
      customs_cost: Number(customs || 0),
      other_cost: Number(otherCost || 0),
      other_cost_description: otherDesc.trim() || null,
      admin_cost: Number(admin || 0),
      discount_type: invDiscType,
      discount_value: Number(invDiscValue || 0),
      vat_type: vatType,
      vat_value: Number(vatValue || 0),
      notes: notes.trim(),
    };
    const items = lines.map((l) => ({
      id: l.id ?? null,
      product_id: l.product_id,
      product_name: l.product_name.trim(),
      sku: l.sku || null,
      image: l.image || null,
      quantity: l.quantity,
      cost_price: l.cost_price,
      discount_percent: l.discount_percent || 0,
      discount_amount: l.discount_amount || 0,
    }));

    setBusy(true);
    try {
      // 0141: one door — the owner's edit runs now, anybody else's goes to the owner with «قبل ← بعد»
      const orig = origEdit.current;
      const rets = bodyChanged ? await activeReturnsOf("purchase", shipmentId) : { ids: [] as string[], numbers: [] as string[], qtyByProduct: {} as Record<string, number>, value: 0 };
      let returnAction: "cancel" | "keep" | undefined;
      // only the supplier / expenses / notes changed: the returns simply move with the invoice (owner 2026-12-12)
      if (rets.ids.length && editLineChanges().length === 0) returnAction = "keep";
      else if (rets.ids.length && editDirect) {
        const pids = Object.keys(rets.qtyByProduct);
        const { data: stockRows } = pids.length
          ? await supabase.from("products").select("id, quantity").in("id", pids)
          : { data: [] as any[] };
        const stock = Object.fromEntries(((stockRows ?? []) as any[]).map((r) => [r.id, Number(r.quantity ?? 0)]));
        const oldQ: Record<string, number> = {}; const newQ: Record<string, number> = {}; const names: Record<string, string> = {};
        for (const l of orig?.lines ?? []) if (l.product_id) { oldQ[l.product_id] = (oldQ[l.product_id] ?? 0) + l.qty; names[l.product_id] = l.name; }
        for (const l of lines) if (l.product_id) { newQ[l.product_id] = (newQ[l.product_id] ?? 0) + Number(l.quantity); names[l.product_id] = l.product_name; }
        // money already settled on it (cash paid, not counting what the return covered)
        const st = (await fetchDocumentStatus("shipment", [shipmentId])).get(shipmentId);
        const effects = returnEditEffect("purchase",
          pids.map((pid) => ({ name: names[pid] ?? "صنف", oldQty: oldQ[pid] ?? 0, newQty: newQ[pid] ?? 0, returnedQty: rets.qtyByProduct[pid], stock: stock[pid] ?? null })),
          { newTotal: grandTotal, paid: Number(st?.paid_money ?? 0) + Number(st?.paid_from_other_branches ?? 0), returned: rets.value });
        const a = await askEdit({ returns: { numbers: rets.numbers, effects,
          onEditReturn: () => nav(`/branch/${branchId}/purchase-returns/new?edit=${rets.ids[0]}`) } });
        if (!a) { setBusy(false); return; }
        returnAction = a.returnAction;
      }
      if (!isOwner && !editReason.trim()) { setBusy(false); return toast.error("اكتب سبب التعديل"); }
      const label = `فاتورة شراء ${orig?.number ?? ""}`.trim();
      // the date used to be shown here and never saved: it now moves through the same door (0141), after the lines
      const payload = chainSteps([
        bodyChanged && { rpc: "edit_shipment" as const, args: { p_shipment_id: shipmentId, p_header: header, p_items: items } },
        !!newDateIso && { rpc: "update_shipment_date" as const, args: { p_shipment_id: shipmentId, p_new_date: newDateIso,
          p_reason: editReason.trim() || "تعديل تاريخ فاتورة الشراء من شاشة التعديل" } },
      ], { diff, ...(rets.ids.length ? { return_ids: rets.ids } : {}), ...(returnAction ? { return_action: returnAction } : {}) })!;
      const res = await submitDocumentEdit({ entity: "shipment", entityId: shipmentId, label, reason: editReason || null, payload });
      markClean();
      if (res.mode === "requested") {
        toast.success(submitMessage(res, label));
      } else {
        toast.success("تم حفظ التعديلات");
        if ((res.result as any)?.plan_overpaid) toast.warning("تنبيه: المبلغ المدفوع أكبر من الإجمالي الجديد — راجع خطة الدفع");
      }
      nav(`/branch/${branchId}/shipments/${shipmentId}`);
    } catch (err: any) {
      toast.error(err.message ?? "خطأ في حفظ التعديلات");
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (isEdit) return submitEdit();
    if (!supplierId) return toast.error("اختر المورد");
    // owner 2026-11-14 «يتشال زي البيع»: no «تخصم من تحت حسابنا عند المورد؟» — the supplier's current account nets it
    if (!receivedBy.trim()) return toast.error("أدخل اسم المستلم");
    if (backdateMissing()) return toast.error(BACKDATE_MISSING);   // 0381 «خرجت من الدرج الآن؟»
    // تجاهُل الأصناف الفاضية (اللي اتضافت تلقائي ومحدش ملّاها) — بنكمّل حفظ عادي من غير ما نوقف اليوزر
    const effLines = lines.filter((l) => !isLineBlank(l));
    if (!effLines.length) return toast.error("املأ بيانات منتج واحد على الأقل");

    for (const l of effLines) {
      if (!l.product_name.trim() || l.quantity <= 0 || l.cost_price < 0)
        return toast.error("تأكد من بيانات كل المنتجات");
      if (l.product_id === null && (!l.brand?.trim() || !l.model?.trim()))
        return toast.error(`أدخل الماركة والموديل للصنف الجديد: ${l.product_name}`);
    }

    if (plan.splits.reduce((t, x) => t + (Number(x.amount) || 0), 0) > grandTotal + 0.01)
      return toast.error("المدفوع أكبر من إجمالي الفاتورة — راجع مبالغ الدفع");
    // owner 2026-12-05: a non-cash payment is never saved without the accounts it moved between (like the voucher)
    for (let i = 0; i < plan.splits.length; i++) {
      const sp = plan.splits[i] as any;
      if (!(Number(sp.amount) > 0)) continue;
      const err = validateTransferPayment({ method: sp.method, reference_number: sp.reference_number, transfer_from_account: sp.transfer_from_account, transfer_to_account: sp.transfer_to_account })
        ?? feeQuestionCheck([{ method: sp.method, mode: sp.fee_mode }]);
      if (err) return toast.error(`دفعة #${i + 1}: ${err}`);
    }
    // 🚫 امنع الدفع لو الخزنة مفيهاش رصيد كافي — متاح الآجل فقط
    if (vesselPaidNow > 0) {
      const bal = await fetchTreasuryBalance();
      if (bal !== null && vesselPaidNow > bal + 0.01) {
        toast.error("رصيد الخزينة غير كفاية 🚫", {
          description: `الخزينة فيها ${formatEGP(bal)} فقط، وانت تحاول تدفع ${formatEGP(vesselPaidNow)}. غيّر طريقة الدفع لـ "آجل" أو قلّل المبلغ المدفوع حتى ${formatEGP(bal)}.`,
          duration: 9000,
        });
        setOpenSections((s) => ({ ...s, payment: true }));
        return;
      }
    }
    // owner 2026-12-11: «راجع قبل التنفيذ»
    {
      const supName = suppliers.find((x) => x.id === supplierId)?.name ?? "المورد";
      const mLabel = (m: string) => (m === "cash" ? "نقدي" : methodOptions.find((o) => o.value === m)?.label ?? m).replace(/^[^\p{L}]+/u, "");
      const ok = await review({
        title: "فاتورة شراء",
        rows: [...reviewBase(invoiceDate, ""), { label: "المورد", value: supName },
          ...lines.filter((l) => l.product_name && Number(l.quantity) > 0).map((l) => ({ label: `${l.product_name}${l.sku ? ` (${l.sku})` : ""}`, value: `${l.quantity} × ${formatEGP(l.cost_price)}` })),
          ...(plan.splits as any[]).filter((sp) => Number(sp.amount) > 0).map((sp) => ({ label: `مدفوع ${mLabel(sp.method)}`, value: formatEGP(Number(sp.amount)) })),
          grandTotal - plannedPaidNow > 0.009 && { label: "آجل علينا", value: formatEGP(grandTotal - plannedPaidNow) },
          { label: "ملاحظات", value: notes.trim() }],
        amount: grandTotal, amountLabel: "إجمالي الفاتورة", day: invoiceDate,
        effects: [{ label: "المخزن", after: `+${lines.reduce((t, l) => t + (Number(l.quantity) || 0), 0)} قطعة` },
          grandTotal - plannedPaidNow > 0.009 && { label: `حساب ${supName}`, after: `+${formatEGP(grandTotal - plannedPaidNow)} دائن` }].filter(Boolean) as any,
      });
      if (!ok) return;
    }

    setBusy(true);

    try {
      // Single-RPC gateway: creates shipment + items + product_batches + updates quantities
      // atomically with shipping cost share calculation. Required because the guard
      // (guard_products_quantity) blocks direct client UPDATEs to products.quantity.
      const linesPayload = effLines.map((l) => ({
        product_id: l.product_id,
        product_name: l.product_name,
        sku: l.sku || undefined,
        quantity: l.quantity,
        cost_price: l.cost_price,
        discount_percent: Number(l.discount_percent) || 0,
        discount_amount: Number(l.discount_amount) || 0,
        image: l.image || undefined,
        brand: l.brand?.trim() || undefined,
        model: l.model?.trim() || undefined,
        color: l.color?.trim() || undefined,
        product_type: l.product_type?.trim() || undefined,
        capacity: l.capacity?.trim() || undefined,
        size: l.size?.trim() || undefined,
      }));
      const proofSince = proofClock();
      await countLink.arm("purchase");
      const { data: rpcRes, error: rpcErr } = await supabase.rpc("record_shipment_with_credit" as any, {
        p_header: {
          branch_id: branchId!,
          contact_id: supplierId,
          arrival_date: arrival,
          received_by: receivedBy.trim(),
          shipping_cost: Number(shipping || 0),
          customs_cost: Number(customs || 0),
          other_cost: Number(otherCost || 0),
          other_cost_description: otherDesc.trim() || null,
          admin_cost: Number(admin || 0),
          discount_type: invDiscType,
          discount_value: Number(invDiscValue || 0),
          vat_type: vatType,
          vat_value: Number(vatValue || 0),
          notes: notes.trim() || null,
          // Backdated invoice: saved in the same transaction, so the journal entry is posted on this
          // date (SEC-004). Backdating stays admin-only (DB trigger).
          invoice_date: invoiceDate && invoiceDate !== cairoTodayDay() ? invoiceDate : null,
        },
        p_lines: linesPayload,
        // Atomic: shipment + payment plan header + supplier advance deduction in one transaction.
        p_plan: {
          plan_type: plan.mode === "credit" || plan.mode === "partial" ? plan.scheduleType : "open",
          paid_now: plannedPaidNow,
          apply_credit: false,
          credit_amount: null,
          // 0274: the money paid with the invoice is saved with it — a failure saves nothing
          payments: planPayments(plan).map(({ follow: _f, proof_files: _p, ...x }: any) => x),
        },
      });
      if (rpcErr) throw rpcErr;
      const ship = { id: (rpcRes as any).shipment_id } as { id: string };
      await countLink.link("purchase", ship.id);
      const atomicPlanId = String((rpcRes as any).payment_plan_id);
      const appliedCredit = Number((rpcRes as any).credit_applied || 0);
      if (appliedCredit > 0) {
        toast.success(`✓ تم خصم ${appliedCredit.toLocaleString()} ج من تحت حسابنا عند المورد`, { duration: 6000 });
      }




      // Plan schedule (if any) + receipt photos — the payments themselves were saved with the invoice (0274)
      const supplier = suppliers.find((s) => s.id === supplierId) ?? (await getContactsByIds(branchId, [supplierId]))[0];
      try {
        // Plan header + credit already saved atomically; only schedule & explicit payments remain.
        await createPaymentPlanWithInitial({
          branchId: branchId!,
          entityType: "supplier",
          entityId: supplierId,
          entityName: supplier?.name ?? "مورد",
          totalAmount: grandTotal,
          referenceType: "shipment",
          referenceId: ship.id,
          state: plan,
          direction: "out",
          createdBy: user!.id,
          existingPlanId: atomicPlanId,
          paymentDate: invoiceDate || null,
          skipPayments: true,
        });
        await attachPaymentProofs((plan.splits ?? []).map((sp) => ({ files: sp.proof_files, method: sp.method, amount: splitParty(sp, "out"), alt: Number(sp.amount), branchId })), proofSince);
      } catch (planErr: any) {
        console.error("payment plan failed:", planErr);
        docWarning({
          title: "فاتورة الشراء ودفعها تم تسجيله ✅",
          description: `فقط مواعيد السداد أو صور الإيصال ما لم يتم تسجيله (${planErr?.message ?? "خطأ غير معروف"}). المدفوع نفسه محفوظ مع الفاتورة.`,
        });
      }

      try {
        await logAudit({
          userId: user!.id,
          userName: profile?.name ?? "",
          branchId,
          action: "CREATE",
          entity: "shipment",
          entityId: ship.id,
          details: { total: grandTotal, items: lines.length },
        });
      } catch (e) { console.warn("audit failed", e); }

      formDraft.clear(); markClean();
      const after = openAfterSaveRef.current;
      openAfterSaveRef.current = "";
      if (after) {
        // F9 «حفظ الفاتورة» / «PDF»: the saved purchase opens
        docSuccess({ title: "تم تسجيل فاتورة الشراء بنجاح", description: `عدد الأصناف: ${lines.length}`, amount: grandTotal });
        nav(`/branch/${branchId}/shipments/${ship.id}${after === "pdf" ? "?pdf=1" : ""}`);
        return;
      }
      docSuccess({
        title: "تم تسجيل فاتورة الشراء بنجاح",
        description: `عدد الأصناف: ${lines.length}`,
        amount: grandTotal,
        action: { label: "فتح فاتورة الشراء", onClick: () => nav(`/branch/${branchId}/shipments/${ship.id}`) },
      });
      // Reset form for a new shipment
      setSupplierId("");
      setArrival(cairoTodayDay());
      setShipping(0);
      setCustoms(0);
      setOtherCost(0);
      setOtherDesc("");
      setAdmin(0);
      setNotes("");
      setLines([]);
      setInvDiscValue(0);
      setVatValue(0);
      setPlan(emptyPlan());
      payTouchedRef.current = false;
      setSearch("");
      setSelLine(null);
      setInvoiceDate(cairoTodayDay());
      loadProducts();
      setTimeout(() => searchRef.current?.focus(), 60);
    } catch (err: any) {
      openAfterSaveRef.current = "";
      console.error("shipment save failed:", err);
      docError({ title: "فشل حفظ فاتورة الشراء", description: err.message ?? "خطأ غير متوقع" });
    } finally {
      setBusy(false);
    }
  };

  // ---- lines: search an item → Enter → quantity → Enter → purchase price → Enter → back to the search ----
  const hits = search.trim() ? filterProductsBySearch(products as any[], search).slice(0, 50) : [];
  const focusLine = (i: number | null, field: "qty" | "price") => {
    if (i == null) return;
    const el = document.querySelector<HTMLInputElement>(`[data-line-${field}="${i}"]`);
    if (el) { el.focus(); el.select(); } else searchRef.current?.focus();
  };
  const backToSearch = () => { pendingLineRef.current = null; setTimeout(() => searchRef.current?.focus(), 30); };
  // 0353: opened from «مراجعة الفروقات» ⋮ «فاتورة شراء»: the item with the difference's quantity, linked after the save
  const countLink = useCountDocLink();
  const countStage = useRef<0 | 1 | 2>(0);
  useEffect(() => {
    if (!countLink.active || countStage.current === 2) return;
    const p = (products as any[]).find((x) => x.id === countLink.productId);
    if (!p) return;
    const at = lines.findIndex((l) => l.product_id === p.id);
    if (countStage.current === 0 && at < 0) { countStage.current = 1; addExisting(p); return; }
    if (at >= 0) { countStage.current = 2; if (countLink.qty > 0) updateLine(at, { quantity: countLink.qty } as any); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, lines, countLink.active]);

  const addExisting = (p: any) => {
    const at = lines.findIndex((l) => l.product_id === p.id);
    if (at >= 0) {
      updateLine(at, { quantity: Number(lines[at].quantity || 0) + 1 });
      pendingLineRef.current = null; setSelLine(at); setSearch("");
      setTimeout(() => focusLine(at, "qty"), 60);
      return;
    }
    const idx = lines.length;
    setLines([...lines, { product_id: p.id, product_name: p.name, sku: p.sku, quantity: 1, cost_price: Number(p.cost_price) || 0,
      discount_percent: 0, discount_amount: 0, image: p.image ?? "", brand: p.brand ?? "", model: p.model ?? "", color: p.color ?? "",
      product_type: p.product_type ?? "", capacity: p.capacity ?? "", size: p.size ?? "" }]);
    pendingLineRef.current = idx; setSelLine(idx); setActiveLine(null); setSearch(""); setHit(0);
    setTimeout(() => focusLine(idx, "qty"), 80);
  };
  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setHit((i) => moveIndex(i, 1, hits.length)); }
    else if (e.key === "ArrowUp" && !search && lines.length) { e.preventDefault(); focusLine(lines.length - 1, "qty"); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHit((i) => moveIndex(i, -1, hits.length)); }
    else if (e.key === "Enter") {
      e.preventDefault();
      const term = search.trim(); if (!term) return;
      const exact = (products as any[]).find((p) => p.sku && String(p.sku).toLowerCase() === term.toLowerCase());
      const pick = exact ?? hits[Math.min(Math.max(hit, 0), hits.length - 1)];
      if (pick) addExisting(pick); else toast.error(`لا يوجد صنف بـ «${term}» — لو صنف جديد اضغط «صنف جديد»`);
    } else if (e.key === "Escape") { e.preventDefault(); setSearch(""); }
  };
  const cancelPending = (i: number) => { if (pendingLineRef.current === i) removeLine(i); backToSearch(); };
  const newProductLine = () => { pendingLineRef.current = null; addAnother(); };
  const exportLines = () => {
    if (!lines.length) { toast.error("أضف أصنافاً أولاً"); return; }
    exportToExcel("فاتورة شراء جديدة", [{ name: "الأصناف", rows: lines.map((l, n) => ({
      "#": n + 1, "الصنف": l.product_name, "الكود": l.sku, "الكمية": l.quantity, "سعر الشراء": l.cost_price,
      "خصم %": l.discount_percent, "خصم مبلغ": l.discount_amount, "الإجمالي": lineNet(l),
    })) }]);
  };
  const clearForm = () => {
    if (lines.length && !window.confirm("هتفضّي فاتورة الشراء الحالية وتبدأ واحدة جديدة؟")) return;
    setSupplierId(""); setShipping(0); setCustoms(0); setOtherCost(0); setOtherDesc(""); setAdmin(0); setNotes("");
    setInvDiscValue(0); setVatValue(0); setLines([]); setPlan(emptyPlan()); payTouchedRef.current = false;
    setSearch(""); setSelLine(null); setActiveLine(null); formDraft.clear(); markClean();
    setTimeout(() => searchRef.current?.focus(), 60);
  };
  const saveAs = (mode: "open" | "new" | "pdf") => {
    if (busy) return;
    openAfterSaveRef.current = isEdit ? "" : mode === "new" ? "" : mode;
    submit();
  };
  const saveAsRef = useRef(saveAs);
  saveAsRef.current = saveAs;
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    if (e.defaultPrevented || document.querySelector("[role=dialog][data-state=open]")) return;
    const a = saleShortcut(e, isTyping(document.activeElement));
    if (!a) return;
    const sel = selLine != null && selLine < lines.length ? selLine : lines.length ? lines.length - 1 : null;
    e.preventDefault();
    switch (a) {
      case "search": searchRef.current?.focus(); searchRef.current?.select(); return;
      case "customer": (document.querySelector("#ship-supplier [role=combobox], #ship-supplier button") as HTMLElement | null)?.click(); return;
      case "qty": focusLine(sel, "qty"); return;
      case "price": focusLine(sel, "price"); return;
      case "discount": { const el = document.getElementById("invoice-discount") as HTMLInputElement | null; el?.focus(); el?.select(); return; }
      case "remove_line": case "remove_last": if (sel != null) { removeLine(sel); setSelLine(null); backToSearch(); } return;
      // the line box being typed is committed first (afterTyping), then the NEWEST saveAs runs
      case "save": case "save_print": afterTyping(() => saveAsRef.current("open")); return;
      case "save_new": afterTyping(() => saveAsRef.current(isEdit ? "open" : "new")); return;
      case "help": setShortcutsOpen(true); return;
    }
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
  const payOptions = methodOptions.map((o) => ({ value: o.value, label: o.value === "cash" ? "نقدي (الدرج)" : o.label.replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, ""), direct: (o as any).direct ?? null }));

  return (
    <BranchLayout>
      {editQuestionsDialog}
      {isEdit ? (
        <EditDocBanner
          title="تعديل فاتورة شراء"
          number={origEdit.current?.number}
          date={origEdit.current?.savedAt ? formatDateTime(origEdit.current.savedAt) : null}
          savedTotal={origEdit.current?.total || openedTotal.current || 0}
          note="يُخرج التعديل الأصناف القديمة من المخزن ويُدخل الجديدة، ويُعاد حساب تكلفة المبيعات التي بعدها تلقائياً. الدفعات تُسجَّل من «الدفع» على اليسار."
          extra={<EditModeChip direct={editDirect} owner={isOwner} />}
        />
      ) : (<>
        <h1 className="sr-only">فاتورة شراء جديدة</h1>
        <DocTypeTabs current="purchase" branchId={branchId!} onShortcuts={() => setShortcutsOpen(true)} />
      </>)}
      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto" dir="rtl">
          <DialogHeader><DialogTitle>اختصارات شاشات الفواتير</DialogTitle></DialogHeader>
          <ShortcutsGuide compact />
        </DialogContent>
      </Dialog>

      {!isEdit && formDraft.draft && lines.length === 0 && (
        <DraftRestoreBar
          savedAt={formDraft.draft.savedAt}
          summary={`${formDraft.draft.data.lines?.length ?? 0} صنف`}
          onRestore={restoreDraft}
          onDismiss={formDraft.clear}
        />
      )}

      <InvoiceLayout
        main={<>
          {/* ============ المورد ============ */}
          <DocHeader testId="ship-party"
            party={<div id="ship-supplier">
              <FieldLabel hint={isEdit ? undefined : "F4"}>المورد *</FieldLabel>
              {isEdit ? (<>
                {/* 0375: the supplier changes from the edit — the invoice, its returns and its payments move with it */}
                <div data-testid="ship-supplier-edit"><PartyCombobox type="supplier" branchId={branchId} value={supplierId}
                  onChange={(id, name) => { setSupplierId(id); setEditSupplierName(name ?? ""); }} placeholder="— اختر مورد —" /></div>
                <FieldHint>تغيير المورد ينقل الفاتورة ومرتجعاتها ودفعاتها إلى المورد الجديد، بنفس الرقم والتاريخ.</FieldHint>
              </>) : (
                <div className="flex gap-2">
                  <div className="flex-1 min-w-0"><PartyCombobox type="supplier" branchId={branchId} value={supplierId} onChange={(id) => setSupplierId(id)} placeholder="— اختر مورد —" /></div>
                  {canInBranch("customers.create", branchId) && (
                    <Button type="button" size="icon" variant="outline" onClick={() => setSupplierDlg(true)} title="مورد جديد" className="shrink-0">
                      <UserPlus className="w-4 h-4" />
                    </Button>
                  )}
                </div>
              )}
            </div>}
            middle={[<Field key="arrival" label="تاريخ الوصول"><Input type="date" value={arrival} onChange={(e) => setArrival(e.target.value)} className="h-10" /></Field>]}
            date={<InvoiceDateInput value={invoiceDate} onChange={setInvoiceDate} label="تاريخ فاتورة الشراء" />}
            below={!isEdit && suppliers.length === 0 && canInBranch("customers.create", branchId) ? (
              <button type="button" onClick={() => setSupplierDlg(true)}
                className="w-full p-2 border border-dashed border-border rounded-lg text-sm hover:bg-muted flex items-center justify-center gap-2">
                <UserPlus className="w-4 h-4" /> لا يوجد موردين — اضغط لإضافة مورد جديد
              </button>
            ) : null}
          />

          {/* ============ الأصناف ============ */}
          <Panel testId="ship-lines">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input ref={searchRef} value={search} onChange={(e) => { setSearch(e.target.value); setHit(0); }} onKeyDown={onSearchKey}
                  placeholder="ابحث بالاسم أو الكود (F2) ← الكمية ← سعر الشراء" className="pr-10 h-10 border-destructive/40" data-testid="ship-search" autoFocus={!isEdit} />
              </div>
              <Button type="button" variant="outline" onClick={newProductLine} className="shrink-0 gap-1 whitespace-nowrap"><Plus className="w-4 h-4" /> صنف جديد</Button>
            </div>
            {search.trim() && (
              <div className="mt-1 rounded-lg border border-border max-h-72 overflow-y-auto divide-y divide-border" data-testid="ship-results">
                {hits.length === 0 ? (
                  <div className="p-4 text-center text-muted-foreground text-sm">لا يوجد صنف بهذا الاسم — لو صنف جديد اضغط «صنف جديد»</div>
                ) : hits.map((p: any, k: number) => (
                  <button key={p.id} type="button" onClick={() => addExisting(p)}
                    className={`w-full text-right flex items-center gap-3 px-3 py-2 hover:bg-muted/60 ${k === hit ? "bg-primary/10 ring-1 ring-inset ring-primary" : ""}`}>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-semibold truncate">{p.name}</div>
                      <div className="text-[11px] text-muted-foreground font-mono truncate">{p.sku}</div>
                    </div>
                    <span className="text-xs whitespace-nowrap text-muted-foreground">متاح {Number(p.quantity ?? 0)}</span>
                    <span className="text-sm font-bold tabular-nums whitespace-nowrap">{formatEGP(p.cost_price)}</span>
                  </button>
                ))}
              </div>
            )}

            {lines.length === 0 ? (
              <div className="mt-3 p-6 text-center text-muted-foreground text-sm border border-dashed border-border rounded-lg">
                <Package className="w-8 h-8 mx-auto mb-1 opacity-40" /> ابحث عن صنف من المخزن أو اضغط «صنف جديد»
              </div>
            ) : (
              <div className="mt-3 overflow-x-auto rounded-lg border border-border">
                <table className="invoice-lines-table w-full text-sm table-fixed border-collapse" data-no-resize data-testid="ship-lines-table"
                  style={{ ["--lines-min" as string]: "628px" }}>
                  <colgroup>
                    <col className="w-[30px]" /><col /><col className="w-[56px]" /><col className="w-[80px]" /><col className="w-[92px]" />
                    <col className="w-[64px]" /><col className="w-[100px]" /><col className="w-[56px]" />
                  </colgroup>
                  <thead><tr className="bg-muted/60 text-xs text-muted-foreground">
                    <th className="whitespace-nowrap p-2 text-right font-medium">#</th>
                    <th className="whitespace-nowrap p-2 text-right font-medium">الصنف</th>
                    <th className="whitespace-nowrap p-2 font-medium">المتاح</th>
                    <th className="whitespace-nowrap p-2 font-medium">الكمية</th>
                    <th className="whitespace-nowrap p-2 font-medium">سعر الشراء</th>
                    <th className="whitespace-nowrap p-2 font-medium">خصم %</th>
                    <th className="whitespace-nowrap p-2 font-medium">الإجمالي</th>
                    <th />
                  </tr></thead>
                  <tbody>
                    {lines.map((l, i) => {
                      const avail = l.product_id ? Number((products as any[]).find((p) => p.id === l.product_id)?.quantity ?? 0) : null;
                      return (
                        <tr key={i} onFocusCapture={() => setSelLine(i)} onClick={() => setSelLine(i)}
                          className={`border-t border-border ${selLine === i ? "outline outline-1 -outline-offset-1 outline-primary/60" : ""}`}>
                          <td className="p-2 text-muted-foreground tabular-nums">{i + 1}</td>
                          <td className="p-2 min-w-0">
                            <div className="font-semibold leading-snug line-clamp-2 [overflow-wrap:anywhere] cursor-pointer" title="اضغط لتفاصيل الصنف" onClick={() => setActiveLine(i)}>{l.product_name || <span className="text-muted-foreground">صنف جديد — اضغط ✎ لإكمال بياناته</span>}</div>
                            <div className="text-[11px] text-muted-foreground truncate">{l.product_id ? l.sku : "صنف جديد"}{(l.discount_amount ?? 0) > 0 ? ` · خصم ${formatEGP(l.discount_amount)}` : ""}</div>
                          </td>
                          <td className="p-2 text-center tabular-nums">{avail ?? "—"}</td>
                          <td className="p-1.5">
                            <LineNumberInput label={`كمية ${l.product_name}`} integer min={1} value={Number(l.quantity) || 0} dataKey={{ "data-line-qty": String(i) }}
                              onCommit={(q) => updateLine(i, { quantity: q })} onEnter={() => focusLine(i, "price")} onEscape={() => cancelPending(i)}
                              onUp={() => focusLine(i > 0 ? i - 1 : null, "qty")} />
                            {l.product_id && <PackStepper qty={l.quantity} product={(products as any[]).find((p) => p.id === l.product_id)} onChange={(q) => updateLine(i, { quantity: q })} />}
                          </td>
                          <td className="p-1.5">
                            <LineNumberInput label={`سعر شراء ${l.product_name}`} step="0.01" value={Number(l.cost_price) || 0} dataKey={{ "data-line-price": String(i) }}
                              onCommit={(v) => updateLine(i, { cost_price: v })} onEnter={backToSearch} onEscape={() => cancelPending(i)}
                              onUp={() => focusLine(i > 0 ? i - 1 : null, "price")} />
                          </td>
                          <td className="p-1.5">
                            <Input type="number" min={0} max={100} step="0.01" value={l.discount_percent || ""} placeholder="0" aria-label={`خصم ${l.product_name}`}
                              onChange={(e) => updateLine(i, { discount_percent: Number(e.target.value) || 0 })} className="h-8 px-1 text-center tabular-nums" />
                          </td>
                          <td className="p-1 text-center font-bold tabular-nums">{formatEGP(lineNet(l))}</td>
                          <td className="p-1 text-center whitespace-nowrap">
                            <button type="button" onClick={() => setActiveLine(activeLine === i ? null : i)} className="p-1 text-muted-foreground hover:text-foreground" aria-label={`تفاصيل ${l.product_name}`} title="التفاصيل: الكود والصورة والماركة والموديل وخصم المبلغ"><Pencil className="w-4 h-4" /></button>
                            <button type="button" onClick={() => removeLine(i)} className="p-1 text-destructive" aria-label={`حذف ${l.product_name}`} title="حذف السطر (F8)"><Trash2 className="w-4 h-4" /></button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* the details of ONE line (new item: name, code, image, brand / model…) */}
            {activeLine !== null && lines[activeLine] && (() => {
              const i = activeLine; const l = lines[i];
              return (
                <div className="mt-3 rounded-xl border border-primary/30 bg-primary/[0.03]" data-testid="ship-line-details">
                  <div className="flex items-start gap-3 p-3 border-b border-border">
                    <div className="shrink-0 w-32">
                      <ImageField value={l.image || null} onChange={(v) => updateLine(i, { image: v ?? "" })} folder={branchId!} label="" size="sm" readOnly={l.product_id !== null} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <ShipmentLineProductCell
                        branchId={branchId!}
                        value={{ product_id: l.product_id, product_name: l.product_name, sku: l.sku, image: l.image }}
                        onChange={(p) => updateLine(i, {
                          product_id: p.product_id, product_name: p.product_name, sku: p.sku || l.sku || genSku(),
                          cost_price: p.cost_price || l.cost_price, image: p.image || l.image,
                          brand: p.brand ?? l.brand ?? "", model: p.model ?? l.model ?? "", color: p.color ?? l.color ?? "",
                          product_type: p.product_type ?? l.product_type ?? "", capacity: p.capacity ?? l.capacity ?? "", size: p.size ?? l.size ?? "",
                        })}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2 p-3">
                    <div className="md:col-span-2"><FieldLabel>الكود (SKU)</FieldLabel>
                      <Input value={l.sku} onChange={(e) => updateLine(i, { sku: e.target.value })} readOnly={l.product_id !== null} className="h-9 font-mono text-xs" /></div>
                    <div><FieldLabel>الكمية</FieldLabel><Input type="number" min={1} value={l.quantity} onChange={(e) => updateLine(i, { quantity: Number(e.target.value) })} className="h-9" /></div>
                    <div><FieldLabel>سعر الشراء</FieldLabel><Input type="number" min={0} step="0.01" value={l.cost_price} onChange={(e) => updateLine(i, { cost_price: Number(e.target.value) })} className="h-9" /></div>
                    <div><FieldLabel>خصم %</FieldLabel><Input type="number" min={0} max={100} step="0.01" value={l.discount_percent} onChange={(e) => updateLine(i, { discount_percent: Number(e.target.value) })} className="h-9" /></div>
                    <div><FieldLabel>خصم مبلغ</FieldLabel><Input type="number" min={0} step="0.01" value={l.discount_amount} onChange={(e) => updateLine(i, { discount_amount: Number(e.target.value) })} className="h-9" /></div>
                  </div>
                  <div className="px-3 pb-3">
                    <VariantAttributesFields compact subtitle="سجّل خصائص الصنف ليتميز في المخزن والفواتير"
                      value={{ brand: l.brand ?? "", model: l.model ?? "", color: l.color ?? "", product_type: l.product_type ?? "", capacity: l.capacity ?? "", size: l.size ?? "" }}
                      required={["brand", "model"]} onChange={(patch) => updateLine(i, patch as any)} />
                  </div>
                  <div className="flex justify-end gap-2 px-3 pb-3">
                    <Button size="sm" variant="outline" onClick={() => { setActiveLine(null); backToSearch(); }}>تم</Button>
                  </div>
                </div>
              );
            })()}
            {lines.length > 0 && (
              <div className="mt-1 text-[11px] text-muted-foreground">{lines.length} صنف — {lines.reduce((t, l) => t + (Number(l.quantity) || 0), 0)} قطعة</div>
            )}
          </Panel>

          {/* how the invoice discount and the expenses spread over the items */}
          {lines.length > 0 && (totalExtras > 0 || invoiceDiscountAmount > 0) && (
            <Panel testId="ship-distribution">
              <div className="text-sm font-bold mb-2">توزيع الخصم والمصاريف على الأصناف</div>
              <div className="divide-y divide-border">
                {distribution.map((d, i) => (
                  <div key={i} className="py-2 space-y-1.5">
                    <div className="flex items-start justify-between gap-3 text-sm"><span className="font-semibold">{d.line.product_name || "— صنف بدون اسم —"}</span><span className="text-xs text-muted-foreground whitespace-nowrap">الكمية {d.line.quantity}</span></div>
                    <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                      <Metric label="سعر الوحدة قبل الخصم" value={formatEGP(d.unitBefore)} className="text-muted-foreground line-through" />
                      <Metric label={`نصيبه من الخصم (${d.invDiscPct.toFixed(1)}%)`} value={`− ${formatEGP(d.invDiscUnit)} / وحدة`} className="text-rose-600" />
                      <Metric label="بعد الخصم" value={formatEGP(d.baseUnit)} className="font-bold" />
                      <Metric label="نصيب المصاريف/الوحدة" value={`+ ${formatEGP(d.unitExtra)}`} className="text-amber-600" />
                      <Metric label="التكلفة الحقيقية/الوحدة" value={formatEGP(d.trueUnit)} className="text-emerald-600 font-bold" highlight />
                    </div>
                  </div>
                ))}
              </div>
            </Panel>
          )}

          {/* ============ الملاحظات ============ */}
          <Panel testId="ship-notes">
            <div className="grid gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <div><FieldLabel>ملاحظات</FieldLabel>
                <Textarea rows={1} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="أي ملاحظات عن فاتورة الشراء..." className="resize-none min-h-9 text-sm" /></div>
              <div><FieldLabel>المستلم</FieldLabel><LockedRecipientInput value={receivedBy} className="" /></div>
            </div>
            {isEdit && !isOwner && (
              <div className="mt-2"><FieldLabel>سبب التعديل *</FieldLabel>
                <Textarea rows={2} value={editReason} onChange={(e) => setEditReason(e.target.value)} placeholder="اكتب سبب التعديل ليراجعه المالك..." />
                <div className="mt-1.5"><CancelReasonChips value={editReason} onChange={setEditReason} kind="edit" /></div></div>
            )}
          </Panel>
        </>}

        aside={<>
          <SumSection n={1} title="الحساب">
            <SumRow label="مجموع الأصناف" value={formatEGP(itemsNet)} />
            {itemsDiscount > 0 && <SumRow label="منها خصومات الأصناف" value={`− ${formatEGP(itemsDiscount)}`} valueClass="text-muted-foreground text-xs" />}
            <SumRow label={<>مصاريف الشحن{lastShipping ? <span className="text-[10px] text-muted-foreground"> (آخر مرة {lastShipping})</span> : null}</>}
              control={<button type="button" className="text-[11px] text-primary whitespace-nowrap" onClick={() => setShowExtrasBreakdown((v) => !v)}>{showExtrasBreakdown ? "إخفاء" : "تفصيل"}</button>}
              value={showExtrasBreakdown ? <span className="font-semibold">{formatEGP(totalExtras)}</span>
                : <Input type="number" min={0} value={shipping || ""} placeholder="0" aria-label="مصاريف الشحن"
                    onChange={(e) => { setShipping(Number(e.target.value) || 0); setCustoms(0); setOtherCost(0); }} className="h-8 text-left tabular-nums" />} />
            {showExtrasBreakdown && (
              <div className="rounded-md bg-muted/40 px-2 py-1 mb-1">
                <SumRow label="الشحن" value={<Input type="number" min={0} value={shipping || ""} placeholder="0" aria-label="الشحن" onChange={(e) => setShipping(Number(e.target.value) || 0)} className="h-7 text-left tabular-nums" />} />
                <SumRow label="الجمارك" value={<Input type="number" min={0} value={customs || ""} placeholder="0" aria-label="الجمارك" onChange={(e) => setCustoms(Number(e.target.value) || 0)} className="h-7 text-left tabular-nums" />} />
                <SumRow label="مصاريف أخرى" value={<Input type="number" min={0} value={otherCost || ""} placeholder="0" aria-label="مصاريف أخرى" onChange={(e) => setOtherCost(Number(e.target.value) || 0)} className="h-7 text-left tabular-nums" />} />
                <Input value={otherDesc} onChange={(e) => setOtherDesc(e.target.value)} placeholder="وصف المصاريف الأخرى" className="h-7 text-xs my-1" />
              </div>
            )}
            <SumRow label="مصاريف إدارية" value={<Input type="number" min={0} value={admin || ""} placeholder="0" aria-label="مصاريف إدارية" onChange={(e) => setAdmin(Number(e.target.value) || 0)} className="h-8 text-left tabular-nums" />} />
            <SumRow label={<>الخصم <span dir="ltr" className="text-[10px] text-muted-foreground">(F7)</span></>}
              control={<AmountModeSwitch mode={invDiscType} onChange={setInvDiscType} />}
              value={<Input id="invoice-discount" type="number" min={0} step="0.01" value={invDiscValue || ""} placeholder="0" aria-label="خصم الفاتورة"
                onChange={(e) => setInvDiscValue(Number(e.target.value) || 0)} className="h-8 text-left tabular-nums" />} />
            {invoiceDiscountAmount > 0 && <SumRow label="قيمة الخصم" value={`− ${formatEGP(invoiceDiscountAmount)}`} valueClass="text-destructive text-xs" />}
            <SumRow className="rounded-md bg-primary/5 px-2" label={<span title="ضريبة القيمة المضافة">الضريبة</span>}
              control={<span className="inline-flex items-center gap-1"><Input type="number" min={0} step="0.01" value={vatValue || ""} placeholder="0" aria-label="ضريبة القيمة المضافة"
                onChange={(e) => setVatValue(Number(e.target.value) || 0)} className="h-7 w-16 px-1 text-center" /><AmountModeSwitch mode={vatType} onChange={setVatType} /></span>}
              value={formatEGP(vatAmount)} />
          </SumSection>

          <TotalBand tone="red" label={isEdit ? "الإجمالي بعد التعديل" : "الإجمالي"} value={grandTotal} testId="ship-total" />

          {!isEdit ? (<>
            {!isEdit && <BackdateDrawerQuestion branchId={branchId} date={invoiceDate} direction="out"
              cashAmount={plan.splits.filter((x) => x.method === "cash").reduce((t, x) => t + (Number(x.amount) || 0), 0)} />}
            <PaymentVessels title="الدفع (يخرج منا)" hint={<OptionHint {...HINTS.purchasePayment} testId="hint-purchase-payment" />} options={payOptions}
              rows={plan.splits.map((x) => ({ method: x.method as string, amount: Number(x.amount) || 0 }))} total={grandTotal}
              creditActive={plan.splits.length === 0} creditLabel="آجل" creditHint="المبلغ كله على حسابنا عند المورد"
              onPick={pickPay} onCredit={payCredit} onAmount={(i, v) => paySplit(i, { amount: v, follow: false })}
              onRemove={payRemove} onAddRow={payAddRow}
              rowNote={(i) => {
                const b = wallets?.[plan.splits[i]?.method as string];
                return b != null ? <div className="text-[11px] text-muted-foreground tabular-nums">المتاح {formatEGP(b)}</div> : null;
              }}
              details={(i) => {
                const sp = plan.splits[i];
                if (!sp || sp.method === "cash") return null;
                return (
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5 rounded-md bg-muted/40 p-2">
                    <div className="col-span-2"><FieldLabel>حسابنا اللي بنحوّل منه * (المتاح تبعته)</FieldLabel>
                      <VesselAccountSelect sending method={sp.method} className="h-8" value={sp.transfer_from_account}
                        onChange={(v) => paySplit(i, { transfer_from_account: v })} placeholder="حسابنا الذي تم التحويل منه" /></div>
                    <div><FieldLabel>حساب المورد</FieldLabel>
                      <Input dir="ltr" className="h-8 text-right" value={sp.transfer_to_account ?? ""} onChange={(e) => paySplit(i, { transfer_to_account: e.target.value })} /></div>
                    <div><FieldLabel>رقم العملية</FieldLabel>
                      <Input className="h-8" placeholder="اختياري" value={sp.reference_number ?? ""} onChange={(e) => paySplit(i, { reference_number: e.target.value })} /></div>
                    <div className="col-span-2"><PaymentProofInput compact files={sp.proof_files} onChange={(f) => paySplit(i, { proof_files: f })} /></div>
                    <div className="col-span-2">
                      <FeeField compact method={sp.method} amount={Number(sp.amount) || 0} mode={sp.fee_mode} value={sp.fee_value}
                        direction="out" party="المورد" vesselLabel={payOptions.find((o) => o.value === sp.method)?.label ?? String(sp.method)}
                        otherFee onChange={(m, v) => paySplit(i, { fee_mode: m, fee_value: v })} />
                    </div>
                  </div>
                );
              }} />
            {overTreasury && (
              <div className="rounded-md bg-destructive/10 text-destructive text-xs p-2">
                لا يمكن دفع {formatEGP(vesselPaidNow)} — المتاح في الخزينة {formatEGP(treasuryBalance ?? 0)} فقط. اختر «آجل» أو قلّل المبلغ.
              </div>
            )}
            <SaveButtons tone="red" busy={busy} saveLabel="حفظ الفاتورة"
              onSave={() => saveAs("open")} onSaveNew={() => saveAs("new")} onExcel={exportLines} onPdf={() => saveAs("pdf")} onNew={clearForm} />
          </>) : (<>
            {openedTotal.current != null && Math.abs(grandTotal - openedTotal.current) > 0.01 && (
              <div className={`flex justify-between rounded-md px-3 py-1.5 text-sm ${grandTotal > openedTotal.current ? "bg-destructive/10 text-destructive" : "bg-success/10 text-success"}`} data-testid="edit-delta">
                <span className="font-bold">{grandTotal > openedTotal.current ? "زيادة" : "نقص"} عن المحفوظ ({formatEGP(openedTotal.current)})</span>
                <span className="font-extrabold tabular-nums" dir="ltr">{grandTotal > openedTotal.current ? "+ " : "- "}{formatEGP(Math.abs(grandTotal - openedTotal.current))}</span>
              </div>
            )}
            {shipmentId && (
              <SumSection n={3} title="الدفع (يخرج منا)">
                <ShipmentPaymentsPanel compact shipmentId={shipmentId} canEdit={canEditPayments} />
                <div className="mt-2 text-[11px] text-muted-foreground">الدفعات هنا تُسجَّل فوراً في الخزينة وحساب المورد — ولا تنتظر زر «حفظ التعديلات».</div>
              </SumSection>
            )}
            <EditSaveSection changes={isEdit ? editChanges() : []} busy={busy} direct={editDirect}
              onSave={() => saveAs("open")} onExcel={exportLines}
              onCancel={async () => { if (await confirmLeave()) nav(`/branch/${branchId}/shipments/${shipmentId}`); }} />
          </>)}
        </>} />

      <MobileTotalBar total={grandTotal} label={isEdit ? "الإجمالي بعد التعديل" : undefined} onSave={() => saveAs("open")} busy={busy} />

      <Dialog open={confirmEditOpen} onOpenChange={setConfirmEditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>تعديل مصاريف فاتورة الشراء</DialogTitle>
            <DialogDescription>
              تعديل مصاريف الشحن سيؤثر على تكلفة {affectedBatches} دفعة وعلى حسابات الربح للمبيعات المستقبلية فقط.
              <br />
              الفواتير السابقة لن تتأثر. هل تريد المتابعة؟
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmEditOpen(false)}>إلغاء</Button>
            <Button onClick={() => { setConfirmEditOpen(false); submitEdit(true); }}>متابعة الحفظ</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={supplierDlg} onOpenChange={setSupplierDlg}>

        <DialogContent>
          <DialogHeader><DialogTitle>إضافة مورد جديد</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div>
              <FieldTitle required>اسم الشركة</FieldTitle>
              <Input value={newSup.name} onChange={(e) => setNewSup({ ...newSup, name: e.target.value })} className="mt-1.5" />
            </div>
            <div>
              <FieldTitle>اسم المسؤول</FieldTitle>
              <Input value={newSup.contact_person} onChange={(e) => setNewSup({ ...newSup, contact_person: e.target.value })} className="mt-1.5" />
            </div>
            <div>
              <FieldTitle>التليفون</FieldTitle>
              <Input dir="ltr" className="text-right" value={newSup.phone} onChange={(e) => setNewSup({ ...newSup, phone: e.target.value })} />
            </div>
            <div>
              <FieldTitle>العنوان</FieldTitle>
              <Input value={newSup.address} onChange={(e) => setNewSup({ ...newSup, address: e.target.value })} className="mt-1.5" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSupplierDlg(false)} disabled={savingSup}>إلغاء</Button>
            <Button onClick={createSupplier} disabled={savingSup}>{savingSup ? "جاري الحفظ..." : "إضافة"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </BranchLayout>
  );
}

function Metric({ label, value, hint, className, highlight }: { label: string; value: string; hint?: string; className?: string; highlight?: boolean }) {
  return (
    <div className={cn("rounded-lg border px-2.5 py-1.5 min-w-0", highlight ? "border-primary/40 bg-primary/5" : "border-border bg-surface-2/50")}>
      <div className="text-[10px] text-muted-foreground leading-tight mb-0.5">{label}</div>
      <div className={cn("text-xs whitespace-nowrap overflow-hidden text-ellipsis font-semibold", className)}>{value}</div>
      {hint && <div className="text-[10px] text-muted-foreground whitespace-nowrap">{hint}</div>}
    </div>
  );
}
