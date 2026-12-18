import { FieldTitle } from "@/components/forms/Field";
import { fetchSpendable, spendNumbers } from "@/lib/spendable";
import { useReview, useReviewBase } from "@/components/review/ReviewBeforeSave";
import { OptionHint } from "@/components/ui/OptionHint";
import { useCountDocLink } from "@/lib/countDocLink";
import { HINTS } from "@/lib/optionHintTexts";
import { CurrentBalance, useAccountNet } from "@/components/contact/CurrentBalance";
import { feeQuestionCheck } from "@/lib/feeQuestion";
import { canSeeCost } from "@/lib/costVisibility";
import { FeeField } from "@/components/payments/FeeField";
import { payMethodLabel } from "@/lib/treasuryLinks";
import { bearerOf, feeOf, partyAmount, type FeeMode } from "@/lib/paymentFee";
import { VesselAccountSelect } from "@/components/payments/VesselAccountSelect";
import { vesselAccountError } from "@/lib/vesselAccounts";
import { CustomerSelect } from "@/components/CustomerSelect";
import { getContactsByIds } from "@/lib/contactLookup";
import { PermPart } from "@/contexts/PermCustomize";
import { LockedRecipientInput, useCurrentUserName } from "@/components/LockedRecipient";
import { saveDocAnnotations } from "@/lib/docAnnotations";
import { useEffect, useState, useMemo, useRef, useCallback } from "react";
import { focusSection } from "@/lib/sectionFocus";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import { BranchLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/fetchAll";
import { fetchSideBalance } from "@/lib/ledger";
import { useAuth } from "@/contexts/AuthContext";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { logAudit } from "@/lib/roles";
import { belowCostLines, belowCostMessage, coveredByApproved, SELL_BELOW_COST_KEY, SELL_BELOW_COST_REQUEST_KEY, type BelowCostRequest } from "@/lib/sellBelowCost";
import { formatEGP } from "@/lib/format";
import { searchMatch, filterProductsBySearch } from "@/lib/search";
import { toast } from "sonner";
import { useFormDraft } from "@/hooks/useFormDraft";
import { isTyping, moveIndex, saleShortcut } from "@/lib/saleShortcuts";
import { ShortcutsGuide } from "@/components/ShortcutsGuide";
import { DraftRestoreBar } from "@/components/DraftRestoreBar";
import { docSuccess, docError } from "@/lib/docToast";
import { enqueueSale, syncPendingSales } from "@/lib/offlineQueue";
import { attachPaymentProofs, proofClock } from "@/lib/paymentProofs";
import { PaymentProofInput } from "@/components/payments/PaymentProofInput";
import { Keyboard } from "lucide-react";
import { AmountModeSwitch, DocHeader, DocTypeTabs, FieldLabel, InvoiceLayout, LineNumberInput, MobileTotalBar, Panel, PaymentVessels, SaveButtons, SumRow, SumSection, TotalBand, afterTyping } from "@/components/invoice/InvoiceScreen";
import { exportToExcel } from "@/lib/export";
import { Search, Trash2, Printer, Loader2, ScanLine, BookmarkPlus, Plus, X, AlertTriangle, Camera, UserPlus, CheckCircle2, Clock, ShieldCheck, ShoppingCart, User as UserIcon, Minus, Wallet, Package, ChevronDown, ChevronUp, CreditCard, FileText, DoorClosed } from "lucide-react";
import { AddAnotherBar } from "@/components/AddAnotherBar";
import { computeInvoiceTotals } from "@/lib/invoiceCalc";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PreOrderDialog } from "@/components/PreOrderDialog";
import { BarcodeCameraScanner } from "@/components/BarcodeCameraScanner";
import { InstallmentScheduler, InstallmentRow } from "@/components/InstallmentScheduler";
import { InvoiceDateInput } from "@/components/InvoiceDateInput";
import { BackdateDrawerQuestion } from "@/components/shifts/BackdateDrawerQuestion";
import { BACKDATE_MISSING, backdateMissing } from "@/lib/backdateDrawer";
import { createPaymentPlanWithInitial } from "@/lib/paymentPlans";
import { defaultPlan } from "@/components/PaymentPlanSelector";
import { loadTransferFees, calculateFee, loadAllPaymentMethods, choosable, TransferFee, PaymentMethodOption } from "@/lib/paymentMethods";
import { notifyMany, notify, getTenantAdmins } from "@/lib/notifications";
import { getMaxDiscountForBranch } from "@/lib/discountPolicy";
import { reserveStock, releaseDraftReservations, releaseReservation, releaseDraftBeacon } from "@/lib/reservations";
import { ColorChip } from "@/components/ColorPicker";
import { ProductCell, VariantLine } from "@/components/VariantChips";
import type { VariantAttrs } from "@/lib/productVariant";
import { useCanViewNetProfit, NET_PROFIT_MASK } from "@/lib/netProfitAccess";
import { saveContact } from "@/lib/contactWrites";
import { PackStepper } from "@/components/PackUnits";



interface Item extends VariantAttrs {
  product_id: string;
  product_name: string;
  quantity: number;
  cost_price: number;
  selling_price: number;
  market_price: number;
  line_discount: number; // EGP — source of truth
  discount_mode: "amount" | "percent"; // UI only
  discount_input: number; // last typed value in current mode
  color?: string | null;
}
// Payment methods are loaded dynamically from the database (built-ins + admin custom).
const feeKeyFor = (m: string) => (m === "cash" ? null : m);


interface PaymentSplit {
  payment_method: string;
  amount: number;
  reference_number: string;
  received_by_name: string;
  transfer_to_account: string;
  transfer_from_account: string;
  fee_amount: number;
  fee_on_customer: boolean;
  /** 0286: typed by the cashier — none / fixed / percent of this payment */
  fee_mode?: FeeMode;
  fee_value?: string;
  /** «إيصال التحويل» — uploaded to this payment's receipt voucher after the save (never sent to the server) */
  proof_files?: File[];
  /** the one automatic row (cash by default): its amount follows the total until the cashier types one (never sent) */
  follow?: boolean;
}

export default function NewSale() {
  const canViewNetProfit = useCanViewNetProfit();
  const { id: branchId } = useParams<{ id: string }>();
  const { user, profile, isAdmin, hasRole, tenantId, canInBranch } = useAuth();
  const review = useReview(branchId);
  const reviewBase = useReviewBase(branchId);
  const nav = useNavigate();
  const location = useLocation();
  const prefillAppliedRef = useRef(false);

  const showCost = canSeeCost({ isAdmin, hasRole });   // one rule with the inventory (src/lib/costVisibility.ts)

  const [search, setSearch] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  // keyboard shortcuts (owner 2026-11-16, src/lib/saleShortcuts.ts): highlighted search hit, «?» window, print after save
  const [activeIdx, setActiveIdx] = useState(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const printAfterSaveRef = useRef(false);
  // the new design (owner PDF 2026-12-04): F10 «حفظ وجديد», «PDF» after the save, the line being added (Esc cancels it),
  // the selected line (F3 / F6 / F8), the product-picker tab, and «the cashier chose how he is paid»
  const newAfterSaveRef = useRef(false);
  const pdfAfterSaveRef = useRef(false);
  const pendingKeyRef = useRef<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [pickTab, setPickTab] = useState<"stock" | "catalog">("stock");
  const payTouchedRef = useRef(false);
  const [wallets, setWallets] = useState<Record<string, number> | null>(null);
  // الصنف المفتوح حاليًا — اللي قبله بيتطوى تلقائي
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const [products, setProducts] = useState<any[]>([]);
  const [invoiceDate, setInvoiceDate] = useState(new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }));
  const [pricesMap, setPricesMap] = useState<Record<string, number>>({});
  const [catalog, setCatalog] = useState<any[]>([]);
  const [catalogSearch, setCatalogSearch] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const customersRef = useRef<any[]>([]);
  customersRef.current = customers;
  const [customerId, setCustomerId] = useState<string>("");
  const [methodOptions, setMethodOptions] = useState<PaymentMethodOption[]>([{ value: "cash", label: "💵 نقدي", is_builtin: true, is_enabled: true }]);


  const [busy, setBusy] = useState(false);
  const [scannerMode, setScannerMode] = useState(false);
  const scannerInputRef = useRef<HTMLInputElement>(null);
  const [scanBuffer, setScanBuffer] = useState("");
  const [preOrderItem, setPreOrderItem] = useState<any | null>(null);
  const [payments, setPayments] = useState<PaymentSplit[]>([]);
  const [cameraOpen, setCameraOpen] = useState(false);
  // Credit / installments
  const [creditMode, setCreditMode] = useState(false);
  const [scheduleType, setScheduleType] = useState<"open" | "scheduled">("open");
  const [installments, setInstallments] = useState<InstallmentRow[]>([]);
  const [transferFees, setTransferFees] = useState<TransferFee[]>([]);
  useUnsavedChanges(items.length > 0, "لديك فاتورة بيع غير محفوظة. هل تريد المغادرة وفقدان البيانات؟");
  const [newCustOpen, setNewCustOpen] = useState(false);
  const [newCust, setNewCust] = useState({ name: "", phone: "", address: "" });
  const [savingCust, setSavingCust] = useState(false);
  const [openSections, setOpenSections] = useState({ customer: true, products: true, payment: true, summary: true });
  const toggleSection = (k: keyof typeof openSections) => setOpenSections((s) => focusSection(s, k));
  // Customer credit balance + ledger balance
  const [customerCredit, setCustomerCredit] = useState(0);
  const [creditToApply, setCreditToApply] = useState(0);
  /** «تخصم من تحت حسابه؟» — the cashier must answer when the customer has money on account (owner rule, 0082). */
  const [customerBalance, setCustomerBalance] = useState(0); // ledger customer side (+ owes us, − advance)
  const accountNet = useAccountNet(customerId || null, branchId);
  const [customerType, setCustomerType] = useState<string>("customer");
  // VAT (editable rate from settings)
  const [vatEnabled, setVatEnabled] = useState(false);
  // لو المستخدم استرجع مسودة، منمسحش اختياره للضريبة بالإعداد الافتراضي
  const restoredDraftRef = useRef(false);
  const [vatRate, setVatRate] = useState<number>(14);
  const [invoiceNotes, setInvoiceNotes] = useState<string>("");
  const [recipientName, setRecipientName] = useState<string>("");
  const __me = useCurrentUserName();
  useEffect(() => { if (true && __me && recipientName !== __me) setRecipientName(__me); }, [__me, recipientName]);
  // Invoice-level discount
  const [invoiceDiscountMode, setInvoiceDiscountMode] = useState<"amount" | "percent">("amount");
  const [invoiceDiscountInput, setInvoiceDiscountInput] = useState<number>(0);

  // ===== Local autosave (crash / accidental reload safety net) =====
  // owner 2026-11-16: the payments (without the receipt photos — files can't be stored) and آجل come back too
  const localSnapshot = { items, customerId, invoiceDate, vatEnabled, vatRate, invoiceNotes, invoiceDiscountMode, invoiceDiscountInput,
    payments: payments.map(({ proof_files: _f, follow: _fo, ...p }) => p), creditMode };
  const localDraft = useFormDraft<typeof localSnapshot>(
    "sale",
    [user?.id, branchId],
    localSnapshot,
    items.length > 0 && !busy,
  );
  const [localDraftDismissed, setLocalDraftDismissed] = useState(false);
  const hadItemsRef = useRef(false);
  useEffect(() => {
    if (items.length > 0) hadItemsRef.current = true;
    else if (hadItemsRef.current) { hadItemsRef.current = false; localDraft.clear(); } // emptied on purpose → no old draft next time
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length]);
  const [restoringLocal, setRestoringLocal] = useState(false);
  const restoreLocalDraft = async () => {
    const d = localDraft.draft?.data;
    if (!d || !branchId) return;
    setRestoringLocal(true);
    try {
      const kept: Item[] = [];
      const shortages: string[] = [];
      for (const it of d.items ?? []) {
        const r = await reserveStock({
          productId: it.product_id,
          branchId,
          draftId: draftIdRef.current,
          quantity: it.quantity,
          cashierName: user?.email ?? null,
        });
        if (r.ok) kept.push(it);
        else shortages.push(it.product_name);
      }
      setItems(kept);
      setCustomerId(d.customerId ?? "");
      setInvoiceDate(d.invoiceDate ?? invoiceDate);
      restoredDraftRef.current = true;
      setVatEnabled(!!d.vatEnabled);
      setVatRate(d.vatRate ?? 14);
      setInvoiceNotes(d.invoiceNotes ?? "");
      setInvoiceDiscountMode(d.invoiceDiscountMode ?? "amount");
      setInvoiceDiscountInput(d.invoiceDiscountInput ?? 0);
      if (Array.isArray(d.payments) && d.payments.length) { payTouchedRef.current = true; setPayments(d.payments as PaymentSplit[]); }
      if (d.creditMode) setCreditMode(true);
      if (shortages.length) toast.warning(`تم استبعاد أصناف غير متاحة الآن: ${shortages.join("، ")}`);
      setLocalDraftDismissed(true);
      localDraft.dismiss();
    } finally {
      setRestoringLocal(false);
    }
  };

  // ===== Reservation state =====
  const draftIdRef = useRef<string>(crypto.randomUUID());
  // H-01: one id per sale; kept across retries and in the offline queue so the server saves it once.
  const saleRequestIdRef = useRef<string | null>(null);
  const [availability, setAvailability] = useState<Record<string, number>>({}); // available per product (excludes my own reservation)
  const [reservations, setReservations] = useState<Record<string, { reservation_id: string; expires_at: string }>>({});
  const [nowTick, setNowTick] = useState<number>(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Guard: block sales without an open cashier shift (admins are exempt)
  const [shiftReady, setShiftReady] = useState<boolean>(false);
  // «قفل الوردية» in the header (owner 2026-11-15 «زرار اغلاق الوردية مش موجود»): shown while THIS user has an open shift
  const [myShiftOpen, setMyShiftOpen] = useState(false);
  // 0316: my shift opened with a drawer difference still waiting — a reminder above the invoice
  const [myShiftDiff, setMyShiftDiff] = useState(false);
  useEffect(() => {
    if (!branchId || !user?.id) return;
    import("@/lib/shifts").then(({ getOpenShift }) => getOpenShift(branchId))
      .then((s) => setMyShiftDiff(s?.opening_diff_state === "open")).catch(() => setMyShiftDiff(false));
  }, [branchId, user?.id]);
  useEffect(() => {
    if (!branchId || !user?.id) return;
    if (isAdmin) {
      setShiftReady(true);
      import("@/lib/shifts").then(({ getOpenShift }) => getOpenShift(branchId)).then((s) => setMyShiftOpen(!!s)).catch(() => setMyShiftOpen(false));
      return;
    }
    (async () => {
      const { getOpenShift } = await import("@/lib/shifts");
      const { fetchSchedules, hoursOpen } = await import("@/lib/branchSchedule");
      try {
        const s = await getOpenShift(branchId);
        if (!s) {
          toast.error("يجب أن تفتح وردية قبل البدء في البيع");
          nav(`/branch/${branchId}/shifts/open`, {
            replace: true,
            state: { returnTo: `/branch/${branchId}/sales/new` },
          });
          return;
        }
        // Hard stop: shift exceeded the branch max open hours — must be closed first
        const scheds = await fetchSchedules();
        const maxHrs = scheds[branchId]?.auto_close_hours ?? 16;
        const hrs = hoursOpen(s.opened_at);
        if (hrs >= maxHrs) {
          toast.error(`الوردية مفتوحة من ${Math.floor(hrs)} ساعة — يجب أن تقفلها قبل أن تكمل بيع`);
          nav(`/branch/${branchId}/shifts/close`, { replace: true });
          return;
        }
        if ((s as any).opening_status && (s as any).opening_status !== "accepted") {
          toast.error("العهدة لم تُعتمد من الإدارة بعد — البيع متوقف");
          nav(`/branch/${branchId}/shifts/open`, { replace: true });
          return;
        }
        setMyShiftOpen(true);
        setShiftReady(true);

      } catch (e: any) {
        toast.error(e.message ?? "خطأ في التحقق من الوردية");
      }
    })();
  }, [branchId, user?.id, isAdmin, nav]);

  useEffect(() => {
    setCreditToApply(0);
    if (!customerId) { setCustomerCredit(0); setCustomerBalance(0); setCustomerType("customer"); return; }
    const load = async () => {
      // Customer side of the unified ledger (+ = owes us, − = his advance with us); the supplier side of a
      // contact that is also a supplier is never mixed in. The prepaid credit the cashier can apply is the
      // stored credit capped by the ledger advance (an advance already used by FIFO is not available twice).
      const [{ data }, sb] = await Promise.all([
        supabase.from("contacts").select("credit_balance, type").eq("id", customerId).maybeSingle(),
        fetchSideBalance(customerId).catch(() => null),
      ]);
      const ledgerAdvance = Math.max(0, Number(sb?.customer_advance ?? 0));
      // A customer of another branch is not readable here (row security); the ledger advance alone decides then.
      const stored = data ? Math.max(0, -Number((data as any)?.credit_balance ?? 0)) : ledgerAdvance;
      setCustomerCredit(Math.min(stored, ledgerAdvance));
      setCustomerBalance(Number(sb?.customer_balance ?? 0));
      setCustomerType(String((data as any)?.type ?? customersRef.current.find((c: any) => c.id === customerId)?.type ?? "customer"));
    };
    load();
    const ch = supabase.channel(`contact-credit-${customerId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "contacts", filter: `id=eq.${customerId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "invoices", filter: `contact_id=eq.${customerId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "invoice_payments" }, load)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [customerId]);

  const addNewCustomer = async () => {
    if (!newCust.name.trim()) return toast.error("الاسم مطلوب");
    if (!tenantId) return toast.error("لا يوجد حساب مرتبط — جرّب تعمل تسجيل خروج ودخول مرة أخرى");
    setSavingCust(true);
    const { data, error } = await saveContact(null, {
      type: "customer",
      name: newCust.name.trim(),
      phone: newCust.phone || null,
      address: newCust.address || null,
      branch_id: branchId!,
    });
    setSavingCust(false);
    if (error) return toast.error(error.message);
    setCustomers((prev) => [...prev, data]);
    window.dispatchEvent(new Event("party:refresh"));

    setCustomerId(data.id);
    setNewCustOpen(false);
    setNewCust({ name: "", phone: "", address: "" });
    toast.success("تمت إضافة العميل");
  };

  useEffect(() => {
    loadTransferFees().then(setTransferFees);
    loadAllPaymentMethods().then((opts) => setMethodOptions(opts.filter(choosable)));
    // Load VAT default rate from settings
    supabase.from("settings").select("value").eq("key", "vat").maybeSingle().then(({ data }) => {
      const v: any = (data as any)?.value;
      if (!v) return;
      if (typeof v.rate === "number") setVatRate(Number(v.rate));
      // الضريبة بتتفعّل افتراضيًا حسب الإعدادات (قبل كده كانت مقفولة دايمًا)
      if (typeof v.enabled === "boolean" && !restoredDraftRef.current) setVatEnabled(v.enabled);
    });
  }, []);


  const [defaultBankAccount, setDefaultBankAccount] = useState<string>("");
  const loadCatalog = useCallback(() => {
    supabase.from("price_list_items_public").select("id, product_name, model_code, category, supplier_name, display_price").eq("is_active", true).then(({ data }) => {
      const list = data ?? [];
      setCatalog(list);
      const m: Record<string, number> = {};
      list.forEach((p: any) => { if (p.product_name) m[p.product_name] = Number(p.display_price); });
      setPricesMap(m);
    });
  }, []);
  // Price list edits (rename / bulk price changes) reflect live without refreshing the page
  useRealtimeRefresh(["price_list_items", "price_list_sources"], loadCatalog);
  useEffect(() => {
    if (!branchId) return;
    // every product of the branch — a plain read stops at 1,000 rows and the search would miss the rest
    fetchAllRows<any>(() => supabase.from("products").select("*").eq("branch_id", branchId).is("archived_at", null).order("name").order("id"))
      .then(setProducts).catch(() => setProducts([]));
    loadCatalog();
    // Load branch default bank account (settings key scoped by branch)
    supabase.from("settings" as any).select("value").eq("key", `branch_default_bank:${branchId}`).maybeSingle()
      .then(({ data }) => setDefaultBankAccount(String((data as any)?.value?.account ?? "")));
  }, [branchId]);

  // Load last transfer-from account used by the selected customer
  const [customerLastFromAccount, setCustomerLastFromAccount] = useState<string>("");
  useEffect(() => {
    if (!customerId) { setCustomerLastFromAccount(""); return; }
    supabase.from("payment_transactions" as any)
      .select("transfer_from_account, created_at")
      .eq("contact_id", customerId)
      .not("transfer_from_account", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data }) => setCustomerLastFromAccount(String((data as any)?.transfer_from_account ?? "")));
  }, [customerId]);

  // Auto-prefill transfer_to_account for non-cash methods when empty
  useEffect(() => {
    if (!defaultBankAccount && !customerLastFromAccount) return;
    setPayments((curr) => {
      let dirty = false;
      const next = curr.map((p) => {
        if (p.payment_method === "cash") return p;
        const patch: Partial<PaymentSplit> = {};
        if (!p.transfer_to_account && defaultBankAccount) patch.transfer_to_account = defaultBankAccount;
        if (!p.transfer_from_account && customerLastFromAccount) patch.transfer_from_account = customerLastFromAccount;
        if (Object.keys(patch).length) { dirty = true; return { ...p, ...patch }; }
        return p;
      });
      return dirty ? next : curr;
    });
  }, [defaultBankAccount, customerLastFromAccount, payments.length]);

  // ===== Prefill from quote conversion =====
  useEffect(() => {
    const pf = (location.state as any)?.prefillFromQuote;
    if (!pf || prefillAppliedRef.current) return;
    if (products.length === 0) return;
    prefillAppliedRef.current = true;
    const built: Item[] = (pf.items ?? []).map((q: any) => {
      const p = products.find((pp: any) => pp.id === q.product_id);
      if (!p) return null;
      return {
        product_id: q.product_id,
        product_name: q.product_name,
        quantity: Number(q.quantity || 1),
        cost_price: Number(p.cost_price ?? 0),
        selling_price: Number(q.unit_price ?? p.selling_price ?? 0),
        market_price: Number(p.market_price ?? 0),
        line_discount: 0,
        discount_mode: "amount" as const,
        discount_input: 0,
      };
    }).filter(Boolean) as Item[];
    if (built.length) setItems(built);
    if (pf.customerId) setCustomerId(pf.customerId);
    if (pf.notes) setInvoiceNotes(pf.notes);
    toast.success(`تم تحميل بيانات عرض السعر ${pf.quoteNumber ?? ""}`);
  }, [products, location.state]);



  // ===== Reservation availability + realtime sync =====
  const refreshAvailability = useCallback(async () => {
    if (!branchId) return;
    const { data: res } = await supabase
      .from("inventory_reservations" as any)
      .select("product_id, reserved_quantity, invoice_draft_id, expires_at, status")
      .eq("branch_id", branchId)
      .eq("status", "active")
      .gt("expires_at", new Date().toISOString());
    const reservedByOthers: Record<string, number> = {};
    (res ?? []).forEach((r: any) => {
      if (r.invoice_draft_id === draftIdRef.current) return;
      reservedByOthers[r.product_id] = (reservedByOthers[r.product_id] ?? 0) + Number(r.reserved_quantity || 0);
    });
    setProducts((prods) => {
      const map: Record<string, number> = {};
      prods.forEach((p: any) => {
        map[p.id] = Math.max(0, Number(p.quantity || 0) - (reservedByOthers[p.id] ?? 0));
      });
      setAvailability(map);
      return prods;
    });
  }, [branchId]);

  useEffect(() => { refreshAvailability(); }, [refreshAvailability, products.length]);

  useEffect(() => {
    if (!branchId) return;
    const ch = supabase.channel(`inv-res-${branchId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "inventory_reservations", filter: `branch_id=eq.${branchId}` }, () => refreshAvailability())
      .on("postgres_changes", { event: "*", schema: "public", table: "products", filter: `branch_id=eq.${branchId}` }, async () => {
        const data = await fetchAllRows<any>(() => supabase.from("products").select("*").eq("branch_id", branchId).is("archived_at", null).order("name").order("id")).catch(() => null);
        if (data) setProducts(data);
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [branchId, refreshAvailability]);

  // Release reservations when leaving the page (close tab or navigate away)
  useEffect(() => {
    const onUnload = () => releaseDraftBeacon(draftIdRef.current);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      releaseDraftReservations(draftIdRef.current, "cancelled").catch(() => {});
    };
  }, []);


  // ===== Resume after discount approval =====
  const [resumeDraft, setResumeDraft] = useState<{ draftId: string; payload: any; requestIds: string[] } | null>(null);

  const checkForApprovedDraft = async () => {
    if (!user || !branchId) return;
    const { data } = await supabase
      .from("discount_approval_requests" as any)
      .select("id, status, draft_payload")
      .eq("cashier_id", user.id)
      .eq("branch_id", branchId)
      .is("invoice_id", null)
      .order("created_at", { ascending: false })
      .limit(50);
    const rows: any[] = data ?? [];
    // Group by draft_id
    const groups = new Map<string, any[]>();
    for (const r of rows) {
      const did = r.draft_payload?.draft_id;
      if (!did) continue;
      const arr = groups.get(did) ?? [];
      arr.push(r);
      groups.set(did, arr);
    }
    // Find a draft where ALL items are approved (none pending/rejected)
    for (const [did, arr] of groups) {
      if (arr.every((r) => r.status === "approved")) {
        setResumeDraft({ draftId: did, payload: arr[0].draft_payload, requestIds: arr.map((r) => r.id) });
        return;
      }
    }
    setResumeDraft(null);
  };

  useEffect(() => { checkForApprovedDraft(); /* eslint-disable-next-line */ }, [user?.id, branchId]);

  // realtime: when manager decides on my requests, update the banner immediately
  useEffect(() => {
    if (!user || !branchId) return;
    const ch = supabase
      .channel(`my-disc-${user.id}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "discount_approval_requests", filter: `cashier_id=eq.${user.id}` }, async (payload: any) => {
        const r = payload.new;
        if (r.status === "approved") toast.success("تمت الموافقة على الخصم — أتمم الفاتورة");
        if (r.status === "rejected") {
          let maxPct = 10;
          try { maxPct = await getMaxDiscountForBranch(branchId); } catch {}
          toast.error(`تم رفض الخصم — أقصى خصم مسموح به ${maxPct}%${r.admin_note ? ` — ${r.admin_note}` : ""}`);
        }
        checkForApprovedDraft();
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line
  }, [user?.id, branchId]);

  // 0315: «البيع بأقل من سعر الشراء — يستنى موافقتك»
  const belowCostApproved = async (lines: any[]) => {
    if (!user || !branchId) return false;
    const { data } = await (supabase.from("below_cost_requests" as any) as any).select("id, request_number, status, items")
      .eq("cashier_id", user.id).eq("branch_id", branchId).eq("status", "approved").order("created_at", { ascending: false }).limit(20);
    return coveredByApproved(lines, (data ?? []) as BelowCostRequest[]);
  };
  const askBelowCost = async () => {
    if (!branchId) return;
    const { data, error } = await (supabase.rpc as any)("request_below_cost_sale", { p_branch: branchId, p_items: items, p_note: invoiceNotes.trim() || null });
    if (error) return toast.error(error.message);
    toast.info(`في الفاتورة صنف بأقل من سعر الشراء — أُرسل طلب موافقة إلى المالك (${data?.number ?? ""}، الخسارة ${formatEGP(Number(data?.total_loss ?? 0))}). بعد موافقته اضغط «إنشاء» مرة أخرى بنفس الأسعار.`, { duration: 12000 });
  };
  useEffect(() => {
    if (!user) return;
    const ch = supabase.channel(`my-below-cost-${user.id}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "below_cost_requests", filter: `cashier_id=eq.${user.id}` }, (payload: any) => {
        const r = payload.new;
        if (r.status === "approved") toast.success(`وافق المالك على ${r.request_number} — اضغط «إنشاء» مرة أخرى بنفس الأسعار`, { duration: 12000 });
        if (r.status === "rejected") toast.error(`رفض المالك ${r.request_number}${r.decision_note ? ` — ${r.decision_note}` : ""} — عدّل السعر`, { duration: 12000 });
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [user?.id]);

  const [restoringDraft, setRestoringDraft] = useState(false);
  const loadDraftIntoForm = async () => {
    if (!resumeDraft || !branchId) return;
    const p = resumeDraft.payload;
    const draftItems: Item[] = p.items ?? [];
    if (draftItems.length === 0) return;
    setRestoringDraft(true);
    try {
      // Re-check availability by attempting to (re)reserve every line under the SAME draft id.
      // reserveStock is atomic on the DB side and renews expires_at when successful.
      draftIdRef.current = resumeDraft.draftId;
      const shortages: { name: string; requested: number; available: number }[] = [];
      for (const it of draftItems) {
        const r = await reserveStock({
          productId: it.product_id,
          branchId,
          draftId: resumeDraft.draftId,
          quantity: it.quantity,
          cashierName: user?.email ?? null,
        });
        if (!r.ok) {
          shortages.push({
            name: it.product_name,
            requested: it.quantity,
            available: Number(r.available_for_me ?? r.available ?? 0),
          });
        }
      }
      if (shortages.length > 0) {
        const lines = shortages
          .map((s) => `• ${s.name}: المخزون المتاح ${s.available} بدل ${s.requested}`)
          .join("\n");
        toast.error(`الكميات تغيرت منذ إنشاء الطلب — عدّل الفاتورة قبل الاستكمال:\n${lines}`, {
          duration: 12000,
        });
        // Load items but flag shortages by clamping — cashier must review before saving
        const clamped = draftItems.map((it) => {
          const sh = shortages.find((s) => s.name === it.product_name);
          if (!sh) return it;
          return { ...it, quantity: Math.max(0, sh.available) };
        });
        setItems(clamped);
      } else {
        setItems(draftItems);
        toast.success("تم استرجاع الفاتورة وتجديد الحجز لـ 24 ساعة");
      }
      setCustomerId(p.customerId ?? "");
      payTouchedRef.current = true;
      setPayments(p.payments ?? []);
      setCreditMode(!!p.creditMode);
      setScheduleType(p.scheduleType ?? "open");
      setInstallments(p.installments ?? []);
    } finally {
      setRestoringDraft(false);
    }
  };


  const filtered = useMemo(
    () => filterProductsBySearch(products as any[], search).slice(0, 50),
    [products, search]
  );
  useEffect(() => { setActiveIdx(0); }, [search]);
  useEffect(() => {
    document.querySelector(`[data-sale-hit="${activeIdx}"]`)?.scrollIntoView({ block: "nearest" });
  }, [activeIdx]);

  // Unified totals via shared helper — see src/lib/invoiceCalc.ts
  const totals = useMemo(
    () =>
      computeInvoiceTotals(
        items,
        Number(invoiceDiscountInput) || 0,
        invoiceDiscountMode,
        vatEnabled ? Number(vatRate) || 0 : 0
      ),
    [items, invoiceDiscountInput, invoiceDiscountMode, vatEnabled, vatRate]
  );
  const subtotal = totals.subtotal;
  const invoiceDiscount = totals.invoiceDiscount;
  const subtotalAfterInvoiceDiscount = totals.netAfterDiscount;
  const vatAmount = totals.taxAmount;
  const total = totals.total;
  const totalCost = useMemo(
    () => items.reduce((s, i) => s + i.quantity * i.cost_price, 0),
    [items]
  );
  const totalProfit = subtotalAfterInvoiceDiscount - totalCost;
  const profitPct = totalCost > 0 ? (totalProfit / totalCost) * 100 : 0;

  // Loss detection per line — effective unit price after discount vs cost
  const lossItems = useMemo(() => items.filter((i) => {
    if (i.cost_price <= 0) return false;
    const lineTotal = i.quantity * i.selling_price - i.line_discount;
    const effUnit = lineTotal / Math.max(1, i.quantity);
    return effUnit < i.cost_price;
  }), [items]);
  // 0303: under the purchase price is allowed only with «البيع بأقل من سعر الشراء» (owner-granted; the server checks too)
  const canSellBelowCost = canInBranch(SELL_BELOW_COST_KEY, branchId);
  const hasLoss = lossItems.length > 0 && !canSellBelowCost;

  // ===== Total invoice discount % vs branch limit (real-time) =====
  const [allowedPct, setAllowedPct] = useState<number>(10);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [requestingApproval, setRequestingApproval] = useState(false);

  const reloadAllowed = async () => {
    if (!branchId) return;
    try { setAllowedPct(await getMaxDiscountForBranch(branchId)); } catch {}
  };

  useEffect(() => { reloadAllowed(); /* eslint-disable-next-line */ }, [branchId]);

  useEffect(() => {
    if (!branchId) return;
    const ch = supabase
      .channel(`settings-${branchId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "settings" }, () => reloadAllowed())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line
  }, [branchId]);

  const totalBeforeDiscount = useMemo(
    () => items.reduce((s, i) => s + i.quantity * i.selling_price, 0),
    [items]
  );
  const totalDiscountAmount = useMemo(
    () => items.reduce((s, i) => s + Math.min(i.line_discount, i.quantity * i.selling_price), 0) + invoiceDiscount,
    [items, invoiceDiscount]
  );
  const effectiveDiscountPct = totalBeforeDiscount > 0
    ? (totalDiscountAmount / totalBeforeDiscount) * 100
    : 0;
  const overLimit = items.length > 0 && effectiveDiscountPct > allowedPct + 0.001;

  // Re-show banner whenever discount or allowed limit changes
  useEffect(() => { setBannerDismissed(false); }, [totalDiscountAmount, allowedPct]);




  const filteredCatalog = useMemo(
    () => catalogSearch
      ? filterProductsBySearch(catalog as any[], catalogSearch).slice(0, 50)
      : [],
    [catalog, catalogSearch]
  );

  const itemKey = (i: Item) => i.product_id;

  const addItem = async (p: any) => {
    const existing = items.find((i) => i.product_id === p.id);
    const newQty = existing ? existing.quantity + 1 : 1;
    // Out-of-stock items are allowed when the branch permits negative stock (checked by reserve_stock on the server).
    const res = await reserveStock({
      productId: p.id, branchId: branchId!,
      draftId: draftIdRef.current, quantity: newQty,
      cashierName: profile?.name ?? null,
    });
    if (!res.ok) {
      if (res.error === "insufficient") {
        toast.error(
          `الكمية المتاحة ${res.available} فقط — ${res.reserved_by_others} محجوزة لفواتير أخرى`,
          { description: `في المخزون: ${res.stock} | محجوز: ${res.reserved_by_others} | متاح: ${res.available}`, duration: 5000 },
        );
      } else {
        toast.error(res.error ?? "تعذر حجز الكمية");
      }
      return;
    }
    setReservations((prev) => ({ ...prev, [p.id]: { reservation_id: res.reservation_id!, expires_at: res.expires_at! } }));
    if (res.negative) {
      toast.warning(`«${p.name}» غير موجود بالكمية هذه في المخزن — سيتم بيع بالسالب`, {
        description: "التكلفة مؤقتاً بآخر سعر شراء، وبتتصحح تلقائياً بمجرد أن البضاعة توصل الفرع.", duration: 6000,
      });
    }
    if (existing) {
      setItems(items.map((i) => i.product_id === p.id ? { ...i, quantity: newQty } : i));
    } else {
      setItems([...items, {
        product_id: p.id,
        product_name: p.name,
        quantity: 1,
        cost_price: Number(p.cost_price),
        selling_price: Number(p.selling_price),
        market_price: pricesMap[p.name] ?? Number(p.market_price),
        line_discount: 0,
        discount_mode: "amount",
        discount_input: 0,
        color: (p as any).color ?? null,
        brand: (p as any).brand ?? null,
        model: (p as any).model ?? null,
        product_type: (p as any).product_type ?? null,
        capacity: (p as any).capacity ?? null,
        size: (p as any).size ?? null,
      }]);
    }
    setSearch("");
    setExpandedKey(p.id);
    setSelectedKey(p.id);
    lastKeyRef.current = p.id;
    // keyboard flow (owner PDF 2026-12-04): search → Enter → quantity → Enter → price → Enter → back to the search;
    // Esc on the quantity / price of a NEW line takes it out again
    pendingKeyRef.current = existing ? null : p.id;
    if (!scannerMode) setTimeout(() => focusLine(p.id, "qty"), 80);
  };

  const focusLine = (key: string | null, field: "qty" | "price") => {
    if (!key) return;
    const el = document.querySelector<HTMLInputElement>(`[data-line-${field}="${key}"]`);
    if (el) { el.focus(); el.select(); } else searchInputRef.current?.focus();
  };
  const backToSearch = () => { pendingKeyRef.current = null; setTimeout(() => searchInputRef.current?.focus(), 30); };
  const cancelPending = (key: string) => {
    if (pendingKeyRef.current === key) updateQty(key, 0);
    backToSearch();
  };
  const prevLineKey = (key: string) => {
    const i = items.findIndex((x) => itemKey(x) === key);
    return i > 0 ? itemKey(items[i - 1]) : null;
  };

  // فوكس تلقائي على البحث أول ما يفتح قسم المنتجات
  useEffect(() => {
    if (!openSections.products || scannerMode) return;
    const t = setTimeout(() => searchInputRef.current?.focus(), 120);
    return () => clearTimeout(t);
  }, [openSections.products, scannerMode]);


  const handleScan = (code: string) => {
    const trimmed = code.trim();
    if (!trimmed) return;
    const found = products.find((p) => p.sku === trimmed || p.sku?.toLowerCase() === trimmed.toLowerCase());
    if (!found) {
      toast.error(`الكود ${trimmed} غير موجود`);
      return;
    }
    addItem(found);
  };

  useEffect(() => {
    if (!scannerMode) return;
    const focus = () => {
      const active = document.activeElement as HTMLElement | null;
      const tag = active?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      scannerInputRef.current?.focus();
    };
    focus();
    const interval = setInterval(focus, 500);
    return () => clearInterval(interval);
  }, [scannerMode]);

  // 0353: opened from «مراجعة الفروقات» ⋮ «فاتورة بيع»: the item with the difference's quantity, then linked after the save
  const countLink = useCountDocLink();
  const countStage = useRef<0 | 1 | 2>(0);
  useEffect(() => {
    if (!countLink.active || countStage.current === 2) return;
    const p = (products as any[]).find((x) => x.id === countLink.productId);
    if (!p) return;
    const line = items.find((i) => i.product_id === p.id);
    if (countStage.current === 0 && !line) { countStage.current = 1; addItem(p); return; }
    if (line) {
      countStage.current = 2;
      if (countLink.qty > 1 && Number(line.quantity) !== countLink.qty) updateQty(itemKey(line), countLink.qty);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, items, countLink.active]);

  const updateQty = async (key: string, q: number) => {
    const it = items.find((i) => itemKey(i) === key);
    if (!it) return;
    if (q <= 0) {
      const r = reservations[it.product_id];
      if (r) {
        await releaseReservation(r.reservation_id, "cancelled");
        setReservations((prev) => { const n = { ...prev }; delete n[it.product_id]; return n; });
      }
      return setItems(items.filter((i) => itemKey(i) !== key));
    }
    if (it.product_id) {
      const res = await reserveStock({
        productId: it.product_id, branchId: branchId!,
        draftId: draftIdRef.current, quantity: q,
        cashierName: profile?.name ?? null,
      });
      if (!res.ok) {
        if (res.error === "insufficient") {
          toast.error(
            `الكمية المتاحة ${res.available} فقط — ${res.reserved_by_others} محجوزة لفواتير أخرى`,
            { duration: 5000 },
          );
        } else {
          toast.error(res.error ?? "تعذر تعديل الحجز");
        }
        return;
      }
      setReservations((prev) => ({ ...prev, [it.product_id]: { reservation_id: res.reservation_id!, expires_at: res.expires_at! } }));
    }
    setItems(items.map((i) => itemKey(i) === key ? { ...i, quantity: q } : i));
  };

  const updatePrice = (key: string, price: number) => {
    setItems(items.map((i) => itemKey(i) === key ? { ...i, selling_price: Math.max(0, price) } : i));
  };

  const updateLineDiscount = (key: string, d: number) => {
    setItems(items.map((i) => itemKey(i) === key ? { ...i, line_discount: Math.max(0, d) } : i));
  };

  const setDiscountMode = (key: string, mode: "amount" | "percent") => {
    setItems(items.map((i) => {
      if (itemKey(i) !== key) return i;
      // recompute input value based on current line_discount
      const base = i.quantity * i.selling_price;
      const input = mode === "amount"
        ? +(i.line_discount).toFixed(2)
        : (base > 0 ? +((i.line_discount / base) * 100).toFixed(2) : 0);
      return { ...i, discount_mode: mode, discount_input: input };
    }));
  };

  const setDiscountInput = (key: string, v: number) => {
    setItems(items.map((i) => {
      if (itemKey(i) !== key) return i;
      const base = i.quantity * i.selling_price;
      const val = Math.max(0, v);
      const amt = i.discount_mode === "amount"
        ? val
        : +(base * val / 100).toFixed(2);
      return { ...i, discount_input: val, line_discount: Math.min(amt, base) };
    }));
  };

  const addPayment = () => {
    const used = payments.reduce((s, p) => s + p.amount, 0);
    const remaining = Math.max(0, total - used);
    setPayments([...payments, { payment_method: "cash", amount: remaining, reference_number: "", received_by_name: profile?.name ?? "", transfer_to_account: "", transfer_from_account: "", fee_amount: 0, fee_on_customer: false }]);
  };
  const removePayment = (idx: number) => setPayments(payments.filter((_, i) => i !== idx));
  const updatePayment = (idx: number, patch: Partial<PaymentSplit>) =>
    setPayments(payments.map((p, i) => i === idx ? { ...p, ...patch } : p));

  // ---- «الدفع» of the new design: نقدي (الدرج) / آجل / the vessels / المزيد ----
  const payRow = (method: string, amount: number, follow = false): PaymentSplit => ({
    payment_method: method, amount, reference_number: "", received_by_name: profile?.name ?? "",
    transfer_to_account: "", transfer_from_account: "", fee_amount: 0, fee_on_customer: false, follow,
  });
  const pickMethod = (m: string) => {
    payTouchedRef.current = true;
    setCreditMode(false);
    setPayments((curr) => {
      if (!curr.length) return [payRow(m, Math.max(0, total), true)];
      if (curr.some((p) => p.payment_method === m)) return curr;
      const at = curr.length - 1; // one row → change it; several → change the last
      return curr.map((p, i) => i === at ? { ...p, payment_method: m, reference_number: "", transfer_to_account: "", transfer_from_account: "", fee_mode: undefined, fee_value: undefined, proof_files: undefined } : p);
    });
  };
  const pickCredit = () => { payTouchedRef.current = true; setPayments([]); setCreditMode(true); };
  const addPayRow = () => {
    payTouchedRef.current = true;
    const usedM = new Set(payments.map((p) => p.payment_method));
    const next = ["cash", ...methodOptions.map((o) => o.value)].find((m) => !usedM.has(m)) ?? "cash";
    const rest = Math.max(0, +(total - payments.reduce((s, p) => s + (Number(p.amount) || 0), 0)).toFixed(2));
    setPayments([...payments.map((p) => ({ ...p, follow: false })), payRow(next, rest)]);
  };
  // the automatic cash row follows the total; a new invoice starts «نقدي» (the cashier picks «آجل» or another vessel)
  useEffect(() => {
    setPayments((curr) => curr.length === 1 && curr[0].follow && Math.abs(Number(curr[0].amount) - total) > 0.001
      ? [{ ...curr[0], amount: Math.max(0, total) }] : curr);
  }, [total]);
  useEffect(() => {
    if (items.length > 0 && !payTouchedRef.current && !creditMode)
      setPayments((curr) => curr.length ? curr : [payRow("cash", Math.max(0, total), true)]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length]);
  useEffect(() => {
    if (!branchId) return;
    // 0363: a shared wallet shows its whole balance (every branch pays from and receives on it)
    fetchSpendable(branchId).then((m) => setWallets(spendNumbers(m))).catch(() => {});
  }, [branchId]);

  /** «حفظ وجديد» / «جديد»: an empty invoice for the next customer (the stock held for this one is already released). */
  const resetForNew = () => {
    setItems([]); setCustomerId(""); setPayments([]); setCreditMode(false); setInvoiceNotes("");
    setInvoiceDiscountMode("amount"); setInvoiceDiscountInput(0); setExpandedKey(null); setSelectedKey(null);
    setReservations({}); setSearch(""); setCatalogSearch("");
    setInvoiceDate(new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }));
    draftIdRef.current = crypto.randomUUID();
    saleRequestIdRef.current = null;
    payTouchedRef.current = false;
    pendingKeyRef.current = null;
    lastKeyRef.current = null;
    localDraft.clear();
    setTimeout(() => searchInputRef.current?.focus(), 60);
  };
  const newInvoice = async () => {
    if (items.length && !window.confirm("هتفضّي الفاتورة الحالية وتبدأ فاتورة جديدة؟")) return;
    try { await releaseDraftReservations(draftIdRef.current, "cancelled"); } catch { /* the hold expires by itself */ }
    resetForNew();
  };
  const exportLines = () => {
    if (!items.length) { toast.error("أضف منتجات أولاً"); return; }
    exportToExcel("فاتورة بيع جديدة", [{ name: "الأصناف", rows: items.map((i, n) => ({
      "#": n + 1, "الصنف": i.product_name, "الكمية": i.quantity, "السعر": i.selling_price,
      "خصم السطر": i.line_discount, "الإجمالي": Math.max(0, i.quantity * i.selling_price - i.line_discount),
    })) }]);
  };

  // Recompute fee for each payment when amount/method/fees change
  useEffect(() => {
    setPayments((curr) => {
      let dirty = false;
      const next = curr.map((p) => {
        const fee = feeOf(p.payment_method, Number(p.amount) || 0, p.fee_mode, p.fee_value);
        const onCust = bearerOf(p.fee_mode) === "other" && fee > 0;   // 0394: the fee on the customer is our income
        if (fee !== p.fee_amount || onCust !== !!p.fee_on_customer) { dirty = true; return { ...p, fee_amount: fee, fee_on_customer: onCust }; }
        return p;
      });
      return dirty ? next : curr;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(payments.map((p) => [p.payment_method, p.amount, p.fee_mode, p.fee_value]))]);

  // 0394: a payment line holds what moved in the vessel; the invoice is credited the party amount
  const payParty = (p: { amount: number | string; fee_amount: number; fee_mode?: FeeMode }) =>
    partyAmount(Number(p.amount) || 0, Number(p.fee_amount) || 0, "in", bearerOf(p.fee_mode));
  const paymentsSum = useMemo(() => payments.reduce((s, p) => s + payParty(p), 0), [payments]);
  const companyFeeTotal = useMemo(
    () => payments.reduce((s, p) => s + (p.fee_on_customer ? 0 : (Number(p.fee_amount) || 0)), 0),
    [payments]
  );
  // Clamp credit to apply when total changes
  useEffect(() => {
    if (creditToApply > total) setCreditToApply(Math.max(0, total));
    if (creditToApply > customerCredit) setCreditToApply(Math.max(0, customerCredit));
  }, [total, customerCredit, creditToApply]);
  const creditRemaining = Math.max(0, total - paymentsSum - creditToApply);
  // Any shortfall is automatically treated as credit (آجل). Only block over-payment.
  const isCredit = creditMode || creditRemaining > 0.01;
  const paymentsValid = (paymentsSum + creditToApply) <= total + 0.01;

  // Auto-rescale scheduled installments whenever the credit remainder changes,
  // so partial payments by any method update the installment plan automatically.
  useEffect(() => {
    if (!isCredit || scheduleType !== "scheduled" || installments.length === 0) return;
    const sum = installments.reduce((s, r) => s + Number(r.amount || 0), 0);
    if (Math.abs(sum - creditRemaining) < 0.01) return;
    if (sum <= 0) {
      const each = Math.round((creditRemaining / installments.length) * 100) / 100;
      const next = installments.map((r, i) => ({
        ...r,
        amount: i === installments.length - 1
          ? Math.round((creditRemaining - each * (installments.length - 1)) * 100) / 100
          : each,
      }));
      setInstallments(next);
    } else {
      const ratio = creditRemaining / sum;
      let acc = 0;
      const next = installments.map((r, i) => {
        if (i === installments.length - 1) {
          return { ...r, amount: Math.max(0, Math.round((creditRemaining - acc) * 100) / 100) };
        }
        const v = Math.max(0, Math.round(Number(r.amount || 0) * ratio * 100) / 100);
        acc += v;
        return { ...r, amount: v };
      });
      setInstallments(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [creditRemaining, isCredit, scheduleType]);

  const isCashierOnly = !isAdmin && !hasRole("branch_manager") && !hasRole("accountant");

  // Create discount approval requests for the current invoice draft (total-% based)
  const sendDiscountApprovalRequest = async () => {
    if (!branchId || !user) return;
    setRequestingApproval(true);
    setBusy(true);
    try {
      const draftId = crypto.randomUUID();
      const draftPayload = {
        draft_id: draftId,
        items, customerId, payments,
        creditMode, scheduleType, installments,
      };
      const tenantId = (profile as any)?.tenant_id ?? null;
      // One row per line (carries full per-line context for admin display)
      const rows = items.filter((it) => it.line_discount > 0 || true).map((it) => {
        const base = it.quantity * it.selling_price;
        const lineTotal = Math.max(0, base - it.line_discount);
        const eff = lineTotal / Math.max(1, it.quantity);
        const orig = Math.max(it.market_price, it.selling_price, it.selling_price);
        const linePct = orig > 0 ? ((orig - eff) / orig) * 100 : 0;
        return {
          tenant_id: tenantId,
          branch_id: branchId,
          cashier_id: user.id,
          cashier_name: profile?.name ?? "كاشير",
          product_id: it.product_id,
          product_name: it.product_name,
          original_price: orig,
          requested_price: eff,
          discount_percent: +linePct.toFixed(2),
          quantity: it.quantity,
          status: "pending",
          draft_payload: { ...draftPayload, effective_pct: +effectiveDiscountPct.toFixed(2), allowed_pct: allowedPct, total_before: totalBeforeDiscount, total_discount: totalDiscountAmount },
        };
      });
      const { error } = await supabase.from("discount_approval_requests" as any).insert(rows);
      if (error) throw error;

      // Notify admins ONLY
      try {
        if (tenantId) {
          const adminIds = await getTenantAdmins(tenantId);
          const { data: br } = await supabase.from("branches").select("name").eq("id", branchId).maybeSingle();
          const branchName = (br as any)?.name ?? "—";
          await notifyMany(adminIds, {
            title: "طلب خصم جديد",
            body: `فرع ${branchName} — ${profile?.name ?? "كاشير"} طلب خصم ${effectiveDiscountPct.toFixed(1)}% على فاتورة بقيمة ${totalBeforeDiscount.toFixed(2)} جنيه (الحد ${allowedPct}%)`,
            type: "general",
            link: `/admin/discount-approvals`,
          });
        }
      } catch (e) { console.warn("notify admins failed", e); }
      toast.warning("تم إرسال طلب الموافقة للأدمن. الفاتورة محفوظة كمسودة وستُستكمل بعد الموافقة.");
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setRequestingApproval(false);
      setBusy(false);
    }
  };



  const submit = async () => {
    if (!items.length) return toast.error("أضف منتجات أولاً");
    if (!paymentsValid) return toast.error(`مجموع طرق الدفع (${formatEGP(paymentsSum)}) أكبر من الإجمالي (${formatEGP(total)})`);
    if (isCredit && creditRemaining > 0 && !customerId) return toast.error("اختر العميل لتسجيل المتبقي كآجل");
    if (backdateMissing()) return toast.error(BACKDATE_MISSING);   // 0381 «دخلت الدرج الآن؟»

    // بوابة الوردية: مفيش فواتير جديدة أثناء الإقفال الناعم أو قبل اعتماد العهدة
    if (!isAdmin) {
      try {
        const { fetchSaleGate } = await import("@/lib/shifts");
        const gate = await fetchSaleGate(branchId);
        if (!gate.allowed) {
          if (gate.reason === "handover_pending")
            return toast.error("العهدة لم تُعتمد من الإدارة بعد — لا يمكن إصدار فاتورة");
          if (gate.reason === "soft_close")
            return toast.error("الوردية قاربت على النفاد — البيع تم إيقافه، سوِّ الصندوق وأغلق الوردية");
          if (gate.reason === "no_shift")
            return toast.error("يجب أن تفتح وردية قبل البدء في البيع");
        }
      } catch { /* لو البوابة فشلت مانوقفش البيع */ }
    }


    // Validate electronic payments require ref + from + to account
    for (let i = 0; i < payments.length; i++) {
      const p = payments[i];
      if (p.payment_method === "cash" || p.payment_method === "credit_balance") continue;
      // 0244: رقم العملية optional; our account = one of the vessel's accounts when it has some
      const accErr = vesselAccountError({ method: p.payment_method, transfer_to_account: p.transfer_to_account, transfer_from_account: p.transfer_from_account });
      if (accErr) return toast.error(`دفعة #${i + 1}: ${accErr}`);
      if (!p.transfer_from_account?.trim())
        return toast.error(`دفعة #${i + 1}: أدخل رقم الحساب المحوَّل منه`);
      if (!p.transfer_to_account?.trim())
        return toast.error(`دفعة #${i + 1}: أدخل رقم الحساب المحوَّل إليه`);
      const feeQ = Number(p.amount) > 0 ? feeQuestionCheck([{ method: p.payment_method, mode: p.fee_mode }]) : null;
      if (feeQ) return toast.error(`دفعة #${i + 1}: ${feeQ}`);
    }


    if (isCredit && scheduleType === "scheduled" && creditRemaining > 0) {
      const sum = installments.reduce((s, i) => s + Number(i.amount || 0), 0);
      if (Math.abs(sum - creditRemaining) > 0.5) return toast.error("مجموع الأقساط لا يطابق المتبقي");
    }

    // === Discount Approval Flow ===
    // Load price floor; allowed % is already tracked in state (allowedPct)
    let priceFloor: "cost" | "market" | "none" = "cost";
    try {
      // المفتاح الصح هو discount_policy_global (اللي شاشة الإعدادات بتكتب فيه)
      const { data: s } = await supabase.from("settings").select("value").eq("key", "discount_policy_global").maybeSingle();
      const v: any = s?.value ?? {};
      if (v.min_price_floor) priceFloor = v.min_price_floor;
    } catch {}


    if (isCashierOnly) {
      // Block hard floor
      if (priceFloor !== "none") {
        for (const it of items) {
          const lineTotal = Math.max(0, it.quantity * it.selling_price - it.line_discount);
          const eff = lineTotal / Math.max(1, it.quantity);
          // 0303: the purchase-price floor is a permission now (below, for everyone); the market floor stays for cashiers
          if (priceFloor === "cost") continue;
          const floor = it.market_price;
          if (floor > 0 && eff < floor) {
            return toast.error(`«${it.product_name}» — السعر أقل من سعر السوق (${formatEGP(floor)})`);
          }
        }
      }
      // Detect TOTAL invoice discount % over limit → create approval requests, block save
      if (overLimit) {
        if (!resumeDraft) {
          await sendDiscountApprovalRequest();
          return;
        }
        // resumeDraft exists but still over threshold (rare) — block
        return toast.error(`أقصى خصم مسموح به ${allowedPct}%. عدّل الخصم أو اطلب موافقة جديدة.`);
      }
    }


    // 0303 (owner 2026-11-29): under the purchase price only with «البيع بأقل من سعر الشراء» (the owner opens it per
    // employee) — the server refuses it too; the owner / admins get a notification for every such sale
    {
      const below = belowCostLines(items);
      if (below.length && !canInBranch(SELL_BELOW_COST_KEY, branchId)) {
        // 0315 (owner 2026-12-03 «يستنى موافقتك»): ask the owner first; an approved request lets the same sale through once
        if (!canInBranch(SELL_BELOW_COST_REQUEST_KEY, branchId)) return toast.error(belowCostMessage(below[0], formatEGP));
        if (!(await belowCostApproved(below as any))) { await askBelowCost(); return; }
      }
    }

    // owner 2026-11-14 «يتشال»: no «تخصم من تحت حسابه؟» — the invoice records only the money really paid on it; the
    // customer's current account nets his old credit by itself (creditToApply stays 0)

    // owner 2026-12-11: «راجع قبل التنفيذ» (an employee the owner opened «الحفظ بدون صفحة المراجعة» for skips it)
    {
      const custName = customerId ? (customers.find((c) => c.id === customerId)?.name ?? "العميل") : "عميل نقدي";
      const mLabel = (m: string) => (methodOptions.find((o) => o.value === m)?.label ?? m).replace(/^[^\p{L}]+/u, "");
      const ok = await review({
        title: "فاتورة بيع",
        rows: [...reviewBase(invoiceDate, ""),
          { label: "العميل", value: custName },
          ...items.map((it) => ({ label: it.product_name, value: `${it.quantity} × ${formatEGP(it.selling_price)}${it.line_discount ? ` — خصم ${formatEGP(it.line_discount)}` : ""}` })),
          invoiceDiscount > 0 && { label: "خصم الفاتورة", value: formatEGP(invoiceDiscount) },
          vatAmount > 0 && { label: "الضريبة", value: formatEGP(vatAmount) },
          ...payments.filter((p) => Number(p.amount) > 0).map((p) => ({ label: `مدفوع ${mLabel(p.payment_method)}`, value: formatEGP(Number(p.amount)) })),
          creditRemaining > 0 && { label: "آجل على حسابه", value: formatEGP(creditRemaining) },
          { label: "ملاحظات", value: invoiceNotes.trim() }],
        amount: total, amountLabel: "إجمالي الفاتورة", day: invoiceDate,
        effects: [{ label: "المخزن", after: `−${items.reduce((t, i) => t + Number(i.quantity), 0)} قطعة (${items.length} صنف)` },
          creditRemaining > 0 && customerId && { label: `حساب ${custName}`, after: `+${formatEGP(creditRemaining)} مدين` }].filter(Boolean) as any,
      });
      if (!ok) return;
    }

    setBusy(true);
    try {
      const custId = customerId || null;
      // إذا لم يُدخل الكاشير أي دفعة فالفاتورة فعلياً آجل — لا نسمّيها "نقدي"
      // الرصيد المسبق لا يحرّك الخزينة: لو مفيش دفعات فعلية نبعت قائمة فاضية
      // (مش null) عشان process_sale ما يفترضش إن الفاتورة كلها اتدفعت كاش.
      const usesPrepaid = creditToApply > 0;
      const primaryMethod =
        payments.length > 0
          ? payments[0].payment_method
          : creditRemaining > 0
            ? "credit"
            : usesPrepaid
              ? "credit_balance"
              : "cash";

      if (!saleRequestIdRef.current) saleRequestIdRef.current = crypto.randomUUID();
      const payload = {
        p_client_request_id: saleRequestIdRef.current,
        p_branch_id: branchId!,
        p_customer_id: custId,
        p_subtotal: subtotal,
        p_discount_amount: invoiceDiscount,
        p_discount_percent: subtotal > 0 ? +((invoiceDiscount / subtotal) * 100).toFixed(2) : 0,
        p_discount_reason: invoiceDiscount > 0 ? `خصم إجمالي الفاتورة (${invoiceDiscountMode === "amount" ? "مبلغ" : "%"})` : null,
        p_total: total,
        p_payment_method: primaryMethod,
        p_items: items as any,
        p_payments: payments.map(({ proof_files: _pf, follow: _fo, ...p }) => ({ ...p, amount: payParty(p), fee_on_customer: !!p.fee_on_customer, received_by_name: profile?.name ?? p.received_by_name })), // دائمًا قائمة (قد تكون فارغة) — لا افتراض للدفع النقدي؛ المستلم = الحساب الذي داخل (السيرفر بيكتبه أيضاً)
        p_vat_rate: vatEnabled ? Number(vatRate) || 0 : 0,
        p_vat_amount: vatAmount,
        p_invoice_date: invoiceDate || null,
      };


      if (!navigator.onLine) {
        await enqueueSale(payload);
        toast.success("لا يوجد اتصال — تم حفظ الفاتورة محلياً وستُرفع تلقائياً");
        nav(`/branch/${branchId}/sales`);
        return;
      }

      // حفظ ذري: الفاتورة + الخزينة + الملاحظات + المستلم + الرصيد السابق في معاملة واحدة
      const proofSince = proofClock();
      await countLink.arm("sale");
      const { data: invId, error: rpcErr } = await supabase.rpc("process_sale_once" as any, {
        ...payload,
        p_recipient: recipientName.trim() || null,
        p_notes: invoiceNotes.trim() || null,
        p_credit_to_apply: creditToApply > 0 && custId ? creditToApply : 0,
        p_received_by_name: profile?.name ?? null,
      });
      if (rpcErr) {
        if (rpcErr.message?.includes("Failed to fetch") || rpcErr.message?.includes("NetworkError")) {
          await enqueueSale(payload);
          toast.success("انقطع الاتصال — تم حفظ الفاتورة محلياً");
          nav(`/branch/${branchId}/sales`);
          return;
        }
        throw rpcErr;
      }
      await countLink.link("sale", invId as string);

      // === Profit/pricing columns + approved discount requests ===
      // Computed on the server from the saved lines (finalize_sale_pricing, SEC-004); stock and FIFO
      // layers are handled inside process_sale. Non-fatal: the sale itself is already saved.
      try {
        const { error: fpErr } = await (supabase.rpc as any)("finalize_sale_pricing", {
          p_invoice_id: invId as string,
          p_discount_request_ids: resumeDraft?.requestIds ?? [],
        });
        if (fpErr) console.warn("profit update failed:", fpErr.message);
        if (resumeDraft) setResumeDraft(null);
      } catch (e: any) {
        console.warn("profit update failed:", e);
      }

      // المستلم والملاحظات والرصيد المسبق اتحفظوا جوه process_sale_once → process_sale_full
      await attachPaymentProofs(payments.map((p) => ({ files: p.proof_files, method: p.payment_method, amount: payParty(p),
        alt: Number(p.amount), branchId })), proofSince);

      await logAudit({
        userId: user!.id, userName: profile!.name, branchId, action: "CREATE",
        entity: "Invoice", entityId: invId as string, details: { total },
      });

      // Create payment plan for credit remainder (auto-triggered on any shortfall)
      if (isCredit && creditRemaining > 0 && custId) {
        try {
          const cust = customers.find((c) => c.id === custId) ?? (await getContactsByIds(branchId, [custId]))[0];
          await createPaymentPlanWithInitial({
            branchId: branchId!,
            entityType: "customer",
            entityId: custId,
            entityName: cust?.name ?? "عميل",
            totalAmount: creditRemaining,
            referenceType: "invoice",
            referenceId: invId as string,
            state: { ...defaultPlan(), mode: "credit", scheduleType, installments },
            direction: "in",
            createdBy: user!.id,
          });
        } catch (e: any) {
          toast.error("الفاتورة تم تسجيلها لكن خطة الأقساط فشلت: " + e.message);
        }
      }

      syncPendingSales(true);

      // Release all reservations as completed (stock decrement happens server-side via process_sale)
      try { await releaseDraftReservations(draftIdRef.current, "completed"); } catch {}


      saleRequestIdRef.current = null;
      localDraft.clear();
      if (newAfterSaveRef.current) {
        // «حفظ وجديد» (F10): the saved invoice opens from the message, the screen is empty for the next customer
        newAfterSaveRef.current = false;
        docSuccess({
          title: "تم حفظ الفاتورة — فاتورة جديدة جاهزة",
          description: isCredit && creditRemaining > 0 ? `متبقي ${formatEGP(creditRemaining)} كآجل` : "تم تحصيل المبلغ بالكامل",
          amount: total,
          action: { label: "فتح الفاتورة", onClick: () => nav(`/branch/${branchId}/sales/${invId}`) },
        });
        resetForNew();
        return;
      }
      docSuccess({
        title: "تم إنشاء فاتورة البيع بنجاح",
        description: isCredit && creditRemaining > 0 ? `متبقي ${formatEGP(creditRemaining)} كآجل` : "تم تحصيل المبلغ بالكامل",
        amount: total,
        action: { label: "فتح الفاتورة", onClick: () => nav(`/branch/${branchId}/sales/${invId}`) },
      });
      nav(`/branch/${branchId}/sales/${invId}${printAfterSaveRef.current ? "?print=1" : pdfAfterSaveRef.current ? "?pdf=1" : ""}`);
    } catch (e: any) {
      newAfterSaveRef.current = false;
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };
  const saveAs = (mode: "open" | "new" | "print" | "pdf") => {
    if (!canSubmit) { toast.error(items.length ? "الفاتورة غير جاهزة للحفظ بعد — راجع المبالغ أو الخصم" : "أضف منتجات أولاً"); return; }
    printAfterSaveRef.current = mode === "print";
    pdfAfterSaveRef.current = mode === "pdf";
    newAfterSaveRef.current = mode === "new";
    submit();
  };

  // ===== Keyboard shortcuts (owner 2026-11-16; keys and texts in src/lib/saleShortcuts.ts) =====
  const lastKeyRef = useRef<string | null>(null);
  const canSubmit = !(busy || !items.length || hasLoss || !paymentsValid || (overLimit && isCashierOnly));
  const lastItemKey = () => {
    const k = lastKeyRef.current;
    if (k && items.some((i) => itemKey(i) === k)) return k;
    return items.length ? itemKey(items[items.length - 1]) : null;
  };
  const addFromSearch = () => {
    const term = search.trim();
    if (!term) return;
    const exact = products.find((p: any) => p.sku && String(p.sku).toLowerCase() === term.toLowerCase());
    const pick = exact ?? filtered[Math.min(activeIdx, filtered.length - 1)];
    if (!pick) { toast.error(`لا يوجد صنف بـ «${term}»`); return; }
    lastKeyRef.current = pick.id;
    addItem(pick);
    setSearch("");
    searchInputRef.current?.focus();
  };
  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActiveIdx((i) => moveIndex(i, 1, filtered.length)); }
    else if (e.key === "ArrowUp" && !search && items.length) { e.preventDefault(); focusLine(itemKey(items[items.length - 1]), "qty"); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActiveIdx((i) => moveIndex(i, -1, filtered.length)); }
    else if (e.key === "Enter") { e.preventDefault(); addFromSearch(); }
    else if (e.key === "Escape") { e.preventDefault(); if (search) setSearch(""); else (e.target as HTMLInputElement).blur(); }
    // the search box keeps the focus after adding: while it is EMPTY, + − Delete act on the last item
    else if (!search && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const action = saleShortcut(e.nativeEvent, false);
      if (action === "qty_up" || action === "qty_down" || action === "remove_last") { e.preventDefault(); runShortcutRef.current(action); }
    }
  };
  const runShortcut = (action: ReturnType<typeof saleShortcut>) => {
    switch (action) {
      case "search":
        setOpenSections((s) => ({ ...s, products: true }));
        setTimeout(() => { searchInputRef.current?.focus(); searchInputRef.current?.select(); }, 0);
        return;
      case "customer":
        setOpenSections((s) => ({ ...s, customer: true }));
        setTimeout(() => (document.querySelector("#sale-customer [role=combobox]") as HTMLElement | null)?.click(), 0);
        return;
      case "payment":
        setOpenSections((s) => ({ ...s, payment: true }));
        if (!payments.length && total > 0) addPayment();
        setTimeout(() => { const el = document.querySelector("[data-pay-amount]") as HTMLInputElement | null; el?.focus(); el?.select(); }, 50);
        return;
      case "qty_up": case "qty_down": {
        const k = lastItemKey(); if (!k) return;
        const it = items.find((i) => itemKey(i) === k)!;
        updateQty(k, action === "qty_up" ? Number(it.quantity || 0) + 1 : Math.max(1, Number(it.quantity || 0) - 1));
        return;
      }
      case "remove_last": { const k = lastItemKey(); if (k) updateQty(k, 0); return; }
      // the line box being typed is committed first (afterTyping), then the NEWEST saveAs runs
      case "save": afterTyping(() => saveAsRef.current("open")); return;
      case "save_print": afterTyping(() => saveAsRef.current("print")); return;
      case "save_new": afterTyping(() => saveAsRef.current("new")); return;
      case "qty": focusLine(selectedKey && items.some((i) => itemKey(i) === selectedKey) ? selectedKey : lastItemKey(), "qty"); return;
      case "price": focusLine(selectedKey && items.some((i) => itemKey(i) === selectedKey) ? selectedKey : lastItemKey(), "price"); return;
      case "discount": {
        const el = document.getElementById("invoice-discount") as HTMLInputElement | null;
        el?.focus(); el?.select();
        return;
      }
      case "remove_line": {
        const k = selectedKey && items.some((i) => itemKey(i) === selectedKey) ? selectedKey : lastItemKey();
        if (k) { updateQty(k, 0); setSelectedKey(null); backToSearch(); }
        return;
      }
      case "help": setShortcutsOpen(true); return;
    }
  };
  const runShortcutRef = useRef(runShortcut);
  runShortcutRef.current = runShortcut;
  const saveAsRef = useRef(saveAs);
  saveAsRef.current = saveAs;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      // another window (dialog) is open → leave its keys alone, except saving is never triggered from inside one
      if (document.querySelector("[role=dialog][data-state=open]")) return;
      const action = saleShortcut(e, isTyping(document.activeElement));
      if (!action) return;
      e.preventDefault();
      runShortcutRef.current(action);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const selKey = selectedKey && items.some((i) => itemKey(i) === selectedKey) ? selectedKey : null;
  const restAfterPay = Math.max(0, +(total - paymentsSum).toFixed(2));
  const payOptions = methodOptions.map((o) => ({ value: o.value, label: o.value === "cash" ? "نقدي (الدرج)" : o.label.replace(/^\p{Extended_Pictographic}️?\s*/u, ""), direct: (o as any).direct ?? null }));

  return (
    <BranchLayout>
      <h1 className="sr-only">فاتورة بيع جديدة</h1>
      <DocTypeTabs current="sale" branchId={branchId!} onShortcuts={() => setShortcutsOpen(true)}
        extra={myShiftOpen ? (
          <Button variant="outline" size="sm" className="shrink-0 gap-1 whitespace-nowrap" onClick={() => nav(`/branch/${branchId}/shifts/close`)}>
            <DoorClosed className="w-4 h-4" /> إغلاق الوردية
          </Button>
        ) : null} />
      {myShiftDiff && (
        <div className="mb-3 rounded-lg border border-warning/40 bg-warning/10 p-2.5 text-sm flex flex-wrap items-center gap-2">
          <span className="font-bold">فرق عهدة وردية مفتوح</span>
          <span className="text-muted-foreground">البيع مستمر، ويمكنك تسجيل المستند الناقص لتصحيحه.</span>
          <Button size="sm" variant="outline" className="h-8 mr-auto" onClick={() => nav(`/branch/${branchId}/shifts/open`)}>صفحة الوردية</Button>
        </div>
      )}
      <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto" dir="rtl">
          <DialogHeader><DialogTitle>اختصارات شاشة البيع</DialogTitle></DialogHeader>
          <ShortcutsGuide compact />
          <div className="text-xs text-muted-foreground">الشرح الكامل: علامة (؟) فوق ← تابة «اختصارات».</div>
        </DialogContent>
      </Dialog>

      {localDraft.draft && !localDraftDismissed && items.length === 0 && (
        <DraftRestoreBar
          savedAt={localDraft.draft.savedAt}
          summary={restoringLocal ? "جاري الاسترجاع..." : `${localDraft.draft.data.items?.length ?? 0} صنف`}
          onRestore={restoreLocalDraft}
          onDismiss={() => { setLocalDraftDismissed(true); localDraft.clear(); }}
        />
      )}

      {resumeDraft && (
        <div className="rounded-xl p-3 mb-3 border-2 border-success bg-success/5 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-success" />
            <div>
              <div className="font-bold text-success">تمت الموافقة على طلب الخصم</div>
              <div className="text-xs text-muted-foreground">فاتورتك السابقة جاهزة للاستكمال — اضغط لاسترجاع الأصناف</div>
            </div>
          </div>
          <Button onClick={loadDraftIntoForm} disabled={restoringDraft} className="bg-success hover:bg-success/90 text-success-foreground">
            {restoringDraft ? <><Loader2 className="w-4 h-4 ml-1 animate-spin" /> جاري التحقق من المخزون…</> : "استرجاع الفاتورة وإتمامها"}
          </Button>
        </div>
      )}

      <InvoiceLayout
        main={<>
          {/* ============ العميل والتاريخ ============ */}
          <DocHeader testId="sale-party"
            party={<div id="sale-customer">
              <FieldLabel hint="F4">العميل (اختياري)</FieldLabel>
              <div className="flex gap-2">
                <CustomerSelect className="flex-1 min-w-0" branchId={branchId} value={customerId} onChange={(id, c) => { setCustomerId(id); if (c) setCustomers((prev) => [...prev.filter((x) => x.id !== c.id), c]); }} />
                {canInBranch("customers.create", branchId) && (
                  <Button type="button" variant="outline" size="icon" className="shrink-0" onClick={() => setNewCustOpen(true)} title="إضافة عميل جديد">
                    <UserPlus className="w-4 h-4" />
                  </Button>
                )}
              </div>
            </div>}
            date={<InvoiceDateInput value={invoiceDate} onChange={setInvoiceDate} />}
            // the customer's ONE current balance, display only (owner PDF 2.5)
            below={customerId && accountNet ? <CurrentBalance net={accountNet.net} scope={accountNet.scope} testId="sale-balance" /> : null}
          />

          {/* ============ الأصناف ============ */}
          <Panel testId="sale-lines">
            <div className="flex flex-wrap items-center gap-1.5 mb-2">
              {([["stock", "منتجات المخزن", Search], ["catalog", "قائمة الأسعار", BookmarkPlus]] as const).map(([v, label, Icon]) => (
                <button key={v} type="button" onClick={() => setPickTab(v)} aria-pressed={pickTab === v}
                  className={`rounded-md border px-2.5 py-1 text-xs whitespace-nowrap inline-flex items-center gap-1 ${pickTab === v ? "bg-success/15 text-success border-success/40 font-bold" : "bg-background border-border hover:bg-muted"}`}>
                  <Icon className="w-3.5 h-3.5" /> {label}
                </button>
              ))}
              <button type="button" onClick={() => setCameraOpen(true)}
                className="rounded-md border border-border bg-background px-2.5 py-1 text-xs whitespace-nowrap inline-flex items-center gap-1 hover:bg-muted">
                <Camera className="w-3.5 h-3.5" /> كاميرا
              </button>
              <button type="button" onClick={() => setScannerMode((x) => !x)} aria-pressed={scannerMode}
                className={`rounded-md border px-2.5 py-1 text-xs whitespace-nowrap inline-flex items-center gap-1 ${scannerMode ? "bg-primary text-primary-foreground border-primary" : "bg-background border-border hover:bg-muted"}`}>
                <ScanLine className="w-3.5 h-3.5" /> {scannerMode ? "الباركود مُفعّل" : "باركود"}
              </button>
            </div>

            {scannerMode && (
              <div className="mb-2 p-2 rounded-lg bg-primary/5 border border-primary/20 flex items-center gap-2">
                <ScanLine className="w-4 h-4 text-primary animate-pulse" />
                <Input ref={scannerInputRef} value={scanBuffer} onChange={(e) => setScanBuffer(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleScan(scanBuffer); setScanBuffer(""); } }}
                  placeholder="امسح الباركود الآن..." className="h-8 font-mono text-sm" dir="ltr" />
              </div>
            )}

            {pickTab === "stock" ? (
              <div className="relative">
                <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input placeholder="ابحث بالاسم أو الكود (F2) ← Enter ← الكمية ← السعر" value={search}
                  onChange={(e) => setSearch(e.target.value)} className="pr-10 h-10 border-success/50" autoFocus
                  ref={searchInputRef} onKeyDown={onSearchKey} data-testid="sale-search" />
              </div>
            ) : (
              <div className="space-y-1">
                <div className="relative">
                  <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input placeholder="ابحث في قائمة الأسعار بالاسم / الموديل / المورد" value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)} className="pr-10 h-10" />
                </div>
                <div className="text-[11px] text-muted-foreground">لو الصنف غير موجود في المخزن، احجزه للعميل من قائمة أسعار الموردين حتى تصل البضاعة.</div>
              </div>
            )}

            {/* search results — compact rows, ↓ ↑ and Enter */}
            {pickTab === "stock" && search && (
              <div className="mt-1 rounded-lg border border-border max-h-72 overflow-y-auto divide-y divide-border" data-testid="sale-results">
                {filtered.length === 0 ? (
                  <div className="p-4 text-center text-muted-foreground text-sm">لا توجد منتجات مطابقة</div>
                ) : filtered.map((p, hitIdx) => {
                  const avail = availability[p.id] ?? Number(p.quantity || 0);
                  const minLevel = Number((p as any).min_stock_level ?? p.low_stock_alert ?? 5);
                  const tone = avail <= 0 ? "text-destructive" : avail <= minLevel ? "text-warning" : "text-success";
                  return (
                    <button key={p.id} type="button" data-sale-hit={hitIdx} onClick={() => addItem(p)}
                      className={`w-full text-right flex items-center gap-3 px-3 py-2 hover:bg-muted/60 ${hitIdx === activeIdx ? "bg-primary/10 ring-1 ring-inset ring-primary" : ""}`}>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold truncate">{p.name}</div>
                        <div className="text-[11px] text-muted-foreground font-mono truncate flex items-center gap-1.5">
                          <span>{p.sku}</span>{p.color && <ColorChip name={p.color} />}
                          {showCost && Number(p.cost_price) > 0 && <span className="font-sans">· شراء {formatEGP(p.cost_price)}</span>}
                        </div>
                      </div>
                      <span className={`text-xs whitespace-nowrap ${tone}`}>متاح {avail}</span>
                      <span className="text-sm font-bold tabular-nums whitespace-nowrap">{formatEGP(p.selling_price)}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {pickTab === "catalog" && catalogSearch && (
              <div className="mt-1 rounded-lg border border-border max-h-72 overflow-y-auto divide-y divide-border">
                {filteredCatalog.length === 0 ? (
                  <div className="p-4 text-center text-muted-foreground text-sm">لا توجد نتائج في القائمة</div>
                ) : filteredCatalog.map((c: any) => (
                  <div key={c.id} className="flex items-center gap-3 px-3 py-2">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-semibold truncate">{c.product_name}</div>
                      <div className="text-[11px] text-muted-foreground truncate">{c.supplier_name}{c.model_code ? ` · ${c.model_code}` : ""}</div>
                    </div>
                    <span className="text-sm font-bold tabular-nums whitespace-nowrap">{formatEGP(c.display_price)}</span>
                    <Button size="sm" variant="outline" className="h-7 gap-1" onClick={() => setPreOrderItem(c)}><BookmarkPlus className="w-3 h-3" /> حجز</Button>
                  </div>
                ))}
              </div>
            )}

            {/* the lines */}
            {items.length === 0 ? (
              <div className="mt-3 p-6 text-center text-muted-foreground text-sm border border-dashed border-border rounded-lg">
                <Package className="w-8 h-8 mx-auto mb-1 opacity-40" /> ابحث عن منتج لإضافته للفاتورة
              </div>
            ) : (<>
              <div className="hidden md:block mt-3 overflow-x-auto rounded-lg border border-border">
                <table className="invoice-lines-table w-full text-sm table-fixed border-collapse" data-no-resize data-testid="sale-lines-table"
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
                      const k = itemKey(i);
                      const lineTotal = Math.max(0, i.quantity * i.selling_price - i.line_discount);
                      const effUnit = lineTotal / Math.max(1, i.quantity);
                      const isLoss = i.cost_price > 0 && effUnit < i.cost_price;
                      const lineProfit = (i.selling_price - i.cost_price) * i.quantity - i.line_discount;
                      const avail = availability[i.product_id] ?? Number(products.find((p: any) => p.id === i.product_id)?.quantity ?? 0);
                      const r = reservations[i.product_id];
                      const msLeft = r ? new Date(r.expires_at).getTime() - nowTick : null;
                      return (
                        <tr key={k} onFocusCapture={() => { setSelectedKey(k); lastKeyRef.current = k; }} onClick={() => setSelectedKey(k)}
                          className={`border-t border-border align-middle ${isLoss ? "bg-destructive/5" : ""} ${selKey === k ? "outline outline-1 -outline-offset-1 outline-primary/60" : ""}`}>
                          <td className="p-2 text-muted-foreground tabular-nums">{n + 1}</td>
                          <td className="p-2 min-w-0">
                            <div className="font-semibold leading-snug line-clamp-2 [overflow-wrap:anywhere]" title={i.product_name}>{i.product_name}</div>
                            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                              {i.color && <ColorChip name={i.color} />}
                              {showCost && <span>شراء {formatEGP(i.cost_price)}</span>}
                              {msLeft != null && msLeft <= 0 && <span className="text-destructive">انتهى الحجز — أعد إضافة الصنف</span>}
                              {msLeft != null && msLeft > 0 && msLeft <= 5 * 60000 && <span className="text-warning">الحجز ينتهي خلال {Math.ceil(msLeft / 60000)} د</span>}
                            </div>
                          </td>
                          <td className={`p-2 text-center tabular-nums ${avail <= 0 ? "text-destructive" : ""}`}>{avail}</td>
                          <td className="p-1.5">
                            <LineNumberInput label={`كمية ${i.product_name}`} integer min={1} value={i.quantity} dataKey={{ "data-line-qty": k }}
                              onCommit={(q) => updateQty(k, q)} onEnter={() => focusLine(k, "price")} onEscape={() => cancelPending(k)}
                              onUp={() => focusLine(prevLineKey(k), "qty")} />
                            <PackStepper qty={i.quantity} product={products.find((p: any) => p.id === i.product_id)} onChange={(q) => updateQty(k, q)}
                              piecePrice={i.selling_price}
                              onApplyDiscount={(d) => setItems(items.map((x) => itemKey(x) === k ? { ...x, discount_mode: "amount", discount_input: d, line_discount: Math.min(d, x.quantity * x.selling_price) } : x))} />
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
                              <AmountModeSwitch compact mode={i.discount_mode} onChange={(m) => setDiscountMode(k, m)} />
                            </div>
                          </td>
                          {showCost && <td className={`p-1 text-center text-[13px] tabular-nums font-semibold ${lineProfit >= 0 ? "text-success" : "text-destructive"}`}>{formatEGP(lineProfit)}</td>}
                          <td className="p-1 text-center font-bold tabular-nums">{formatEGP(lineTotal)}</td>
                          <td className="p-1 text-center">
                            <button type="button" onClick={() => updateQty(k, 0)} className="p-1 text-destructive" aria-label={`حذف ${i.product_name}`} title="حذف السطر (F8)"><Trash2 className="w-4 h-4" /></button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* phone: one card per line */}
              <div className="md:hidden mt-3 divide-y divide-border rounded-lg border border-border">
                {items.map((i) => {
                  const k = itemKey(i);
                  const lineTotal = Math.max(0, i.quantity * i.selling_price - i.line_discount);
                  const open = expandedKey === k;
                  return (
                    <div key={`m-${k}`} className="p-3">
                      <button type="button" className="w-full flex items-start gap-2 text-right" onClick={() => setExpandedKey(open ? null : k)}>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-semibold leading-snug break-words">{i.product_name}</div>
                          <div className="text-xs text-muted-foreground tabular-nums">{i.quantity} × {formatEGP(i.selling_price)}{i.line_discount > 0 ? ` − ${formatEGP(i.line_discount)}` : ""}</div>
                        </div>
                        <div className="text-sm font-bold tabular-nums">{formatEGP(lineTotal)}</div>
                      </button>
                      {open && (
                        <div className="mt-2 grid grid-cols-3 gap-2">
                          <div><div className="text-[11px] text-muted-foreground mb-0.5">الكمية</div>
                            <div className="flex items-center rounded-md border border-border overflow-hidden">
                              <button type="button" onClick={() => updateQty(k, Math.max(1, Number(i.quantity || 0) - 1))} className="px-2 py-1.5"><Minus className="w-3.5 h-3.5" /></button>
                              <span className="flex-1 text-center tabular-nums">{i.quantity}</span>
                              <button type="button" onClick={() => updateQty(k, Number(i.quantity || 0) + 1)} className="px-2 py-1.5"><Plus className="w-3.5 h-3.5" /></button>
                            </div>
                          </div>
                          <div><div className="text-[11px] text-muted-foreground mb-0.5">السعر</div>
                            <LineNumberInput label={`سعر ${i.product_name}`} step="0.01" value={i.selling_price} onCommit={(v) => updatePrice(k, v)} />
                          </div>
                          <div><div className="text-[11px] text-muted-foreground mb-0.5">خصم</div>
                            <Input type="number" min="0" step="0.01" value={i.discount_input || ""} onChange={(e) => setDiscountInput(k, parseFloat(e.target.value) || 0)} className="h-8 text-center" />
                          </div>
                          <button type="button" onClick={() => updateQty(k, 0)} className="col-span-3 text-xs text-destructive inline-flex items-center gap-1"><Trash2 className="w-3.5 h-3.5" /> حذف الصنف</button>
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
                <Textarea value={invoiceNotes} onChange={(e) => setInvoiceNotes(e.target.value)} placeholder="أي ملاحظات..."
                  rows={1} maxLength={300} className="text-sm resize-none min-h-9" />
              </div>
              <div><FieldLabel>المستلم</FieldLabel><LockedRecipientInput value={recipientName} className="" /></div>
            </div>
          </Panel>
        </>}

        aside={<>
          <SumSection n={1} title="الحساب">
            <SumRow label="مجموع الأصناف" value={formatEGP(subtotal)} />
            <SumRow label={<>الخصم <span dir="ltr" className="text-[10px] text-muted-foreground">(F7)</span></>}
              control={<AmountModeSwitch mode={invoiceDiscountMode} onChange={setInvoiceDiscountMode} />}
              value={<Input id="invoice-discount" type="number" min={0} step="0.01" value={invoiceDiscountInput || ""} placeholder="0"
                onChange={(e) => setInvoiceDiscountInput(Math.max(0, Number(e.target.value) || 0))}
                className="h-8 text-left tabular-nums" disabled={items.length === 0} aria-label="خصم الفاتورة" />} />
            {invoiceDiscount > 0 && <SumRow label="بعد الخصم" value={formatEGP(subtotalAfterInvoiceDiscount)} valueClass="text-muted-foreground" />}
            <SumRow className="rounded-md bg-primary/5 px-2"
              label={<label className="inline-flex items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={vatEnabled} onChange={(e) => setVatEnabled(e.target.checked)} className="w-4 h-4" /> القيمة المضافة</label>}
              control={vatEnabled ? <span className="inline-flex items-center gap-0.5"><Input type="number" min={0} max={100} step="0.01" value={vatRate}
                onChange={(e) => setVatRate(Number(e.target.value) || 0)} className="h-7 w-14 px-1 text-center" aria-label="نسبة الضريبة" />%</span> : null}
              value={formatEGP(vatEnabled ? vatAmount : 0)} />
            {showCost && items.length > 0 && (
              <div className="mt-1 pt-1 border-t border-dashed border-border">
                <PermPart page="sales" part="cost_total"><SumRow label="إجمالي التكلفة" value={formatEGP(totalCost)} valueClass="text-muted-foreground" /></PermPart>
                <PermPart page="sales" part="net_profit"><SumRow label="صافي الربح" value={canViewNetProfit ? formatEGP(totalProfit) : NET_PROFIT_MASK}
                  valueClass={!canViewNetProfit ? "text-muted-foreground" : totalProfit >= 0 ? "text-success font-bold" : "text-destructive font-bold"} /></PermPart>
                <PermPart page="sales" part="profit_pct"><SumRow label="نسبة الربح" value={canViewNetProfit ? `${profitPct.toFixed(2)}%` : "---"}
                  valueClass={!canViewNetProfit ? "text-muted-foreground" : totalProfit >= 0 ? "text-success" : "text-destructive"} /></PermPart>
              </div>
            )}
          </SumSection>

          <TotalBand tone="green" label="الإجمالي" value={total} testId="sale-total" />

          {items.length > 0 && (
            <PermPart page="sales" part="discount_bar"><div className={`rounded-xl border p-2.5 text-xs space-y-1 ${overLimit ? "border-destructive bg-destructive/5" : "border-success/40 bg-success/5"}`}>
              <div className="flex justify-between"><span className="text-muted-foreground">نسبة الخصم الفعلية</span><span className={`font-bold ${overLimit ? "text-destructive" : "text-success"}`}>{effectiveDiscountPct.toFixed(2)}%</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">الحد المسموح للفرع</span><span className="font-bold">{Number(allowedPct).toFixed(2)}%</span></div>
              {overLimit && <div className="font-bold text-destructive">تجاوزت الحد المسموح بـ {(effectiveDiscountPct - allowedPct).toFixed(2)}%</div>}
            </div></PermPart>
          )}

          {overLimit && isCashierOnly && !bannerDismissed && !resumeDraft && (
            <div className="rounded-xl p-3 border-2 border-destructive bg-destructive/5 space-y-2">
              <div className="flex items-start gap-2 text-destructive text-sm font-bold">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                نسبة الخصم {effectiveDiscountPct.toFixed(1)}% تتجاوز الحد المسموح {Number(allowedPct).toFixed(1)}% — عدّل الخصم أو اطلب موافقة المدير
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" className="flex-1" onClick={() => setBannerDismissed(true)}>تعديل الخصم</Button>
                <Button variant="destructive" size="sm" className="flex-1" disabled={requestingApproval} onClick={sendDiscountApprovalRequest}>
                  {requestingApproval ? <Loader2 className="w-4 h-4 animate-spin" /> : "طلب موافقة"}
                </Button>
              </div>
            </div>
          )}

          {lossItems.length > 0 && (
            <div data-testid="below-cost-box" className={`p-3 rounded-xl text-xs ${hasLoss ? "bg-destructive/10 border border-destructive/30 text-destructive" : "bg-warning/10 border border-warning/40 text-warning"}`}>
              <div className="flex items-center gap-2 font-bold mb-1">
                <AlertTriangle className="w-4 h-4" /> {hasLoss ? "لا يمكن إصدار الفاتورة" : "بيع بأقل من سعر الشراء"}
              </div>
              <div>بأقل من سعر الشراء: {lossItems.map((i) => i.product_name).join("، ")}</div>
              <div className="mt-1">{hasLoss
                ? "عدّل السعر أو خفّض الخصم — البيع بأقل من سعر الشراء محتاج صلاحية يفتحها المالك."
                : "مسموحلك — والمالك سيصله إشعار بهذه الفاتورة."}</div>
            </div>
          )}

          <BackdateDrawerQuestion branchId={branchId} date={invoiceDate} direction="in"
            cashAmount={payments.filter((p) => p.payment_method === "cash").reduce((t, p) => t + (Number(p.amount) || 0), 0)} />
          <PaymentVessels title="الدفع (يدخل إلينا)" hint={<OptionHint {...HINTS.salePayment} testId="hint-sale-payment" />} options={payOptions}
            rows={payments.map((p) => ({ method: p.payment_method, amount: Number(p.amount) || 0 }))} total={total}
            creditActive={creditMode || payments.length === 0} creditHint="المبلغ كله على حساب العميل — لازم تختار العميل"
            onPick={pickMethod} onCredit={pickCredit}
            onAmount={(idx, v) => { payTouchedRef.current = true; updatePayment(idx, { amount: v, follow: false }); }}
            onRemove={(idx) => { payTouchedRef.current = true; removePayment(idx); }}
            onAddRow={addPayRow}
            rowNote={(idx) => {
              const b = wallets?.[payments[idx]?.payment_method];
              return b != null ? <div className="text-[11px] text-muted-foreground tabular-nums">رصيد {formatEGP(b)}</div> : null;
            }}
            details={(idx) => {
              const p = payments[idx];
              if (!p || p.payment_method === "cash") return null;
              return (
                <div className="mt-1.5 grid grid-cols-2 gap-1.5 rounded-md bg-muted/40 p-2">
                  <div className="col-span-2"><FieldLabel>حسابنا اللي وصلت عليه *</FieldLabel>
                    <VesselAccountSelect method={p.payment_method} value={p.transfer_to_account} className="h-8"
                      onChange={(v) => updatePayment(idx, { transfer_to_account: v })} placeholder={defaultBankAccount || "حسابنا الذي وصل عليه"} /></div>
                  <div><FieldLabel>المحوَّل منه *</FieldLabel>
                    <Input dir="ltr" className="h-8 text-right" placeholder={customerLastFromAccount || "حساب العميل"} value={p.transfer_from_account}
                      onChange={(e) => updatePayment(idx, { transfer_from_account: e.target.value })} /></div>
                  <div><FieldLabel>رقم العملية</FieldLabel>
                    <Input className="h-8" placeholder="اختياري" value={p.reference_number} onChange={(e) => updatePayment(idx, { reference_number: e.target.value })} /></div>
                  <div className="col-span-2"><PaymentProofInput compact files={p.proof_files} onChange={(f) => updatePayment(idx, { proof_files: f })} /></div>
                  <div className="col-span-2">
                    <FeeField compact method={p.payment_method} amount={Number(p.amount) || 0} mode={p.fee_mode} value={p.fee_value}
                      direction="in" vesselLabel={methodOptions.find((o) => o.value === p.payment_method)?.label ?? payMethodLabel(p.payment_method)}
                      otherFee onChange={(m, v) => updatePayment(idx, { fee_mode: m, fee_value: v })} />
                  </div>
                </div>
              );
            }} />
          {restAfterPay > 0 && items.length > 0 && !customerId && (
            <div className="rounded-md bg-warning/10 text-warning text-xs p-2">الباقي {formatEGP(restAfterPay)} آجل — اختر العميل (F4) أو اختر وعاء للدفع.</div>
          )}
          {companyFeeTotal > 0 && (
            <div className="text-xs flex justify-between p-2 rounded-md bg-destructive/10 text-destructive">
              <span>عمولات تتحملها الشركة</span><span className="font-bold">- {formatEGP(companyFeeTotal)}</span>
            </div>
          )}
          {payments.length > 0 && <div className="text-[11px] text-muted-foreground px-1" data-testid="received-by">استلم الفلوس: {profile?.name ?? ""}</div>}

          <SaveButtons tone="green" busy={busy} disabled={!canSubmit}
            onSave={() => saveAs("open")} onSaveNew={() => saveAs("new")} onPrint={() => saveAs("print")}
            onExcel={exportLines} onPdf={() => saveAs("pdf")} onNew={newInvoice} />
        </>} />

      <MobileTotalBar total={total} onSave={() => saveAs("open")} busy={busy} disabled={!canSubmit} />

      <PreOrderDialog
        open={!!preOrderItem}
        onOpenChange={(v) => { if (!v) setPreOrderItem(null); }}
        branchId={branchId!}
        catalogItem={preOrderItem}
      />

      <BarcodeCameraScanner
        open={cameraOpen}
        onOpenChange={setCameraOpen}
        onScan={(code) => handleScan(code)}
        continuous
      />
      <Dialog open={newCustOpen} onOpenChange={setNewCustOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>عميل جديد</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><FieldTitle required>الاسم</FieldTitle><Input value={newCust.name} onChange={(e) => setNewCust({ ...newCust, name: e.target.value })} /></div>
            <div><FieldTitle>التليفون</FieldTitle><Input dir="ltr" className="text-right" value={newCust.phone} onChange={(e) => setNewCust({ ...newCust, phone: e.target.value })} /></div>
            <div><FieldTitle>العنوان</FieldTitle><Input value={newCust.address} onChange={(e) => setNewCust({ ...newCust, address: e.target.value })} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewCustOpen(false)}>إلغاء</Button>
            <Button className="btn-gradient" onClick={addNewCustomer} disabled={savingCust}>{savingCust ? "جاري الحفظ..." : "إضافة"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </BranchLayout>
  );
}
