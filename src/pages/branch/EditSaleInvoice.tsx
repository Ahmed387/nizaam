import { confirmLeave } from "@/lib/leaveGuard";
import { useUnsavedChanges, useDirtySnapshot } from "@/hooks/useUnsavedChanges";
import { getContactsByIds } from "@/lib/contactLookup";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { BranchLayout } from "@/components/layout/Layouts";
import { useFormDraft } from "@/hooks/useFormDraft";
import { DraftRestoreBar } from "@/components/DraftRestoreBar";
import {
  AmountModeSwitch, EditDocBanner, EditModeChip, EditSaveSection, FieldLabel, InvoiceLayout, LineNumberInput, MobileTotalBar, Panel, SumRow,
  SumSection, TotalBand, afterTyping,
} from "@/components/invoice/InvoiceScreen";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/fetchAll";
import { toast } from "sonner";
import { formatDateTime, formatEGP } from "@/lib/format";
import { belowCostLines, netUnit } from "@/lib/sellBelowCost";
import { Trash2, Plus, Minus, Loader2, AlertTriangle, Search, Package, Camera, ScanLine } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { StagedPaymentsPanel } from "@/components/StagedPaymentsPanel";
import { InvoiceDateInput } from "@/components/InvoiceDateInput";
import { useAuth } from "@/contexts/AuthContext";
import { StagedOp, applyStagedPayments, stagedOpLabel, stagedPaidDelta } from "@/lib/stagedPayments";
import { computeInvoiceTotals } from "@/lib/invoiceCalc";
import { useDocEditQuestions } from "@/components/docEdit/DocEditQuestions";
import { docEditMode } from "@/lib/docEditAccess";
import { activeReturnsOf, chainSteps, excessAfterEdit, returnEditEffect, submitDocumentEdit, submitMessage } from "@/lib/documentEdit";
import { CustomerSelect } from "@/components/CustomerSelect";
import { CurrentBalance, useAccountNet } from "@/components/contact/CurrentBalance";
import { LockedRecipientInput } from "@/components/LockedRecipient";
import { saveDocAnnotations } from "@/lib/docAnnotations";
import { filterProductsBySearch } from "@/lib/search";
import { isTyping, moveIndex, saleShortcut } from "@/lib/saleShortcuts";
import { canSeeCost } from "@/lib/costVisibility";
import { useCanViewNetProfit, NET_PROFIT_MASK } from "@/lib/netProfitAccess";
import { ColorChip } from "@/components/ColorPicker";
import { PackStepper } from "@/components/PackUnits";
import { BarcodeCameraScanner } from "@/components/BarcodeCameraScanner";
import { exportToExcel } from "@/lib/export";
import { addProductLine, availableForEdit, discountInputFor, lineDiscountValue, momentIso, withLineValues, type DiscountMode } from "@/lib/editLines";

type Item = {
  /** the line's own key on the screen — never saved */
  _k: string;
  id?: string;
  product_id: string | null;
  product_name: string;
  quantity: number;
  cost_price: number;
  selling_price: number;
  market_price: number;
  line_discount: number;
  /** «خصم السطر» box, like the new sale: an amount or a % of the line (screen only — `line_discount` is what is saved) */
  discount_mode: DiscountMode;
  discount_input: number;
  brand?: string | null;
  model?: string | null;
  color?: string | null;
  product_type?: string | null;
  capacity?: string | null;
  size?: string | null;
};

type Snapshot = {
  customerId: string | null;
  customerName: string;
  vatRate: number;
  discountAmount: number;
  invoiceDate: string | null;
  notes: string;
  items: Array<{ product_id: string | null; product_name: string; quantity: number; selling_price: number; line_discount: number }>;
};

const newKey = () => (globalThis.crypto?.randomUUID?.() ?? `k${Date.now()}${Math.random().toString(36).slice(2)}`);
/** a saved line or a line of an older draft → a line of this screen */
const asLine = (it: any): Item => ({
  ...it,
  _k: it._k ?? it.id ?? newKey(),
  quantity: Number(it.quantity ?? 0),
  cost_price: Number(it.cost_price ?? 0),
  selling_price: Number(it.selling_price ?? 0),
  market_price: Number(it.market_price ?? 0),
  line_discount: Number(it.line_discount ?? 0),
  discount_mode: it.discount_mode === "percent" ? "percent" : "amount",
  discount_input: it.discount_input != null ? Number(it.discount_input) : Number(it.line_discount ?? 0),
});
/** what goes to edit_invoice: the saved fields of a line, nothing of the screen */
const toSaved = ({ _k, discount_mode, discount_input, ...rest }: Item) => rest;

/**
 * Editing a sale invoice (owner 2026-12-12 «تعديل فاتورة البيع عاوزها زي عمل فاتورة البيع نفس كل حاجة ومنسقة»):
 * the screen of «فاتورة بيع جديدة» — customer and date, ONE search over every product of the branch (any words, any
 * order) with its results under it, the same lines table, the notes — and on the left الحساب · الإجمالي · الدفع ·
 * الحفظ. What it saves did not change: the lines and the date through the owner's door (0141), payments staged until
 * «حفظ التعديلات», the notes as text.
 */
export default function EditSaleInvoice() {
  const { id: branchId, invoiceId } = useParams<{ id: string; invoiceId: string }>();
  const nav = useNavigate();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [invoice, setInvoice] = useState<any>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [customers, setCustomers] = useState<{ id: string; name: string }[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [payments, setPayments] = useState<any[]>([]);
  const [paymentPlan, setPaymentPlan] = useState<any>(null);
  const [planTxs, setPlanTxs] = useState<any[]>([]);
  const [stagedOps, setStagedOps] = useState<StagedOp[]>([]);
  const [notes, setNotes] = useState("");

  const [vatRate, setVatRate] = useState<number>(0);
  const lastVatRef = useRef(14);
  const [discountAmount, setDiscountAmount] = useState<number>(0);
  const [discountType, setDiscountType] = useState<"amount" | "percent">("amount");
  const [discountPercent, setDiscountPercent] = useState<number>(0);
  const [invoiceDate, setInvoiceDate] = useState<string>("");

  // the search and the lines, as on the new sale
  const [search, setSearch] = useState("");
  const [hitIdx, setHitIdx] = useState(0);
  const [selKey, setSelKey] = useState<string | null>(null);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [scannerMode, setScannerMode] = useState(false);
  const [scanBuffer, setScanBuffer] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const scannerInputRef = useRef<HTMLInputElement>(null);
  const pendingKeyRef = useRef<string | null>(null);

  // ===== Local autosave (crash / accidental reload safety net) =====
  const draftSnapshot = { items, customerId, vatRate, discountAmount, discountType, discountPercent, invoiceDate, notes };
  const formDraft = useFormDraft<typeof draftSnapshot>(
    "edit-invoice",
    [invoiceId],
    draftSnapshot,
    !loading && !!invoice && !saving,
  );
  const [draftDismissed, setDraftDismissed] = useState(false);
  // «هل تريد مغادرة الصفحة؟» (owner 2026-12-05): the invoice opens filled in — it asks only once something changed
  const invoiceChanged = useDirtySnapshot(draftSnapshot, !loading && !!invoice);
  const { markClean } = useUnsavedChanges(invoiceChanged || stagedOps.length > 0,
    "لديك تعديلات على الفاتورة لم تُحفظ. هل تريد المغادرة وفقدان التعديلات؟");
  const restoreDraft = () => {
    const d = formDraft.draft?.data;
    if (!d) return;
    setItems((d.items ?? []).map(asLine));
    setCustomerId(d.customerId ?? null);
    setVatRate(d.vatRate ?? 0);
    setDiscountAmount(d.discountAmount ?? 0);
    setDiscountType(d.discountType ?? "amount");
    setDiscountPercent(d.discountPercent ?? 0);
    if (d.invoiceDate) setInvoiceDate(d.invoiceDate);
    if (typeof d.notes === "string") setNotes(d.notes);
    setDraftDismissed(true);
    formDraft.dismiss();
  };
  const { isOwner, isAdmin, hasRole, canInBranch } = useAuth();
  const showCost = canSeeCost({ isAdmin, hasRole });
  const canViewNetProfit = useCanViewNetProfit();
  const accountNet = useAccountNet(customerId || null, branchId);
  // 0323: «يعدل مباشرة» answers the questions himself, like the owner
  const editDirect = isOwner || docEditMode(canInBranch, "invoice", branchId) === "direct";
  // 0141: the questions before the edit is sent (returns on the invoice / money paid above the new total)
  const { ask, dialog: questionsDialog } = useDocEditQuestions();

  const initialSnapshotRef = useRef<Snapshot | null>(null);
  const initialTotalRef = useRef<number>(0);
  const initialPaidRef = useRef<number>(0);
  type PaySnap = { id: string; amount: number; method: string; kind: "initial" | "plan"; voided: boolean };
  const initialPaymentsRef = useRef<PaySnap[] | null>(null);
  const snapshotPayments = (pays: any[], txs: any[]): PaySnap[] => [
    ...pays.map((p: any) => ({ id: p.id, amount: Number(p.amount || 0), method: p.method || p.payment_method || "", kind: "initial" as const, voided: !!p.voided_at || !!p.reverses_payment_id })),
    ...txs.map((t: any) => ({ id: t.id, amount: Number(t.amount || 0), method: t.method || t.payment_method || "", kind: "plan" as const, voided: !!t.voided_at || !!t.reverses_tx_id })),
  ];

  useEffect(() => {
    if (!invoiceId || !branchId) return;
    (async () => {
      setLoading(true);
      const [{ data: inv }, { data: its }, { data: p }, { data: pays }, { data: plan }] = await Promise.all([
        supabase.from("invoices").select("*").eq("id", invoiceId).maybeSingle(),
        supabase.from("invoice_items").select("*").eq("invoice_id", invoiceId),
        // EVERY product of the branch (a plain read stops at 1,000) — the search below finds any of them
        fetchAllRows<any>(() => supabase
          .from("products")
          .select("id, name, sku, quantity, cost_price, selling_price, market_price, low_stock_alert, min_stock_level, color, brand, model, product_type, capacity, size, pack_size, pack_name, pack_price, archived_at")
          .eq("branch_id", branchId)
          .order("name").order("id")).then((data) => ({ data })),
        supabase.from("invoice_payments").select("*").eq("invoice_id", invoiceId).order("created_at"),
        supabase
          .from("payment_plans")
          .select("*")
          .eq("reference_type", "invoice")
          .eq("reference_id", invoiceId)
          .maybeSingle(),
      ]);

      setInvoice(inv);
      setCustomerId(inv?.contact_id ?? null);
      setProducts(p ?? []);
      setPayments(pays ?? []);
      setPaymentPlan(plan ?? null);
      setVatRate(Number(inv?.vat_rate ?? 0));
      if (Number(inv?.vat_rate ?? 0) > 0) lastVatRef.current = Number(inv?.vat_rate);
      setDiscountAmount(Number(inv?.discount_amount ?? 0));
      setInvoiceDate(inv?.invoice_date ?? inv?.created_at ?? "");
      setNotes(inv?.notes ?? "");

      let loadedTx: any[] = [];
      if (plan?.id) {
        const { data: tx } = await supabase.from("payment_transactions").select("*").eq("payment_plan_id", plan.id).order("created_at");
        loadedTx = tx ?? [];
        setPlanTxs(loadedTx);
      }
      initialPaymentsRef.current = snapshotPayments(pays ?? [], loadedTx);
      const initialPaidFromInv = (pays ?? [])
        .filter((p: any) => !p.voided_at && !p.reverses_payment_id)
        .reduce((s: number, p: any) => s + Number(p.amount || 0), 0);
      const initialPaidFromPlan = plan ? Number(plan.paid_amount ?? 0) : 0;
      initialPaidRef.current = Math.max(initialPaidFromInv, initialPaidFromPlan);
      initialTotalRef.current = Number(inv?.total ?? 0);

      const byId = new Map((p ?? []).map((x: any) => [x.id, x]));
      const loadedItems: Item[] = (its ?? []).map((it: any) => {
        const prod: any = it.product_id ? byId.get(it.product_id) : null;
        return asLine({
          id: it.id,
          product_id: it.product_id,
          product_name: it.product_name,
          quantity: it.quantity,
          cost_price: it.cost_price,
          selling_price: it.selling_price,
          market_price: it.market_price,
          line_discount: it.line_discount,
          color: prod?.color ?? null, brand: prod?.brand ?? null, model: prod?.model ?? null,
        });
      });
      setItems(loadedItems);

      const custRow = inv?.contact_id ? (await getContactsByIds(branchId, [inv.contact_id]))[0] : null;
      if (custRow) setCustomers([{ id: custRow.id, name: custRow.name }]);
      const custName = custRow?.name ?? "عميل نقدي";
      initialSnapshotRef.current = {
        customerId: inv?.contact_id ?? null,
        customerName: custName,
        vatRate: Number(inv?.vat_rate ?? 0),
        discountAmount: Number(inv?.discount_amount ?? 0),
        invoiceDate: inv?.invoice_date ?? inv?.created_at ?? null,
        notes: inv?.notes ?? "",
        items: loadedItems.map((it) => ({
          product_id: it.product_id,
          product_name: it.product_name,
          quantity: it.quantity,
          selling_price: it.selling_price,
          line_discount: it.line_discount,
        })),
      };
      setLoading(false);
    })();
  }, [invoiceId, branchId]);

  const reloadPayments = async () => {
    if (!invoiceId) return;
    const [{ data: pays }, { data: plan }] = await Promise.all([
      supabase.from("invoice_payments").select("*").eq("invoice_id", invoiceId).order("created_at"),
      supabase
        .from("payment_plans")
        .select("*")
        .eq("reference_type", "invoice")
        .eq("reference_id", invoiceId)
        .maybeSingle(),
    ]);
    setPayments(pays ?? []);
    setPaymentPlan(plan ?? null);
    if (plan?.id) {
      const { data: tx } = await supabase.from("payment_transactions").select("*").eq("payment_plan_id", plan.id).order("created_at");
      setPlanTxs(tx ?? []);
    } else {
      setPlanTxs([]);
    }
  };

  // Realtime: keep summary paid/remaining in sync with any payment edits
  useEffect(() => {
    if (!invoiceId) return;
    const ch = supabase
      .channel(`edit-inv-sum-${invoiceId}-${Date.now()}`)
      .on("postgres_changes" as any, { event: "*", schema: "public", table: "invoice_payments", filter: `invoice_id=eq.${invoiceId}` }, () => reloadPayments());
    if (paymentPlan?.id) {
      ch.on("postgres_changes" as any, { event: "*", schema: "public", table: "payment_transactions", filter: `payment_plan_id=eq.${paymentPlan.id}` }, () => reloadPayments());
      ch.on("postgres_changes" as any, { event: "*", schema: "public", table: "payment_plans", filter: `id=eq.${paymentPlan.id}` }, () => reloadPayments());
    }
    ch.subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [invoiceId, paymentPlan?.id]);

  // ===== the lines (same flow as the new sale: search → Enter → الكمية → Enter → السعر → Enter → back to the search) =====
  const productOf = (pid: string | null) => (pid ? products.find((x: any) => x.id === pid) : undefined);
  /** what this invoice held of each product when it was opened — saving gives it back to the store first */
  const heldQty = useMemo(() => {
    const m: Record<string, number> = {};
    for (const it of initialSnapshotRef.current?.items ?? []) if (it.product_id) m[it.product_id] = (m[it.product_id] ?? 0) + Number(it.quantity || 0);
    return m;
  }, [loading]); // the snapshot is set once, when the invoice is read
  const availOf = (pid: string | null) => (pid ? availableForEdit(Number(productOf(pid)?.quantity ?? 0), heldQty[pid] ?? 0) : 0);

  const filtered = useMemo(
    () => filterProductsBySearch(products.filter((x: any) => !x.archived_at) as any[], search).slice(0, 50),
    [products, search],
  );
  useEffect(() => { setHitIdx(0); }, [search]);

  const patchLine = (k: string, patch: Partial<Item>) => setItems((arr) => arr.map((it) => (it._k === k ? { ...it, ...patch } : it)));
  const updateQty = (k: string, q: number) => {
    if (q <= 0) { setItems((arr) => arr.filter((it) => it._k !== k)); return; }
    setItems((arr) => arr.map((it) => (it._k === k ? withLineValues(it, { quantity: q }) : it)));
  };
  const updatePrice = (k: string, price: number) => setItems((arr) => arr.map((it) => (it._k === k ? withLineValues(it, { selling_price: Math.max(0, price) }) : it)));
  const setDiscountInput = (k: string, v: number) => setItems((arr) => arr.map((it) => (it._k === k
    ? { ...it, discount_input: Math.max(0, v), line_discount: lineDiscountValue(it.quantity, it.selling_price, it.discount_mode, v) } : it)));
  const setLineDiscountMode = (k: string, mode: DiscountMode) => setItems((arr) => arr.map((it) => (it._k === k
    ? { ...it, discount_mode: mode, discount_input: discountInputFor(it.quantity, it.selling_price, mode, it.line_discount) } : it)));

  const focusLine = (k: string | null, field: "qty" | "price") => {
    if (!k) return;
    const el = document.querySelector<HTMLInputElement>(`[data-line-${field}="${k}"]`);
    if (el) { el.focus(); el.select(); } else searchInputRef.current?.focus();
  };
  const backToSearch = () => { pendingKeyRef.current = null; setTimeout(() => searchInputRef.current?.focus(), 30); };
  const cancelPending = (k: string) => {
    if (pendingKeyRef.current === k) updateQty(k, 0);
    backToSearch();
  };
  const prevLineKey = (k: string) => {
    const i = items.findIndex((x) => x._k === k);
    return i > 0 ? items[i - 1]._k : null;
  };

  const addItem = (p: any) => {
    const res = addProductLine(items, p.id, () => asLine({
      product_id: p.id,
      product_name: p.name,
      quantity: 1,
      cost_price: Number(p.cost_price ?? 0),
      selling_price: Number(p.selling_price ?? 0),
      market_price: Number(p.market_price ?? 0),
      line_discount: 0,
      brand: p.brand ?? null, model: p.model ?? null, color: p.color ?? null,
      product_type: p.product_type ?? null, capacity: p.capacity ?? null, size: p.size ?? null,
    }));
    setItems(res.lines);
    // like the new sale: a warning when the store does not hold that many (this invoice's own pieces count as held)
    const nowQty = res.lines.find((l) => l._k === res.key)?.quantity ?? 1;
    if (nowQty > availOf(p.id)) toast.warning(`«${p.name}» غير موجود بالكمية هذه في المخزن — سيتم بيع بالسالب`);
    setSearch("");
    setSelKey(res.key);
    setExpandedKey(res.key);
    pendingKeyRef.current = res.added ? res.key : null;
    if (!scannerMode) setTimeout(() => focusLine(res.key, "qty"), 80);
  };
  const addFromSearch = () => {
    const term = search.trim();
    if (!term) return;
    const exact = products.find((x: any) => !x.archived_at && x.sku && String(x.sku).toLowerCase() === term.toLowerCase());
    const pick = exact ?? filtered[Math.min(hitIdx, filtered.length - 1)];
    if (!pick) { toast.error(`لا يوجد صنف بـ «${term}»`); return; }
    addItem(pick);
  };
  const handleScan = (code: string) => {
    const trimmed = code.trim();
    if (!trimmed) return;
    const found = products.find((x: any) => !x.archived_at && (x.sku === trimmed || String(x.sku ?? "").toLowerCase() === trimmed.toLowerCase()));
    if (!found) { toast.error(`الكود ${trimmed} غير موجود`); return; }
    addItem(found);
  };
  useEffect(() => {
    if (!scannerMode) return;
    const focus = () => {
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      scannerInputRef.current?.focus();
    };
    focus();
    const t = setInterval(focus, 500);
    return () => clearInterval(t);
  }, [scannerMode]);

  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setHitIdx((i) => moveIndex(i, 1, filtered.length)); }
    else if (e.key === "ArrowUp" && !search && items.length) { e.preventDefault(); focusLine(items[items.length - 1]._k, "qty"); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHitIdx((i) => moveIndex(i, -1, filtered.length)); }
    else if (e.key === "Enter") { e.preventDefault(); addFromSearch(); }
    else if (e.key === "Escape") { e.preventDefault(); if (search) setSearch(""); else (e.target as HTMLInputElement).blur(); }
  };

  // Unified totals via shared helper — see src/lib/invoiceCalc.ts
  const _totals = computeInvoiceTotals(
    items,
    discountType === "percent" ? (Number(discountPercent) || 0) : (Number(discountAmount) || 0),
    discountType,
    Number(vatRate) || 0
  );
  const subtotal = _totals.grossSubtotal;
  const lineDiscounts = _totals.lineDiscounts;
  const invDiscount = _totals.invoiceDiscount;
  const netAfterDiscount = _totals.netAfterDiscount;
  const vatAmount = _totals.taxAmount;
  const total = _totals.total;
  const totalCost = items.reduce((s, i) => s + Number(i.quantity || 0) * Number(i.cost_price || 0), 0);
  const totalProfit = netAfterDiscount - totalCost;
  const profitPct = totalCost > 0 ? (totalProfit / totalCost) * 100 : 0;
  const lossItems = items.filter((i) => i.cost_price > 0 && (i.quantity * i.selling_price - i.line_discount) / Math.max(1, i.quantity) < i.cost_price);

  // Live paid & remaining (based on active payments/tx)
  const activeInitial = payments.filter((p: any) => !p.voided_at && !p.reverses_payment_id);
  const activeTx = planTxs.filter((t: any) => !t.voided_at && !t.reverses_tx_id);
  const paidTotal =
    activeInitial.reduce((s, p) => s + Number(p.amount || 0), 0) +
    activeTx.reduce((s, t) => s + Number(t.amount || 0), 0);
  // Preview values include not-yet-committed staged payment ops
  const paidPreview = paidTotal + stagedPaidDelta(stagedOps);
  const remaining = total - paidPreview;

  const buildDiff = (): string[] => {
    const snap = initialSnapshotRef.current;
    if (!snap) return [];
    const changes: string[] = [];

    // Customer
    const newCustName = customers.find((x) => x.id === customerId)?.name ?? "عميل نقدي";
    if ((snap.customerId ?? null) !== (customerId ?? null)) {
      changes.push(`العميل: من «${snap.customerName}» إلى «${newCustName}»`);
    }

    // Items diff — match by product_id when possible, else by index/name
    const oldByKey = new Map<string, typeof snap.items[number]>();
    snap.items.forEach((it, i) => {
      const key = it.product_id ?? `__idx_${i}_${it.product_name}`;
      oldByKey.set(key, it);
    });
    const newByKey = new Map<string, Item>();
    items.forEach((it, i) => {
      const key = it.product_id ?? `__new_${i}_${it.product_name}`;
      newByKey.set(key, it);
    });

    // Removed
    oldByKey.forEach((oldIt, key) => {
      if (!newByKey.has(key)) {
        changes.push(`❌ تم حذف البند: ${oldIt.product_name} (كان بكمية ${oldIt.quantity})`);
      }
    });
    // Added
    newByKey.forEach((newIt, key) => {
      if (!oldByKey.has(key)) {
        changes.push(`➕ تمت إضافة بند جديد: ${newIt.product_name} (كمية ${newIt.quantity} بسعر ${formatEGP(newIt.selling_price)})`);
      }
    });
    // Modified
    newByKey.forEach((newIt, key) => {
      const oldIt = oldByKey.get(key);
      if (!oldIt) return;
      const parts: string[] = [];
      if (Number(oldIt.quantity) !== Number(newIt.quantity)) {
        parts.push(`الكمية: من ${oldIt.quantity} إلى ${newIt.quantity}`);
      }
      if (Number(oldIt.selling_price) !== Number(newIt.selling_price)) {
        parts.push(`سعر البيع: من ${formatEGP(oldIt.selling_price)} إلى ${formatEGP(newIt.selling_price)}`);
      }
      if (Math.abs(Number(oldIt.line_discount) - Number(newIt.line_discount)) > 0.005) {
        parts.push(`خصم البند: من ${formatEGP(oldIt.line_discount)} إلى ${formatEGP(newIt.line_discount)}`);
      }
      if (oldIt.product_name !== newIt.product_name && !newIt.product_id) {
        parts.push(`الاسم: من «${oldIt.product_name}» إلى «${newIt.product_name}»`);
      }
      if (parts.length) changes.push(`✏️ تعديل بند «${newIt.product_name}» — ${parts.join(" • ")}`);
    });

    // VAT diff
    if (Number(snap.vatRate || 0) !== Number(vatRate || 0)) {
      changes.push(`🧾 نسبة الضريبة: من ${snap.vatRate || 0}% إلى ${vatRate || 0}%`);
    }

    // Invoice discount diff
    if (Math.abs(Number(snap.discountAmount || 0) - invDiscount) > 0.01) {
      changes.push(`🏷️ خصم الفاتورة: من ${formatEGP(snap.discountAmount || 0)} إلى ${formatEGP(invDiscount)}`);
    }

    // Invoice date/time diff
    const oldDateIso = momentIso(snap.invoiceDate);
    const newDateIso = momentIso(invoiceDate);
    if (oldDateIso !== newDateIso) {
      changes.push(`🗓️ تاريخ ووقت الفاتورة: من ${formatDateTime(snap.invoiceDate)} إلى ${formatDateTime(newDateIso)}`);
    }

    // Notes (text only)
    if ((snap.notes ?? "").trim() !== notes.trim()) {
      changes.push(`📝 الملاحظات: من «${(snap.notes ?? "").trim() || "—"}» إلى «${notes.trim() || "—"}»`);
    }

    // Totals diff — use unified helper so snapshot math matches live math exactly
    const oldTotals = computeInvoiceTotals(
      snap.items,
      Number(snap.discountAmount || 0),
      "amount",
      Number(snap.vatRate) || 0
    );
    const oldTotal = oldTotals.total;

    if (Math.abs(oldTotal - total) > 0.01) {
      const delta = total - oldTotal;
      const deltaLabel = delta > 0 ? `بزيادة ${formatEGP(Math.abs(delta))}` : `بنقص ${formatEGP(Math.abs(delta))}`;
      changes.push(`💰 إجمالي الفاتورة: من ${formatEGP(oldTotal)} إلى ${formatEGP(total)} (${deltaLabel})`);
    }

    // Payments diff (against initial snapshot at load)
    const oldPays = initialPaymentsRef.current ?? [];
    const curPays = snapshotPayments(payments, planTxs);
    const oldMap = new Map(oldPays.map((p) => [p.id, p]));
    const curMap = new Map(curPays.map((p) => [p.id, p]));
    const methodLabel = (m: string) => ({ cash: "نقدي", credit: "آجل", bank: "تحويل بنكي", instapay: "إنستاباي" } as any)[m] || m || "-";
    curMap.forEach((cp, id) => {
      const op = oldMap.get(id);
      if (!op) {
        if (!cp.voided) changes.push(`💳 تمت إضافة دفعة جديدة بمبلغ ${formatEGP(cp.amount)} (${methodLabel(cp.method)})`);
        return;
      }
      if (op.voided !== cp.voided) {
        changes.push(cp.voided
          ? `🚫 تم إلغاء دفعة بمبلغ ${formatEGP(op.amount)} (${methodLabel(op.method)})`
          : `♻️ تم إعادة تفعيل دفعة بمبلغ ${formatEGP(cp.amount)}`);
      } else if (!cp.voided) {
        if (Math.abs(op.amount - cp.amount) > 0.01) changes.push(`💳 تعديل مبلغ الدفعة: من ${formatEGP(op.amount)} إلى ${formatEGP(cp.amount)}`);
        if (op.method !== cp.method) changes.push(`💳 تعديل طريقة الدفع: من ${methodLabel(op.method)} إلى ${methodLabel(cp.method)}`);
      }
    });
    oldMap.forEach((op, id) => {
      if (!curMap.has(id)) {
        changes.push(`🗑️ تم حذف دفعة بمبلغ ${formatEGP(op.amount)} (${methodLabel(op.method)})`);
      }
    });

    return changes;
  };

  const hasInvoiceLevelChanges = (): boolean => {
    const snap = initialSnapshotRef.current;
    if (!snap) return false;
    if ((snap.customerId ?? null) !== (customerId ?? null)) return true;
    if (Number(snap.vatRate || 0) !== Number(vatRate || 0)) return true;
    if (Math.abs(Number(snap.discountAmount || 0) - invDiscount) > 0.01) return true;
    if (snap.items.length !== items.length) return true;
    for (let i = 0; i < items.length; i++) {
      const a = snap.items[i], b = items[i];
      if (!a) return true;
      if ((a.product_id ?? null) !== (b.product_id ?? null)) return true;
      if (Number(a.quantity) !== Number(b.quantity)) return true;
      if (Number(a.selling_price) !== Number(b.selling_price)) return true;
      if (Math.abs(Number(a.line_discount) - Number(b.line_discount)) > 0.005) return true;
      if (a.product_name !== b.product_name) return true;
    }
    return false;
  };

  const notesChanged = () => (initialSnapshotRef.current?.notes ?? "").trim() !== notes.trim();
  /** the notes are text only (set_document_annotations) — saved with the edit, the recipient stays as it is */
  const saveNotes = async () => {
    if (!notesChanged()) return;
    await saveDocAnnotations("invoice", invoiceId!, invoice?.recipient_name ?? "", notes.trim());
  };

  const save = async () => {
    const clean = items.filter((it) => it.product_name.trim() && it.quantity > 0);
    if (clean.length === 0) {
      toast.error("يجب أن يكون هناك منتج واحد على الأقل");
      return;
    }
    const diff = buildDiff();
    // Include staged payment ops as changes
    const stagedLabels = stagedOps.map((op) => stagedOpLabel(op));
    // 0303: the owner reads, on the request, every line that goes under its purchase price (he gets a notification too)
    const belowNotes = diff.length ? belowCostLines(clean).map((l) => `تحت سعر الشراء: «${l.product_name}» بـ ${formatEGP(netUnit(l))} وسعر شرائه ${formatEGP(l.cost_price)}`) : [];
    const fullDiff = [...diff, ...stagedLabels, ...belowNotes];
    if (diff.length === 0 && stagedLabels.length === 0) {
      toast.info("لم يتم تعديل أي بيانات");
      return;
    }

    setSaving(true);
    // 1) Apply staged payment ops FIRST (each RPC is transactional + logged)
    if (stagedOps.length > 0) {
      const res = await applyStagedPayments(stagedOps, invoiceId!);
      if (res.ok !== true) {
        setSaving(false);
        toast.error(`فشل حفظ الدفعات: ${(res as { message: string }).message}`);
        return;
      }
      setStagedOps([]);
    }

    // 2+3) The lines and the date go through the owner's door in ONE edit (0141): the owner's runs now, anybody
    // else's becomes «طلب موافقة» with the «قبل ← بعد» lines above.
    const snap = initialSnapshotRef.current;
    const oldIso = momentIso(snap?.invoiceDate);
    const newIso = momentIso(invoiceDate);
    const linesChanged = hasInvoiceLevelChanges();
    const steps = [
      linesChanged && { rpc: "edit_invoice" as const, args: { _invoice_id: invoiceId, _customer_id: customerId, _items: clean.map(toSaved), _vat_rate: Number(vatRate) || 0, _discount_amount: invDiscount } },
      oldIso !== newIso && !!newIso && { rpc: "update_invoice_date_sovereign" as const, args: { p_invoice_id: invoiceId, p_new_date: newIso, p_reason: "تعديل تاريخ الفاتورة من شاشة تعديل فاتورة البيع" } },
    ];
    if (steps.some(Boolean)) {
      let retIds: string[] = [];
      let answers: Awaited<ReturnType<typeof ask>> = {};
      if (linesChanged) {
        const rets = await activeReturnsOf("sale", invoiceId!);
        retIds = rets.ids;
        const oldQ: Record<string, number> = {}; const newQ: Record<string, number> = {}; const names: Record<string, string> = {};
        for (const it of snap?.items ?? []) if (it.product_id) { oldQ[it.product_id] = (oldQ[it.product_id] ?? 0) + Number(it.quantity); names[it.product_id] = it.product_name; }
        for (const it of clean) if (it.product_id) { newQ[it.product_id] = (newQ[it.product_id] ?? 0) + Number(it.quantity); names[it.product_id] = it.product_name; }
        const effects = returnEditEffect("sale",
          Object.keys(rets.qtyByProduct).map((pid) => ({ name: names[pid] ?? "صنف", oldQty: oldQ[pid] ?? 0, newQty: newQ[pid] ?? 0, returnedQty: rets.qtyByProduct[pid] })),
          { newTotal: total, paid: paidPreview, returned: rets.value });
        const excess = customerId ? excessAfterEdit(total, paidPreview) : 0;
        const lastMethod = [...payments].reverse().find((x: any) => !x.voided_at)?.payment_method ?? "cash";
        const a = await ask({
          // a request carries the return ids — the owner answers on «طلبات الموافقة»
          returns: editDirect && rets.ids.length ? { numbers: rets.numbers, effects,
            onEditReturn: () => nav(`/branch/${branchId}/sale-returns/new?edit=${rets.ids[0]}`) } : undefined,
          excess: excess > 0 ? { amount: excess, defaultMethod: lastMethod } : undefined,
        });
        if (!a) { setSaving(false); return; }
        answers = a;
      }
      const payload = chainSteps(steps, {
        diff: fullDiff,
        ...(retIds.length ? { return_ids: retIds } : {}),
        ...(answers.returnAction ? { return_action: answers.returnAction } : {}),
        ...(answers.excess?.action === "refund" ? { excess: answers.excess } : {}),
      })!;
      try {
        const label = `فاتورة ${invoice?.invoice_number ?? ""}`.trim();
        const res = await submitDocumentEdit({ entity: "invoice", entityId: invoiceId!, label, payload });
        if (res.mode === "requested") {
          await saveNotes().catch((e) => toast.error(e?.message ?? "تعذر حفظ الملاحظات"));
          setSaving(false);
          formDraft.clear(); markClean();
          toast.success(submitMessage(res, label));
          setTimeout(() => nav(`/branch/${branchId}/sales/${invoiceId}`), 400);
          return;
        }
      } catch (e: any) {
        setSaving(false);
        toast.error(e?.message ?? "تعذر حفظ التعديل");
        return;
      }
    }
    try { await saveNotes(); } catch (e: any) { toast.error(e?.message ?? "تعذر حفظ الملاحظات"); }
    setSaving(false);
    formDraft.clear(); markClean();

    const willBeFullyPaid = isFullyPaidTransition();
    showDiffToast(fullDiff, willBeFullyPaid);
    setTimeout(() => nav(`/branch/${branchId}/sales/${invoiceId}`), 400);
  };


  const isFullyPaidTransition = () => {
    const wasFullyPaid = initialPaidRef.current >= initialTotalRef.current - 0.01 && initialTotalRef.current > 0;
    const isFullyPaidNow = paidPreview >= total - 0.01 && total > 0;
    return !wasFullyPaid && isFullyPaidNow;
  };


  const showDiffToast = (diff: string[], fullyPaid: boolean) => {
    toast.custom(
      (t) => (
        <div
          dir="rtl"
          className={`w-[380px] max-w-[92vw] rounded-xl border-2 bg-background shadow-2xl overflow-hidden ${
            fullyPaid ? "border-success/50" : "border-primary/40"
          }`}
        >
          <div
            className={`flex items-center justify-between gap-2 px-4 py-3 ${
              fullyPaid ? "bg-success text-success-foreground" : "bg-primary text-primary-foreground"
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className={`inline-flex w-8 h-8 items-center justify-center rounded-full text-base font-extrabold shrink-0 ${
                fullyPaid ? "bg-success-foreground/20" : "bg-primary-foreground/20"
              }`}>
                {fullyPaid ? "🎉" : "✓"}
              </span>
              <div className="min-w-0">
                <div className="font-extrabold text-sm truncate">
                  {fullyPaid
                    ? `تم سداد الفاتورة ${invoice?.invoice_number ?? ""} بالكامل`
                    : `تم تعديل الفاتورة ${invoice?.invoice_number ?? ""}`}
                </div>
                <div className="text-[11px] opacity-90 font-semibold">
                  {fullyPaid
                    ? `إجمالي ${formatEGP(total)} — ${diff.length} تغيير محفوظ`
                    : `${diff.length} تغيير محفوظ`}
                </div>
              </div>
            </div>
            <button
              onClick={() => toast.dismiss(t)}
              className={`text-lg font-bold px-1 ${
                fullyPaid ? "text-success-foreground/80 hover:text-success-foreground" : "text-primary-foreground/80 hover:text-primary-foreground"
              }`}
              aria-label="إغلاق"
            >
              ×
            </button>
          </div>
          <div className="max-h-64 overflow-y-auto p-3 space-y-1.5 text-xs">
            {diff.map((line, i) => (
              <div
                key={i}
                className={`border-r-4 rounded pr-2 pl-2 py-1.5 font-semibold leading-relaxed bg-muted/40 ${
                  fullyPaid ? "border-success/60" : "border-primary/50"
                }`}
              >
                {line}
              </div>
            ))}
          </div>
        </div>
      ),
      { duration: 12000 }
    );
  };

  const exportLines = () => {
    if (!items.length) { toast.error("لا توجد أصناف"); return; }
    exportToExcel(`تعديل فاتورة ${invoice?.invoice_number ?? ""}`.trim(), [{ name: "الأصناف", rows: items.map((i, n) => ({
      "#": n + 1, "الصنف": i.product_name, "الكمية": i.quantity, "السعر": i.selling_price,
      "خصم السطر": i.line_discount, "الإجمالي": Math.max(0, i.quantity * i.selling_price - i.line_discount),
    })) }]);
  };

  const goBack = async () => { if (await confirmLeave()) nav(`/branch/${branchId}/sales/${invoiceId}`); };

  // the keyboard of the new sale: F2 search · F4 customer · F3 / F6 quantity / price · F7 discount · F8 remove · F9 save
  const shortcutRef = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcutRef.current = (e: KeyboardEvent) => {
    if (confirmOpen || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
    const action = saleShortcut(e, isTyping(document.activeElement));
    if (!action) return;
    const lastKey = selKey ?? items[items.length - 1]?._k ?? null;
    switch (action) {
      case "search": e.preventDefault(); searchInputRef.current?.focus(); searchInputRef.current?.select(); return;
      case "customer": e.preventDefault(); (document.querySelector("#edit-customer [role=combobox]") as HTMLElement | null)?.click(); return;
      case "qty": e.preventDefault(); focusLine(lastKey, "qty"); return;
      case "price": e.preventDefault(); focusLine(lastKey, "price"); return;
      case "discount": e.preventDefault(); (document.getElementById("invoice-discount") as HTMLInputElement | null)?.focus(); return;
      case "remove_line": e.preventDefault(); if (lastKey) updateQty(lastKey, 0); return;
      case "remove_last": e.preventDefault(); if (items.length) updateQty(items[items.length - 1]._k, 0); return;
      case "qty_up": case "qty_down": {
        e.preventDefault();
        const line = items.find((x) => x._k === lastKey);
        if (line) updateQty(line._k, Math.max(1, Number(line.quantity || 0) + (action === "qty_up" ? 1 : -1)));
        return;
      }
      case "save": case "save_new": case "save_print": e.preventDefault(); if (!saving) afterTyping(() => setConfirmOpen(true)); return;
      default: return;
    }
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => shortcutRef.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  if (loading) {
    return (
      <BranchLayout>
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
        </div>
      </BranchLayout>
    );
  }

  if (!invoice) {
    return (
      <BranchLayout>
        <div className="text-center py-20 text-muted-foreground">الفاتورة غير موجودة</div>
      </BranchLayout>
    );
  }

  const liveDiff = [...buildDiff(), ...stagedOps.map((op) => stagedOpLabel(op))];
  const originalTotal = Number(invoice?.total ?? 0);
  const totalDelta = total - originalTotal;
  const vatOn = Number(vatRate) > 0;

  return (
    <BranchLayout>
      {questionsDialog}
      <EditDocBanner
        title="تعديل فاتورة بيع"
        number={invoice.invoice_number}
        date={formatDateTime(invoice.invoice_date ?? invoice.created_at)}
        savedTotal={originalTotal}
        note="يُرجع التعديل البضاعة القديمة إلى المخزن ويخصم الجديدة تلقائياً. المدفوعات لا تتغير — إذا قلّ الإجمالي ظهر فائض، وإذا زاد أصبح الفرق متبقياً على العميل."
        extra={<EditModeChip direct={editDirect} owner={isOwner} />}
      />

      {formDraft.draft && !draftDismissed && (
        <DraftRestoreBar
          savedAt={formDraft.draft.savedAt}
          summary={`${formDraft.draft.data.items?.length ?? 0} صنف`}
          onRestore={restoreDraft}
          onDismiss={() => { setDraftDismissed(true); formDraft.clear(); }}
        />
      )}

      <InvoiceLayout
        main={<>
          {/* ============ العميل والتاريخ ============ */}
          <Panel testId="edit-party">
            <div className="grid gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <div id="edit-customer" className="min-w-0">
                <FieldLabel hint="F4">العميل (اختياري)</FieldLabel>
                <CustomerSelect branchId={branchId} value={customerId ?? ""} placeholder="— عميل نقدي (بدون حساب) —"
                  onChange={(id, c) => { setCustomerId(id || null); if (c) setCustomers((prev) => [...prev.filter((x) => x.id !== c.id), { id: c.id, name: c.name }]); }} />
              </div>
              <div className="min-w-0"><InvoiceDateInput value={invoiceDate} onChange={setInvoiceDate} /></div>
            </div>
            {customerId && accountNet && (
              <CurrentBalance className="mt-2" net={accountNet.net} scope={accountNet.scope} testId="edit-balance" />
            )}
          </Panel>

          {/* ============ الأصناف ============ */}
          <Panel testId="sale-lines">
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-success/40 bg-success/15 px-2.5 py-1 text-xs font-bold text-success">
                <Search className="h-3.5 w-3.5" /> منتجات المخزن
              </span>
              <button type="button" onClick={() => setCameraOpen(true)}
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-border bg-background px-2.5 py-1 text-xs hover:bg-muted">
                <Camera className="h-3.5 w-3.5" /> كاميرا
              </button>
              <button type="button" onClick={() => setScannerMode((x) => !x)} aria-pressed={scannerMode}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2.5 py-1 text-xs ${scannerMode ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-muted"}`}>
                <ScanLine className="h-3.5 w-3.5" /> {scannerMode ? "الباركود مُفعّل" : "باركود"}
              </button>
            </div>

            {scannerMode && (
              <div className="mb-2 flex items-center gap-2 rounded-lg border border-primary/20 bg-primary/5 p-2">
                <ScanLine className="h-4 w-4 animate-pulse text-primary" />
                <Input ref={scannerInputRef} value={scanBuffer} onChange={(e) => setScanBuffer(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleScan(scanBuffer); setScanBuffer(""); } }}
                  placeholder="امسح الباركود الآن..." className="h-8 font-mono text-sm" dir="ltr" />
              </div>
            )}

            <div className="relative">
              <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input placeholder="ابحث بالاسم أو الكود (F2) ← Enter ← الكمية ← السعر" value={search}
                onChange={(e) => setSearch(e.target.value)} className="h-10 border-success/50 pr-10"
                ref={searchInputRef} onKeyDown={onSearchKey} data-testid="sale-search" />
            </div>

            {/* search results — every product of the branch, ↓ ↑ and Enter (under the box, never cut) */}
            {search && (
              <div className="mt-1 max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border" data-testid="sale-results">
                {filtered.length === 0 ? (
                  <div className="p-4 text-center text-sm text-muted-foreground">لا توجد منتجات مطابقة</div>
                ) : filtered.map((p: any, n) => {
                  const avail = availOf(p.id);
                  const minLevel = Number(p.min_stock_level ?? p.low_stock_alert ?? 5);
                  const tone = avail <= 0 ? "text-destructive" : avail <= minLevel ? "text-warning" : "text-success";
                  return (
                    <button key={p.id} type="button" data-sale-hit={n} onClick={() => addItem(p)}
                      className={`flex w-full items-center gap-3 px-3 py-2 text-right hover:bg-muted/60 ${n === hitIdx ? "bg-primary/10 ring-1 ring-inset ring-primary" : ""}`}>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold">{p.name}</div>
                        <div className="flex items-center gap-1.5 truncate font-mono text-[11px] text-muted-foreground">
                          <span>{p.sku}</span>{p.color && <ColorChip name={p.color} />}
                          {showCost && Number(p.cost_price) > 0 && <span className="font-sans">· شراء {formatEGP(p.cost_price)}</span>}
                        </div>
                      </div>
                      <span className={`whitespace-nowrap text-xs ${tone}`}>متاح {avail}</span>
                      <span className="whitespace-nowrap text-sm font-bold tabular-nums">{formatEGP(p.selling_price)}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* the lines */}
            {items.length === 0 ? (
              <div className="mt-3 rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                <Package className="mx-auto mb-1 h-8 w-8 opacity-40" /> ابحث عن منتج لإضافته للفاتورة
              </div>
            ) : (<>
              <div className="mt-3 hidden overflow-x-auto rounded-lg border border-border md:block">
                <table className="invoice-lines-table w-full table-fixed border-collapse text-sm" data-no-resize data-testid="sale-lines-table"
                  style={{ ["--lines-min" as string]: showCost ? "724px" : "652px" }}>
                  <colgroup>
                    <col className="w-[30px]" /><col /><col className="w-[56px]" /><col className="w-[80px]" /><col className="w-[88px]" />
                    <col className="w-[116px]" />{showCost && <col className="w-[92px]" />}<col className="w-[100px]" /><col className="w-[36px]" />
                  </colgroup>
                  <thead><tr className="bg-muted/60 text-xs text-muted-foreground">
                    <th className="whitespace-nowrap p-2 text-right font-medium">#</th>
                    <th className="whitespace-nowrap p-2 text-right font-medium">الصنف</th>
                    <th className="whitespace-nowrap p-2 font-medium">المتاح</th>
                    <th className="whitespace-nowrap p-2 font-medium">الكمية</th>
                    <th className="whitespace-nowrap p-2 font-medium">السعر</th>
                    <th className="whitespace-nowrap p-2 font-medium">خصم السطر</th>
                    {showCost && <th className="whitespace-nowrap p-2 font-medium">الربح</th>}
                    <th className="whitespace-nowrap p-2 font-medium">الإجمالي</th>
                    <th />
                  </tr></thead>
                  <tbody>
                    {items.map((i, n) => {
                      const k = i._k;
                      const lineTotal = Math.max(0, i.quantity * i.selling_price - i.line_discount);
                      const isLoss = i.cost_price > 0 && lineTotal / Math.max(1, i.quantity) < i.cost_price;
                      const lineProfit = (i.selling_price - i.cost_price) * i.quantity - i.line_discount;
                      const avail = availOf(i.product_id);
                      return (
                        <tr key={k} onFocusCapture={() => setSelKey(k)} onClick={() => setSelKey(k)}
                          className={`border-t border-border align-middle ${isLoss ? "bg-destructive/5" : ""} ${selKey === k ? "outline outline-1 -outline-offset-1 outline-primary/60" : ""}`}>
                          <td className="p-2 tabular-nums text-muted-foreground">{n + 1}</td>
                          <td className="min-w-0 p-2">
                            <div className="line-clamp-2 font-semibold leading-snug [overflow-wrap:anywhere]" title={i.product_name}>{i.product_name}</div>
                            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                              {i.color && <ColorChip name={i.color} />}
                              {showCost && <span>شراء {formatEGP(i.cost_price)}</span>}
                              {!i.product_id && <span className="font-semibold text-warning">منتج غير مربوط بالمخزن</span>}
                            </div>
                          </td>
                          <td className={`p-2 text-center tabular-nums ${i.product_id && avail < i.quantity ? "text-destructive" : ""}`}>{i.product_id ? avail : "—"}</td>
                          <td className="p-1.5">
                            <LineNumberInput label={`كمية ${i.product_name}`} integer min={1} value={i.quantity} dataKey={{ "data-line-qty": k }}
                              onCommit={(q) => updateQty(k, q)} onEnter={() => focusLine(k, "price")} onEscape={() => cancelPending(k)}
                              onUp={() => focusLine(prevLineKey(k), "qty")} />
                            {i.product_id && (
                              <PackStepper qty={i.quantity} product={productOf(i.product_id)} onChange={(q) => updateQty(k, q)} piecePrice={i.selling_price}
                                onApplyDiscount={(d) => patchLine(k, { discount_mode: "amount", discount_input: d, line_discount: Math.min(d, i.quantity * i.selling_price) })} />
                            )}
                          </td>
                          <td className="p-1.5">
                            <LineNumberInput label={`سعر ${i.product_name}`} step="0.01" value={i.selling_price} dataKey={{ "data-line-price": k }}
                              onCommit={(v) => updatePrice(k, v)} onEnter={backToSearch} onEscape={() => cancelPending(k)}
                              onUp={() => focusLine(prevLineKey(k), "price")} />
                          </td>
                          <td className="p-1.5">
                            <div className="flex items-center gap-1">
                              <Input type="number" min="0" step="0.01" value={i.discount_input || ""} placeholder="0"
                                onChange={(e) => setDiscountInput(k, parseFloat(e.target.value) || 0)} className="h-8 min-w-0 flex-1 px-1 text-center tabular-nums" aria-label={`خصم ${i.product_name}`} />
                              <AmountModeSwitch compact mode={i.discount_mode} onChange={(m) => setLineDiscountMode(k, m)} />
                            </div>
                          </td>
                          {showCost && <td className={`p-1 text-center text-[13px] font-semibold tabular-nums ${lineProfit >= 0 ? "text-success" : "text-destructive"}`}>{formatEGP(lineProfit)}</td>}
                          <td className="p-1 text-center font-bold tabular-nums">{formatEGP(lineTotal)}</td>
                          <td className="p-1 text-center">
                            <button type="button" onClick={() => updateQty(k, 0)} className="p-1 text-destructive" aria-label={`حذف ${i.product_name}`} title="حذف السطر (F8)"><Trash2 className="h-4 w-4" /></button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* phone: one card per line */}
              <div className="mt-3 divide-y divide-border rounded-lg border border-border md:hidden">
                {items.map((i) => {
                  const k = i._k;
                  const lineTotal = Math.max(0, i.quantity * i.selling_price - i.line_discount);
                  const open = expandedKey === k;
                  return (
                    <div key={`m-${k}`} className="p-3">
                      <button type="button" className="flex w-full items-start gap-2 text-right" onClick={() => setExpandedKey(open ? null : k)}>
                        <div className="min-w-0 flex-1">
                          <div className="break-words text-sm font-semibold leading-snug">{i.product_name}</div>
                          <div className="text-xs tabular-nums text-muted-foreground">{i.quantity} × {formatEGP(i.selling_price)}{i.line_discount > 0 ? ` − ${formatEGP(i.line_discount)}` : ""}</div>
                        </div>
                        <div className="text-sm font-bold tabular-nums">{formatEGP(lineTotal)}</div>
                      </button>
                      {open && (
                        <div className="mt-2 grid grid-cols-3 gap-2">
                          <div><div className="mb-0.5 text-[11px] text-muted-foreground">الكمية</div>
                            <div className="flex items-center overflow-hidden rounded-md border border-border">
                              <button type="button" onClick={() => updateQty(k, Math.max(1, Number(i.quantity || 0) - 1))} className="px-2 py-1.5" aria-label="أقل"><Minus className="h-3.5 w-3.5" /></button>
                              <span className="flex-1 text-center tabular-nums">{i.quantity}</span>
                              <button type="button" onClick={() => updateQty(k, Number(i.quantity || 0) + 1)} className="px-2 py-1.5" aria-label="أكثر"><Plus className="h-3.5 w-3.5" /></button>
                            </div>
                          </div>
                          <div><div className="mb-0.5 text-[11px] text-muted-foreground">السعر</div>
                            <LineNumberInput label={`سعر ${i.product_name}`} step="0.01" value={i.selling_price} onCommit={(v) => updatePrice(k, v)} />
                          </div>
                          <div><div className="mb-0.5 text-[11px] text-muted-foreground">خصم</div>
                            <Input type="number" min="0" step="0.01" value={i.discount_input || ""} onChange={(e) => setDiscountInput(k, parseFloat(e.target.value) || 0)} className="h-8 text-center" />
                          </div>
                          <button type="button" onClick={() => updateQty(k, 0)} className="col-span-3 inline-flex items-center gap-1 text-xs text-destructive"><Trash2 className="h-3.5 w-3.5" /> حذف الصنف</button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="mt-1 text-[11px] text-muted-foreground">{items.length} صنف — إجمالي الكمية {items.reduce((s, i) => s + Number(i.quantity || 0), 0)}</div>
            </>)}
          </Panel>

          {/* ============ الملاحظات ============ */}
          <Panel testId="sale-notes">
            <div className="grid gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <div>
                <FieldLabel>ملاحظات الفاتورة (تظهر في المطبوع)</FieldLabel>
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="أي ملاحظات..."
                  rows={1} maxLength={300} className="min-h-9 resize-none text-sm" data-testid="edit-notes" />
              </div>
              <div><FieldLabel>المستلم</FieldLabel><LockedRecipientInput value={invoice.recipient_name ?? ""} className="" /></div>
            </div>
          </Panel>
        </>}

        aside={<>
          <SumSection n={1} title="الحساب">
            <SumRow label="مجموع الأصناف" value={formatEGP(subtotal - lineDiscounts)} />
            {lineDiscounts > 0 && <SumRow label="منها خصومات الأصناف" value={`− ${formatEGP(lineDiscounts)}`} valueClass="text-xs text-muted-foreground" />}
            <SumRow label={<>الخصم <span dir="ltr" className="text-[10px] text-muted-foreground">(F7)</span></>}
              control={<AmountModeSwitch mode={discountType} onChange={setDiscountType} />}
              value={<Input id="invoice-discount" type="number" min={0} step="0.01" placeholder="0" aria-label="خصم الفاتورة"
                value={(discountType === "percent" ? discountPercent : discountAmount) || ""}
                onChange={(e) => {
                  const v = Math.max(0, Number(e.target.value) || 0);
                  if (discountType === "percent") setDiscountPercent(Math.min(100, v)); else setDiscountAmount(v);
                }}
                className="h-8 text-left tabular-nums" disabled={items.length === 0} />} />
            {invDiscount > 0 && <SumRow label="بعد الخصم" value={formatEGP(netAfterDiscount)} valueClass="text-muted-foreground" />}
            <SumRow className="rounded-md bg-primary/5 px-2"
              label={<label className="inline-flex cursor-pointer items-center gap-1.5"><input type="checkbox" checked={vatOn} className="h-4 w-4"
                onChange={(e) => { if (e.target.checked) setVatRate(lastVatRef.current || 14); else { if (vatOn) lastVatRef.current = Number(vatRate); setVatRate(0); } }} /> القيمة المضافة</label>}
              control={vatOn ? <span className="inline-flex items-center gap-0.5"><Input type="number" min={0} max={100} step="0.01" value={vatRate}
                onChange={(e) => setVatRate(Math.max(0, Number(e.target.value) || 0))} className="h-7 w-14 px-1 text-center" aria-label="نسبة الضريبة" />%</span> : null}
              value={formatEGP(vatAmount)} />
            {showCost && items.length > 0 && (
              <div className="mt-1 border-t border-dashed border-border pt-1">
                <SumRow label="إجمالي التكلفة" value={formatEGP(totalCost)} valueClass="text-muted-foreground" />
                <SumRow label="صافي الربح" value={canViewNetProfit ? formatEGP(totalProfit) : NET_PROFIT_MASK}
                  valueClass={!canViewNetProfit ? "text-muted-foreground" : totalProfit >= 0 ? "font-bold text-success" : "font-bold text-destructive"} />
                <SumRow label="نسبة الربح" value={canViewNetProfit ? `${profitPct.toFixed(2)}%` : "---"}
                  valueClass={!canViewNetProfit ? "text-muted-foreground" : totalProfit >= 0 ? "text-success" : "text-destructive"} />
              </div>
            )}
          </SumSection>

          <TotalBand tone="green" label="الإجمالي بعد التعديل" value={total} testId="sale-total" />
          {Math.abs(totalDelta) > 0.01 && (
            <div className={`flex justify-between rounded-md px-3 py-1.5 text-sm ${totalDelta > 0 ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"}`} data-testid="edit-delta">
              <span className="font-bold">{totalDelta > 0 ? "زيادة" : "نقص"} عن المحفوظ ({formatEGP(originalTotal)})</span>
              <span className="font-extrabold tabular-nums" dir="ltr">{totalDelta > 0 ? "+ " : "- "}{formatEGP(Math.abs(totalDelta))}</span>
            </div>
          )}

          {lossItems.length > 0 && (
            <div data-testid="below-cost-box" className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
              <div className="mb-1 flex items-center gap-2 font-bold"><AlertTriangle className="h-4 w-4" /> بيع بأقل من سعر الشراء</div>
              <div>{lossItems.map((i) => i.product_name).join("، ")}</div>
              <div className="mt-1">يظهر للمالك مع التعديل.</div>
            </div>
          )}

          <SumSection n={3} title="الدفع (يدخل إلينا)">
            <StagedPaymentsPanel
              compact
              invoiceId={invoiceId!}
              invoiceNumber={invoice?.invoice_number}
              invoiceTotal={total}
              paymentPlanId={paymentPlan?.id ?? null}
              stagedOps={stagedOps}
              setStagedOps={setStagedOps}
            />
            <div className="mt-2 space-y-1 border-t border-border pt-2">
              <SumRow label={<>المدفوع{stagedOps.length > 0 && <span className="text-[11px] text-warning"> (بعد المعلّق)</span>}</>}
                value={formatEGP(paidPreview)} valueClass="font-bold text-success" />
              <div data-testid="pay-rest" className={`flex items-center justify-between rounded-md px-2 py-1.5 text-sm ${remaining < -0.01 ? "bg-destructive/10 text-destructive" : remaining > 0.01 ? "bg-warning/10 text-warning" : "bg-success/10 text-success"}`}>
                <span>{remaining < -0.01 ? "فائض" : remaining > 0.01 ? "المتبقي — آجل" : "مُسدَّد بالكامل"}</span>
                <span className="whitespace-nowrap font-bold tabular-nums">{formatEGP(Math.abs(remaining))}</span>
              </div>
            </div>
          </SumSection>

          <EditSaveSection changes={liveDiff} busy={saving} direct={editDirect}
            onSave={() => setConfirmOpen(true)} onCancel={goBack} onExcel={exportLines} />
        </>}
      />
      <MobileTotalBar total={total} label="الإجمالي بعد التعديل" onSave={() => setConfirmOpen(true)} busy={saving} />

      <BarcodeCameraScanner open={cameraOpen} onOpenChange={setCameraOpen} onScan={(code) => handleScan(code)} continuous />

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent dir="rtl" className="text-right">
          <AlertDialogHeader>
            <AlertDialogTitle>تأكيد التعديل</AlertDialogTitle>
            <AlertDialogDescription>
              تعديل الفاتورة سيؤثر على تكلفة المنتجات وأرباح هذه الفاتورة. هل تريد المتابعة؟
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>إلغاء</AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                setConfirmOpen(false);
                await save();
              }}
              disabled={saving}
            >
              متابعة
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </BranchLayout>
  );
}
