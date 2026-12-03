import { CurrentBalance, useAccountNet } from "@/components/contact/CurrentBalance";
import { canSeeCost } from "@/lib/costVisibility";
import { FeeField } from "@/components/payments/FeeField";
import { payMethodLabel } from "@/lib/treasuryLinks";
import { feeOf, type FeeMode } from "@/lib/paymentFee";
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
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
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
import { Search, Trash2, Printer, Loader2, ScanLine, BookmarkPlus, Plus, X, AlertTriangle, Camera, UserPlus, CheckCircle2, Clock, ShieldCheck, ShoppingCart, User as UserIcon, Minus, Wallet, Package, ChevronDown, ChevronUp, CreditCard, FileText, DoorClosed } from "lucide-react";
import { AddAnotherBar } from "@/components/AddAnotherBar";
import { computeInvoiceTotals } from "@/lib/invoiceCalc";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PreOrderDialog } from "@/components/PreOrderDialog";
import { BarcodeCameraScanner } from "@/components/BarcodeCameraScanner";
import { InstallmentScheduler, InstallmentRow } from "@/components/InstallmentScheduler";
import { InvoiceDateInput } from "@/components/InvoiceDateInput";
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
}

export default function NewSale() {
  const canViewNetProfit = useCanViewNetProfit();
  const { id: branchId } = useParams<{ id: string }>();
  const { user, profile, isAdmin, hasRole, tenantId, canInBranch } = useAuth();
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
    payments: payments.map(({ proof_files: _f, ...p }) => p), creditMode };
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
      if (Array.isArray(d.payments) && d.payments.length) setPayments(d.payments as PaymentSplit[]);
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
    supabase.from("products").select("*").eq("branch_id", branchId).is("archived_at", null).order("name").then(({ data }) => setProducts(data ?? []));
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
        const { data } = await supabase.from("products").select("*").eq("branch_id", branchId).is("archived_at", null).order("name");
        setProducts(data ?? []);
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
    // افتح الصنف الجديد واطوِ اللي قبله + رجّع الفوكس للبحث
    setExpandedKey(p.id);
    if (!scannerMode) setTimeout(() => searchInputRef.current?.focus(), 60);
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

  // Recompute fee for each payment when amount/method/fees change
  useEffect(() => {
    setPayments((curr) => {
      let dirty = false;
      const next = curr.map((p) => {
        const fee = feeOf(p.payment_method, Number(p.amount) || 0, p.fee_mode, p.fee_value);
        if (fee !== p.fee_amount) { dirty = true; return { ...p, fee_amount: fee }; }
        return p;
      });
      return dirty ? next : curr;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(payments.map((p) => [p.payment_method, p.amount, p.fee_mode, p.fee_value]))]);

  const paymentsSum = useMemo(() => payments.reduce((s, p) => s + (Number(p.amount) || 0), 0), [payments]);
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
        p_payments: payments.map(({ proof_files: _pf, ...p }) => ({ ...p, received_by_name: profile?.name ?? p.received_by_name })), // دائمًا قائمة (قد تكون فارغة) — لا افتراض للدفع النقدي؛ المستلم = الحساب الذي داخل (السيرفر بيكتبه أيضاً)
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
      await attachPaymentProofs(payments.map((p) => ({ files: p.proof_files, method: p.payment_method, amount: Number(p.amount),
        alt: Number(p.amount) + (p.fee_on_customer ? Number(p.fee_amount || 0) : 0), branchId })), proofSince);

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
      docSuccess({
        title: "تم إنشاء فاتورة البيع بنجاح",
        description: isCredit && creditRemaining > 0 ? `متبقي ${formatEGP(creditRemaining)} كآجل` : "تم تحصيل المبلغ بالكامل",
        amount: total,
        action: { label: "فتح الفاتورة", onClick: () => nav(`/branch/${branchId}/sales/${invId}`) },
      });
      nav(`/branch/${branchId}/sales/${invId}${printAfterSaveRef.current ? "?print=1" : ""}`);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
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
      case "save": case "save_print":
        if (!canSubmit) { toast.error(items.length ? "الفاتورة غير جاهزة للحفظ بعد — راجع المبالغ أو الخصم" : "أضف منتجات أولاً"); return; }
        printAfterSaveRef.current = action === "save_print";
        submit();
        return;
      case "help": setShortcutsOpen(true); return;
    }
  };
  const runShortcutRef = useRef(runShortcut);
  runShortcutRef.current = runShortcut;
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

  return (
    <BranchLayout>
      <PageHeader title="فاتورة بيع جديدة" subtitle="نقطة البيع"
        actions={<>
          <Button variant="ghost" onClick={() => setShortcutsOpen(true)} title="اختصارات الكيبورد (?)">
            <Keyboard className="w-4 h-4 me-1" /> اختصارات
          </Button>
          {myShiftOpen && (
            <Button variant="outline" onClick={() => nav(`/branch/${branchId}/shifts/close`)}>
              <DoorClosed className="w-4 h-4 me-1" /> إغلاق الوردية
            </Button>
          )}
        </>} />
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
        <div className="card-elevated p-4 mb-4 border-2 border-success bg-success/5 flex items-center justify-between gap-3 flex-wrap">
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

      <div className="space-y-4">
        {/* ============ SECTION 1: بيانات العميل ============ */}
        <div className="card-elevated overflow-hidden">
          <button
            type="button"
            onClick={() => toggleSection("customer")}
            className="w-full flex items-center gap-3 px-6 py-4 bg-gradient-to-l from-sky-500/10 via-sky-400/5 to-transparent border-b border-border hover:brightness-105 transition-all"
          >
            <div className="w-10 h-10 rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center border border-sky-500/30 shrink-0">
              <UserIcon className="w-5 h-5" />
            </div>
            <div className="flex-1 text-center text-xl font-extrabold text-sky-700 dark:text-sky-300 tracking-tight">
              بيانات العميل والفاتورة
            </div>
            <div className="w-10 h-10 rounded-lg bg-sky-500/10 flex items-center justify-center shrink-0">
              {openSections.customer ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
            </div>
          </button>
          {openSections.customer && (
          <div>

            <div className="p-3 space-y-2">
              <div className="grid md:grid-cols-2 gap-3">
                <div id="sale-customer">
                  <Label className="mb-1 block">العميل <span className="text-[10px] text-muted-foreground" dir="ltr">(F4)</span></Label>
                  <div className="flex gap-2">
                    <CustomerSelect className="flex-1" branchId={branchId} value={customerId} onChange={(id, c) => { setCustomerId(id); if (c) setCustomers((prev) => [...prev.filter((x) => x.id !== c.id), c]); }} />
                    {canInBranch("customers.create", branchId) && (
                      <Button type="button" variant="outline" size="icon" onClick={() => setNewCustOpen(true)} title="إضافة عميل جديد">
                        <UserPlus className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                </div>
                <div>
                  <InvoiceDateInput value={invoiceDate} onChange={setInvoiceDate} />
                </div>
              </div>

            {/* the customer's ONE current balance, display only (owner PDF 2.5: «الرصيد الحالي 316,269.95 ج.م مدين») */}
            {customerId && accountNet && (
              <CurrentBalance className="mt-2" net={accountNet.net} scope={accountNet.scope} testId="sale-balance" />
            )}
            </div>
          </div>
          )}
        </div>


        {/* ============ SECTION 2: اختيار المنتجات ============ */}
        <div className="card-elevated overflow-hidden">
          <button
            type="button"
            onClick={() => toggleSection("products")}
            className="w-full flex items-center gap-3 px-6 py-4 bg-gradient-to-l from-emerald-500/10 via-emerald-400/5 to-transparent border-b border-border hover:brightness-105 transition-all"
          >
            <div className="w-10 h-10 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border border-emerald-500/30 shrink-0">
              <ShoppingCart className="w-5 h-5" />
            </div>
            <div className="flex-1 text-center text-xl font-extrabold text-emerald-700 dark:text-emerald-300 tracking-tight">
              اختيار المنتجات وعناصر الفاتورة
            </div>
            <div className="w-10 h-10 rounded-lg bg-emerald-500/10 flex items-center justify-center shrink-0">
              {openSections.products ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
            </div>
          </button>
          {openSections.products && (
          <div className="p-4 space-y-4">

          <div className="card-elevated p-4">

            <Tabs defaultValue="stock" className="w-full">
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 mb-3">
                <div />
                <TabsList className="h-12 p-1.5 bg-muted/80 rounded-lg">
                  <TabsTrigger
                    value="stock"
                    className="gap-2 px-5 py-2 text-base font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=inactive]:text-muted-foreground"
                  >
                    <Search className="w-5 h-5" /> منتجات المخزن
                  </TabsTrigger>
                  <TabsTrigger
                    value="catalog"
                    className="gap-2 px-5 py-2 text-base font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=inactive]:text-muted-foreground"
                  >
                    <BookmarkPlus className="w-5 h-5" /> قائمة الأسعار (حجز)
                  </TabsTrigger>
                </TabsList>
                <div className="flex items-center gap-2 justify-start">
                  <Button type="button" size="sm" variant="outline" onClick={() => setCameraOpen(true)} className="gap-2">
                    <Camera className="w-4 h-4" /> كاميرا
                  </Button>
                  <Button type="button" size="sm" variant={scannerMode ? "default" : "outline"} onClick={() => setScannerMode((s) => !s)} className="gap-2">
                    <ScanLine className="w-4 h-4" />
                    {scannerMode ? "الباركود مُفعّل" : "تفعيل الباركود"}
                  </Button>
                </div>
              </div>


              {scannerMode && (
                <div className="mb-3 p-3 rounded-lg bg-primary/5 border border-primary/20 flex items-center gap-3">
                  <ScanLine className="w-5 h-5 text-primary animate-pulse" />
                  <div className="flex-1">
                    <div className="text-xs text-muted-foreground">امسح الباركود الآن — التركيز نشط تلقائياً</div>
                    <Input
                      ref={scannerInputRef}
                      value={scanBuffer}
                      onChange={(e) => setScanBuffer(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleScan(scanBuffer); setScanBuffer(""); } }}
                      placeholder="انتظار المسح..." className="mt-1 h-8 font-mono text-sm" dir="ltr"
                    />
                  </div>
                </div>
              )}

              <TabsContent value="stock" className="m-0">
                <div className="relative">
                  <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    placeholder="ابحث بالاسم أو الكود... (F2) — ↓ ↑ ثم Enter للإضافة"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="pr-10 h-12 text-base"
                    autoFocus
                    ref={searchInputRef}
                    onKeyDown={onSearchKey}

                  />
                </div>
              </TabsContent>

              <TabsContent value="catalog" className="m-0 space-y-2">
                <div className="text-xs text-muted-foreground">
                  لو الصنف غير موجود في المخزن، ابحث في كتالوج الموردين واعمل حجز للعميل حتى البضاعة توصل.
                </div>
                <div className="relative">
                  <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    placeholder="ابحث بالاسم / الموديل / المورد"
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    className="pr-10 h-12 text-base"
                  />
                </div>
              </TabsContent>
            </Tabs>
          </div>

          {/* Search results panel — hero when searching */}
          {search && (
            <div className="card-elevated overflow-hidden">
              <div className="p-4 border-b border-border flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <div className="font-bold flex items-center gap-2"><Search className="w-4 h-4 text-primary" /> نتائج البحث</div>
                  <div className="text-xs text-muted-foreground mt-0.5">"{search}" — {filtered.length} منتج</div>
                </div>
                <Button size="sm" variant="ghost" onClick={() => setSearch("")}>مسح البحث</Button>
              </div>
              {filtered.length === 0 ? (
                <div className="p-10 text-center text-muted-foreground text-sm">لا توجد منتجات مطابقة</div>
              ) : (
                <div className="p-4 grid grid-cols-1 gap-3">
                  {filtered.map((p, hitIdx) => {
                    const avail = availability[p.id] ?? Number(p.quantity || 0);
                    const stock = Number(p.quantity || 0);
                    const reserved = Math.max(0, stock - avail);
                    const minLevel = Number((p as any).min_stock_level ?? p.low_stock_alert ?? 5);
                    const stockTone = avail <= 0 ? "bg-destructive/10 text-destructive border-destructive/30" : avail <= minLevel ? "bg-warning/10 text-warning border-warning/30" : "bg-success/10 text-success border-success/30";
                    const stockLabel = avail <= 0 ? "غير متاح" : avail < 3 ? "كمية محدودة" : avail <= minLevel ? "منخفض" : "متاح";
                    const profit = Number(p.selling_price) - Number(p.cost_price);
                    return (
                      <button
                        key={p.id}
                        data-sale-hit={hitIdx}
                        onClick={() => addItem(p)}
                        className={`${hitIdx === activeIdx ? "ring-2 ring-primary border-primary " : ""}group text-right rounded-xl border-2 border-border bg-surface-1 hover:border-primary hover:shadow-xl hover:-translate-y-0.5 transition-all disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:translate-y-0 disabled:hover:border-border disabled:hover:shadow-none flex items-center gap-3 p-3 overflow-hidden`}
                      >
                        <div className="w-12 h-12 shrink-0 rounded-lg bg-primary/10 text-primary flex items-center justify-center font-extrabold text-lg border border-primary/20">
                          {(p.name || "?").trim().charAt(0)}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="font-bold text-base leading-snug line-clamp-3 group-hover:text-primary transition-colors">{p.name}</div>
                          <div className="text-[11px] text-muted-foreground font-mono mt-0.5 truncate flex items-center gap-1.5">
                            <span className="truncate">{p.sku}</span>
                            {p.color && <ColorChip name={p.color} />}
                          </div>
                          <VariantLine attrs={p as any} className="block mt-0.5" />
                          {showCost && Number(p.cost_price) > 0 && (
                            <div className="text-[10px] text-muted-foreground mt-1">
                              شراء: {formatEGP(p.cost_price)} · ربح: <span className="text-primary font-bold">{formatEGP(profit)}</span>
                            </div>
                          )}
                        </div>
                        <div className="shrink-0 text-left flex flex-col items-end gap-1">
                          {Number(p.old_price) > 0 && Number(p.old_price) !== Number(p.selling_price) && (
                            <div className="text-[11px] text-muted-foreground line-through">{formatEGP(p.old_price)}</div>
                          )}
                          <div className="text-xl font-extrabold text-success leading-tight">{formatEGP(p.selling_price)}</div>
                          <div className="flex items-center gap-1.5">
                            <span className={`text-[10px] px-2 py-0.5 rounded-full border font-bold ${stockTone}`}>{stockLabel}</span>
                            <span className="text-[11px] text-muted-foreground">متوفر: <b className="text-foreground">{avail}</b></span>
                          </div>
                          {reserved > 0 && <div className="text-[9px] text-muted-foreground">محجوز: {reserved}</div>}
                        </div>
                        <div className="shrink-0 w-8 h-8 rounded-full bg-primary/10 text-primary flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity border border-primary/20">
                          <Plus className="w-4 h-4" />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Catalog / pre-order results panel */}
          {catalogSearch && (
            <div className="card-elevated overflow-hidden">
              <div className="p-4 border-b border-border flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <div className="font-bold flex items-center gap-2"><BookmarkPlus className="w-4 h-4 text-primary" /> نتائج قائمة الأسعار (للحجز)</div>
                  <div className="text-xs text-muted-foreground mt-0.5">"{catalogSearch}" — {filteredCatalog.length} صنف</div>
                </div>
                <Button size="sm" variant="ghost" onClick={() => setCatalogSearch("")}>مسح البحث</Button>
              </div>
              {filteredCatalog.length === 0 ? (
                <div className="p-10 text-center text-muted-foreground text-sm">لا توجد نتائج في القائمة</div>
              ) : (
                <div className="p-4 grid grid-cols-1 gap-3">
                  {filteredCatalog.map((c: any) => (
                    <div key={c.id} className="rounded-xl border-2 border-border bg-surface-1 hover:border-primary/50 hover:shadow-lg transition-all flex items-center gap-3 p-3 overflow-hidden">
                      <div className="w-12 h-12 shrink-0 rounded-lg bg-primary/10 text-primary flex items-center justify-center font-extrabold text-lg border border-primary/20">
                        {(c.product_name || "?").trim().charAt(0)}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-bold text-base leading-snug line-clamp-3">{c.product_name}</div>
                        <div className="text-[11px] text-muted-foreground mt-0.5 truncate">
                          {c.supplier_name}{c.model_code ? ` · ${c.model_code}` : ""}{c.category ? ` · ${c.category}` : ""}
                        </div>
                      </div>
                      <div className="shrink-0 text-left flex flex-col items-end gap-1">
                        {Number(c.old_price) > 0 && Number(c.old_price) !== Number(c.display_price) && (
                          <div className="text-[11px] text-muted-foreground line-through">{formatEGP(c.old_price)}</div>
                        )}
                        <div className="text-xl font-extrabold text-primary leading-tight">{formatEGP(c.display_price)}</div>
                      </div>
                      <Button size="sm" className="gap-1 btn-gradient shrink-0" onClick={() => setPreOrderItem(c)}>
                        <BookmarkPlus className="w-3 h-3" /> حجز
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Items */}
          <div className="card-elevated overflow-hidden">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between bg-gradient-to-l from-primary/5 to-transparent">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center border border-primary/20">
                  <ShoppingCart className="w-4 h-4" />
                </div>
                <div>
                  <div className="font-bold text-sm">عناصر الفاتورة</div>
                  <div className="text-[11px] text-muted-foreground">{items.length} صنف{items.length > 0 && ` — إجمالي الكمية: ${items.reduce((s,i)=>s+Number(i.quantity||0),0)}`}</div>
                </div>
              </div>
            </div>
            {items.length === 0 ? (
              <div className="p-10 text-center text-muted-foreground">
                <Package className="w-10 h-10 mx-auto mb-2 opacity-40" />
                <div className="text-sm">ابحث عن منتج لإضافته للفاتورة</div>
              </div>
            ) : (
              <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm min-w-[950px] table-fixed border-collapse">
                <colgroup>
                  <col className="w-[35%]" />
                  <col className="w-[13%]" />
                  <col className="w-[14%]" />
                  <col className="w-[15%]" />
                  {showCost && <col className="w-[11%]" />}
                  <col className="w-[12%]" />
                  <col className="w-[45px]" />
                </colgroup>
                <thead><tr className="bg-surface-2 text-xs">
                  <th className="p-2 text-right">المنتج</th>
                  <th className="p-2">الكمية</th>
                  <th className="p-2">سعر البيع</th>
                  <th className="p-2">خصم السطر</th>
                  {showCost && <th className="p-2">الربح</th>}
                  <th className="p-2">الإجمالي</th>
                  <th></th>
                </tr></thead>
                <tbody>
                  {items.map((i) => {
                    const k = itemKey(i);
                    const lineTotal = Math.max(0, i.quantity * i.selling_price - i.line_discount);
                    const effUnit = lineTotal / Math.max(1, i.quantity);
                    const isLoss = i.cost_price > 0 && effUnit < i.cost_price;
                    const isProfit = i.cost_price > 0 && effUnit >= i.cost_price;
                    const lineProfit = (i.selling_price - i.cost_price) * i.quantity - i.line_discount;
                    const linePct = i.cost_price > 0 ? ((effUnit - i.cost_price) / i.cost_price) * 100 : 0;
                    const collapsed = expandedKey !== null && k !== expandedKey;
                    if (collapsed) {
                      return (
                        <tr key={k} className="border-t border-border hover:bg-surface-2/60 cursor-pointer" onClick={() => setExpandedKey(k)}>
                          <td className="p-2" colSpan={showCost ? 7 : 6}>
                            <div className="flex items-center gap-3">
                              <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
                              <div className="font-medium flex-1 truncate">{i.product_name}</div>
                              <div className="text-xs text-muted-foreground shrink-0">×{i.quantity}</div>
                              <div className="font-bold shrink-0">{formatEGP(lineTotal)}</div>
                              <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); updateQty(k, 0); }}>
                                <Trash2 className="w-4 h-4 text-destructive" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    }
                    return (
                      <tr key={k} className={`border-t border-border ${isLoss ? "bg-destructive/5" : ""}`}>

                        <td className="p-2 align-top font-medium">
                          <div className="flex items-start gap-3 w-full p-2">
                            <div className="w-9 h-9 shrink-0 rounded-lg bg-primary/10 text-primary flex items-center justify-center font-extrabold border border-primary/20">
                              {(i.product_name || "?").trim().charAt(0)}
                            </div>
                            <div className="flex-1 min-w-0 flex flex-col gap-1">
                              <ProductCell
                                className="min-w-0"
                                name={
                                  <div className="flex items-start gap-2 min-w-0">
                                    {isLoss && <span title="بيع بخسارة" className="inline-block w-2.5 h-2.5 rounded-full bg-destructive shrink-0 mt-1.5" />}
                                    {isProfit && <span title="بيع بمكسب" className="inline-block w-2.5 h-2.5 rounded-full bg-success shrink-0 mt-1.5" />}
                                    <span className="min-w-0 text-sm font-semibold text-foreground leading-snug line-clamp-2 [overflow-wrap:anywhere]">
                                      {i.product_name}
                                    </span>
                                  </div>
                                }
                                attrs={{ ...i, color: null }}
                                sub={i.color ? (
                                  <span className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                    <ColorChip name={i.color} />
                                  </span>
                                ) : undefined}
                              />
                              {showCost && <div className="text-xs text-muted-foreground flex items-center gap-2 mt-0.5">شراء: {formatEGP(i.cost_price)}</div>}
                              {(() => {
                                const r = reservations[i.product_id];
                                if (!r) return null;
                                const msLeft = new Date(r.expires_at).getTime() - nowTick;
                                if (msLeft <= 0) {
                                  return <div className="text-[10px] text-destructive flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> ❌ انتهى وقت الحجز — أعد إضافة المنتج</div>;
                                }
                                const totalSec = Math.floor(msLeft / 1000);
                                const mm = String(Math.floor(totalSec / 60)).padStart(2, "0");
                                const ss = String(totalSec % 60).padStart(2, "0");
                                const warn = totalSec <= 5 * 60;
                                return (
                                  <div className={`text-[10px] flex items-center gap-1 ${warn ? "text-warning font-bold" : "text-success"}`}>
                                    {warn ? <AlertTriangle className="w-3 h-3" /> : <ShieldCheck className="w-3 h-3" />}
                                    {warn ? "⚠️ سيتم إلغاء الحجز خلال" : "محجوز — ينتهي خلال"} {mm}:{ss}
                                  </div>
                                );
                              })()}
                            </div>
                          </div>
                        </td>
                        <td className="p-2 text-center">
                          <div className="inline-flex items-center rounded-lg border border-border overflow-hidden bg-background">
                            <button type="button" onClick={() => updateQty(k, Math.max(1, Number(i.quantity || 0) - 1))} className="px-2 py-1.5 hover:bg-muted transition-colors" title="نقصان">
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <Input type="number" min="1" value={i.quantity} onChange={(e) => updateQty(k, parseInt(e.target.value) || 0)} className="w-14 h-8 text-center border-0 rounded-none focus-visible:ring-0" />
                            <button type="button" onClick={() => updateQty(k, Number(i.quantity || 0) + 1)} className="px-2 py-1.5 hover:bg-muted transition-colors" title="زيادة">
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <PackStepper qty={i.quantity} product={products.find((p: any) => p.id === i.product_id)} onChange={(q) => updateQty(k, q)}
                            piecePrice={i.selling_price}
                            onApplyDiscount={(d) => setItems(items.map((x) => itemKey(x) === k ? { ...x, discount_mode: "amount", discount_input: d, line_discount: Math.min(d, x.quantity * x.selling_price) } : x))} />
                        </td>
                        <td className="p-2 text-center">
                          <Input type="number" min="0" step="0.01" value={i.selling_price} onChange={(e) => updatePrice(k, parseFloat(e.target.value) || 0)} className="w-28 mx-auto text-center" />
                        </td>
                        <td className="p-2 text-center">
                          <div className="inline-flex items-stretch rounded-lg border border-border overflow-hidden bg-background">
                            <Input
                              type="number" min="0" step="0.01"
                              value={i.discount_input || ""}
                              onChange={(e) => setDiscountInput(k, parseFloat(e.target.value) || 0)}
                              className="w-24 h-9 text-center border-0 rounded-none focus-visible:ring-0"
                              placeholder={i.discount_mode === "amount" ? "مبلغ" : "%"}
                            />
                            <div className="flex flex-col border-r border-border">
                              <button
                                type="button"
                                onClick={() => setDiscountMode(k, "amount")}
                                className={`px-2 text-[11px] font-bold flex-1 ${i.discount_mode === "amount" ? "bg-primary text-primary-foreground" : "bg-surface-2 hover:bg-muted"}`}
                                title="مبلغ بالجنيه"
                              >ج.م</button>
                              <button
                                type="button"
                                onClick={() => setDiscountMode(k, "percent")}
                                className={`px-2 text-[11px] font-bold flex-1 border-t border-border ${i.discount_mode === "percent" ? "bg-primary text-primary-foreground" : "bg-surface-2 hover:bg-muted"}`}
                                title="نسبة مئوية"
                              >%</button>
                            </div>
                          </div>
                          {i.line_discount > 0 && (
                            <div className="text-[10px] text-muted-foreground mt-1">= {formatEGP(i.line_discount)}</div>
                          )}
                        </td>


                        {showCost && (
                          <td className="p-2 text-center">
                            <div className={lineProfit >= 0 ? "text-success font-bold" : "text-destructive font-bold"}>{formatEGP(lineProfit)}</div>
                            <div className="text-xs text-muted-foreground">{linePct.toFixed(1)}%</div>
                          </td>
                        )}
                        <td className="p-2 text-center font-bold">{formatEGP(lineTotal)}</td>
                        <td className="p-2"><Button variant="ghost" size="sm" onClick={() => updateQty(k, 0)}><Trash2 className="w-4 h-4 text-destructive" /></Button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            )}

            {/* Mobile card list — نفس البيانات بشكل مناسب للموبايل */}
            {items.length > 0 && (
              <div className="md:hidden divide-y divide-border">
                {items.map((i) => {
                  const k = itemKey(i);
                  const lineTotal = Math.max(0, i.quantity * i.selling_price - i.line_discount);
                  const effUnit = lineTotal / Math.max(1, i.quantity);
                  const isLoss = i.cost_price > 0 && effUnit < i.cost_price;
                  const lineProfit = (i.selling_price - i.cost_price) * i.quantity - i.line_discount;
                  const collapsed = expandedKey !== null && k !== expandedKey;
                  if (collapsed) {
                    return (
                      <div key={`m-${k}`} className="p-3 flex items-center gap-2 cursor-pointer" onClick={() => setExpandedKey(k)}>
                        <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
                        <div className="font-medium text-sm flex-1 truncate">{i.product_name}</div>
                        <div className="text-xs text-muted-foreground shrink-0">×{i.quantity}</div>
                        <div className="font-bold text-sm shrink-0">{formatEGP(lineTotal)}</div>
                        <Button variant="ghost" size="sm" className="shrink-0" onClick={(e) => { e.stopPropagation(); updateQty(k, 0); }}>
                          <Trash2 className="w-4 h-4 text-destructive" />
                        </Button>
                      </div>
                    );
                  }
                  return (
                    <div key={`m-${k}`} className={`p-3 space-y-3 ${isLoss ? "bg-destructive/5" : ""}`}>

                      <div className="flex items-start gap-2">
                        <div className="w-9 h-9 shrink-0 rounded-lg bg-primary/10 text-primary flex items-center justify-center font-extrabold border border-primary/20">
                          {(i.product_name || "?").trim().charAt(0)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-sm leading-snug break-words">{i.product_name}</div>
                          <div className="flex items-center gap-2 mt-1">
                            {i.color && <ColorChip name={i.color} />}
                            {showCost && <span className="text-[11px] text-muted-foreground">شراء: {formatEGP(i.cost_price)}</span>}
                          </div>
                          <VariantLine attrs={i} className="block mt-0.5" />
                        </div>
                        <Button variant="ghost" size="sm" onClick={() => updateQty(k, 0)} className="shrink-0">
                          <Trash2 className="w-4 h-4 text-destructive" />
                        </Button>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <div className="text-[11px] text-muted-foreground mb-1">الكمية</div>
                          <div className="flex items-center rounded-lg border border-border overflow-hidden bg-background">
                            <button type="button" onClick={() => updateQty(k, Math.max(1, Number(i.quantity || 0) - 1))} className="px-3 py-2 hover:bg-muted">
                              <Minus className="w-4 h-4" />
                            </button>
                            <Input type="number" min="1" value={i.quantity} onChange={(e) => updateQty(k, parseInt(e.target.value) || 0)} className="flex-1 h-10 text-center border-0 rounded-none focus-visible:ring-0" />
                            <button type="button" onClick={() => updateQty(k, Number(i.quantity || 0) + 1)} className="px-3 py-2 hover:bg-muted">
                              <Plus className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-muted-foreground mb-1">سعر البيع</div>
                          <Input type="number" min="0" step="0.01" value={i.selling_price} onChange={(e) => updatePrice(k, parseFloat(e.target.value) || 0)} className="h-10 text-center" />
                        </div>
                      </div>

                      <div>
                        <div className="text-[11px] text-muted-foreground mb-1">خصم السطر</div>
                        <div className="flex items-stretch rounded-lg border border-border overflow-hidden bg-background">
                          <Input
                            type="number" min="0" step="0.01"
                            value={i.discount_input || ""}
                            onChange={(e) => setDiscountInput(k, parseFloat(e.target.value) || 0)}
                            className="flex-1 h-10 text-center border-0 rounded-none focus-visible:ring-0"
                            placeholder={i.discount_mode === "amount" ? "مبلغ" : "%"}
                          />
                          <button type="button" onClick={() => setDiscountMode(k, "amount")}
                            className={`px-4 text-xs font-bold ${i.discount_mode === "amount" ? "bg-primary text-primary-foreground" : "bg-surface-2"}`}>ج.م</button>
                          <button type="button" onClick={() => setDiscountMode(k, "percent")}
                            className={`px-4 text-xs font-bold border-r border-border ${i.discount_mode === "percent" ? "bg-primary text-primary-foreground" : "bg-surface-2"}`}>%</button>
                        </div>
                        {i.line_discount > 0 && <div className="text-[10px] text-muted-foreground mt-1">= {formatEGP(i.line_discount)}</div>}
                      </div>

                      <div className="flex items-center justify-between pt-1 border-t border-border">
                        {showCost ? (
                          <div className={`text-xs font-bold ${lineProfit >= 0 ? "text-success" : "text-destructive"}`}>الربح: {formatEGP(lineProfit)}</div>
                        ) : <span />}
                        <div className="text-base font-extrabold">{formatEGP(lineTotal)}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* شريط «منتج آخر» — بالنقر الصريح يجهّزلك بحث صنف جديد */}
            {items.length > 0 && (
              <div className="p-4 pt-0">
                <AddAnotherBar
                  onActivate={() => {
                    setExpandedKey(null);
                    setSearch("");
                    searchInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
                    setTimeout(() => searchInputRef.current?.focus(), 120);
                  }}
                  hint="— اضغط هنا لإضافة صنف جديد"
                />
              </div>
            )}

          </div>


          </div>
          )}
        </div>


        {/* ============ SECTION 3: طرق الدفع ============ */}
        <div className="card-elevated overflow-hidden">
          <button
            type="button"
            onClick={() => toggleSection("payment")}
            className="w-full flex items-center gap-3 px-6 py-4 bg-gradient-to-l from-violet-500/10 via-violet-400/5 to-transparent border-b border-border hover:brightness-105 transition-all"
          >
            <div className="w-10 h-10 rounded-lg bg-violet-500/15 text-violet-600 dark:text-violet-400 flex items-center justify-center border border-violet-500/30 shrink-0">
              <CreditCard className="w-5 h-5" />
            </div>
            <div className="flex-1 text-center text-xl font-extrabold text-violet-700 dark:text-violet-300 tracking-tight">
              طرق الدفع
            </div>
            <div className="w-10 h-10 rounded-lg bg-violet-500/10 flex items-center justify-center shrink-0">
              {openSections.payment ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
            </div>
          </button>
          {openSections.payment && (
          <div className="p-4 space-y-4">

          {/* Multi-payment methods */}
          <div className="card-elevated p-5">

            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="font-bold">طرق الدفع</h3>
                <p className="text-xs text-muted-foreground mt-0.5">اختر طريقة واحدة أو قسّم المبلغ على أكثر من طريقة</p>
              </div>
              <Button size="sm" variant="outline" onClick={addPayment} className="gap-1" disabled={total <= 0}>
                <Plus className="w-3 h-3" /> إضافة دفعة
              </Button>
            </div>

            {payments.length === 0 ? (
              <div className="text-xs text-muted-foreground p-4 rounded-lg bg-surface-2 text-center border border-dashed border-border">
                💵 الافتراضي: المبلغ كله نقداً.<br/>
                اضغط <b>«إضافة دفعة»</b> لاختيار طريقة أخرى أو لتقسيم المبلغ.
              </div>
            ) : (
              <div className="space-y-3">
                {payments.map((p, idx) => (
                  <div key={idx} className="p-3 rounded-lg border border-border bg-surface-1 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-muted-foreground">دفعة #{idx + 1}</span>
                      <Button variant="ghost" size="sm" onClick={() => removePayment(idx)} title="حذف الدفعة">
                        <X className="w-3 h-3" />
                      </Button>
                    </div>

                    {/* Method chips — clearer than dropdown */}
                    <div>
                      <Label className="text-xs mb-1.5 block">طريقة الدفع</Label>
                      <div className="flex flex-wrap gap-1.5">
                        {methodOptions.map((m) => (
                          <button
                            key={m.value}
                            type="button"
                            onClick={() => updatePayment(idx, { payment_method: m.value })}
                            className={`px-2.5 py-1.5 rounded-md text-xs border transition-all ${
                              p.payment_method === m.value
                                ? "bg-primary text-primary-foreground border-primary font-bold shadow-sm"
                                : "bg-background hover:bg-muted border-border"
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <Label className="text-xs mb-1.5 block">المبلغ</Label>
                      <Input
                        type="number" min="0" step="0.01" placeholder="0.00"
                        data-pay-amount={idx}
                        value={p.amount || ""}
                        onChange={(e) => updatePayment(idx, { amount: parseFloat(e.target.value) || 0 })}
                      />
                    </div>

                    {p.payment_method !== "cash" && (
                      <div className="space-y-2 p-2.5 rounded-md bg-muted/40 border border-border/60">
                        <div>
                          <Label className="text-xs mb-1 block">رقم العملية / المرجع (اختياري)</Label>
                          <Input
                            placeholder="رقم التحويل أو الإيصال"
                            value={p.reference_number}
                            onChange={(e) => updatePayment(idx, { reference_number: e.target.value })}
                          />
                        </div>
                        <div>
                          <Label className="text-xs mb-1 block">رقم الحساب / التليفون المُحوَّل <b>منه</b> *</Label>
                          <Input
                            dir="ltr" className="text-right"
                            placeholder={customerLastFromAccount || "حساب العميل المُرسِل"}
                            value={p.transfer_from_account}
                            onChange={(e) => updatePayment(idx, { transfer_from_account: e.target.value })}
                          />
                        </div>
                        <div>
                          <Label className="text-xs mb-1 block">حسابنا الذي الأموال وصلت <b>عليه</b> *</Label>
                          <VesselAccountSelect method={p.payment_method} value={p.transfer_to_account}
                                               onChange={(v) => updatePayment(idx, { transfer_to_account: v })}
                                               placeholder={defaultBankAccount || "حسابنا الذي وصل عليه"} />
                        </div>
                        <PaymentProofInput compact files={p.proof_files} onChange={(f) => updatePayment(idx, { proof_files: f })} />
                        <FeeField compact method={p.payment_method} amount={Number(p.amount) || 0} mode={p.fee_mode} value={p.fee_value}
                          direction="in" vesselLabel={methodOptions.find((o) => o.value === p.payment_method)?.label ?? payMethodLabel(p.payment_method)}
                          onChange={(m, v) => updatePayment(idx, { fee_mode: m, fee_value: v })}
                          onCustomer={p.fee_on_customer} onCustomerChange={(v) => updatePayment(idx, { fee_on_customer: v })} />
                      </div>
                    )}

                    <div>
                      <Label className="text-xs mb-1 block">
                        الموظف الذي استلم الأموال
                        <span className="text-muted-foreground font-normal mr-1">(تلقائي: صاحب الحساب الذي طالع منه الفاتورة)</span>
                      </Label>
                      <Input value={profile?.name ?? ""} readOnly disabled data-testid="received-by" />
                    </div>
                  </div>
                ))}
                <div className={`text-xs flex justify-between p-2 rounded ${paymentsValid ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"}`}>
                  <span>مجموع الدفعات</span>
                  <span className="font-bold">{formatEGP(paymentsSum)} / {formatEGP(total)}</span>
                </div>
                {companyFeeTotal > 0 && (
                  <div className="text-xs flex justify-between p-2 rounded bg-destructive/10 text-destructive">
                    <span>عمولات تتحملها الشركة</span>
                    <span className="font-bold">- {formatEGP(companyFeeTotal)}</span>
                  </div>
                )}
              </div>
            )}
          </div>


          {/* Credit / installments — auto-active when payments < total */}
          <div className="card-elevated p-5">
            <div className="flex items-center gap-3">
              <Checkbox
                id="credit-mode"
                checked={creditMode}
                onCheckedChange={(v) => setCreditMode(!!v)}
                className="w-5 h-5"
              />
              <Label htmlFor="credit-mode" className="font-bold text-base cursor-pointer">
                بيع بالآجل (تسجيل المتبقي كمديونية)
              </Label>
              {creditRemaining > 0 && !creditMode && (
                <span className="text-xs text-warning mr-2">— مُفعّل تلقائياً (يوجد متبقي)</span>
              )}
            </div>
            {isCredit && (
              <div className="mt-4 space-y-4">
                <div className="text-sm flex justify-between items-center p-3 rounded-lg bg-warning/10 border border-warning/30">
                  <span className="font-medium">المتبقي كآجل:</span>
                  <b className="text-warning text-base">{formatEGP(creditRemaining)}</b>
                </div>
                {/* no instalment schedules (owner 2026-11-14): the rest stays on his account */}
              </div>
            )}
          </div>



          {/* Live discount bar */}
          {items.length > 0 && (
            <PermPart page="sales" part="discount_bar"><div className={`card-elevated p-4 border-2 ${overLimit ? "border-destructive bg-destructive/5" : "border-success/40 bg-success/5"}`}>
              <div className="space-y-1.5 text-sm">
                <div className="flex justify-between"><span className="text-muted-foreground">إجمالي قبل الخصم</span><span className="font-bold">{formatEGP(totalBeforeDiscount)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">إجمالي الخصم</span><span className="font-bold">{formatEGP(totalDiscountAmount)}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">نسبة الخصم الفعلية</span><span className={`font-bold ${overLimit ? "text-destructive" : "text-success"}`}>{effectiveDiscountPct.toFixed(2)}%</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">الحد المسموح للفرع</span><span className="font-bold">{Number(allowedPct).toFixed(2)}%</span></div>
                <div className={`flex justify-between pt-1.5 border-t ${overLimit ? "border-destructive/30 text-destructive" : "border-success/30 text-success"}`}>
                  <span className="font-bold">الحالة</span>
                  <span className="font-bold">
                    {overLimit
                      ? `⚠️ تجاوزت الحد المسموح بـ ${(effectiveDiscountPct - allowedPct).toFixed(2)}%`
                      : "✅ ضمن الحد المسموح"}
                  </span>
                </div>
              </div>
            </div></PermPart>
          )}

          {overLimit && isCashierOnly && !bannerDismissed && !resumeDraft && (
            <div className="card-elevated p-4 border-2 border-destructive bg-destructive/5 space-y-3">
              <div className="flex items-start gap-2 text-destructive">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                <div className="text-sm font-bold">
                  نسبة الخصم الكلية {effectiveDiscountPct.toFixed(1)}% تتجاوز الحد المسموح {Number(allowedPct).toFixed(1)}%
                  <div className="font-normal text-xs mt-1">يرجى تعديل الخصم أو طلب موافقة المدير</div>
                </div>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" className="flex-1" onClick={() => setBannerDismissed(true)}>تعديل الخصم</Button>
                <Button variant="destructive" className="flex-1" disabled={requestingApproval} onClick={sendDiscountApprovalRequest}>
                  {requestingApproval ? <Loader2 className="w-4 h-4 animate-spin" /> : "طلب موافقة"}
                </Button>
              </div>
            </div>
          )}

          </div>
          )}
        </div>

        {/* ============ SECTION 4: الفاتورة ============ */}
        <div className="card-elevated overflow-hidden">
          <button
            type="button"
            onClick={() => toggleSection("summary")}
            className="w-full flex items-center gap-3 px-6 py-4 bg-gradient-to-l from-indigo-500/10 via-indigo-400/5 to-transparent border-b border-border hover:brightness-105 transition-all"
          >
            <div className="w-10 h-10 rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center border border-indigo-500/30 shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="flex-1 text-center text-xl font-extrabold text-indigo-700 dark:text-indigo-300 tracking-tight">
              الفاتورة والإجمالي
            </div>
            <div className="w-10 h-10 rounded-lg bg-indigo-500/10 flex items-center justify-center shrink-0">
              {openSections.summary ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
            </div>
          </button>
          {openSections.summary && (
          <div className="p-4">

          <div className="card-elevated p-5">

            <div className="space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">إجمالي الأصناف</span><span className="font-bold">{formatEGP(subtotal)}</span></div>

              {/* Invoice-level discount */}
              <div className="mt-2 p-2.5 rounded-lg bg-surface-2 border border-dashed border-border space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-xs">خصم إجمالي الفاتورة</span>
                  <div className="inline-flex rounded-md border border-border overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setInvoiceDiscountMode("amount")}
                      className={`px-2 py-0.5 text-[10px] ${invoiceDiscountMode === "amount" ? "bg-primary text-primary-foreground" : "bg-background"}`}
                    >ج.م</button>
                    <button
                      type="button"
                      onClick={() => setInvoiceDiscountMode("percent")}
                      className={`px-2 py-0.5 text-[10px] border-r border-border ${invoiceDiscountMode === "percent" ? "bg-primary text-primary-foreground" : "bg-background"}`}
                    >%</button>
                  </div>
                </div>
                <Input
                  type="number" min={0} step="0.01"
                  value={invoiceDiscountInput || ""}
                  onChange={(e) => setInvoiceDiscountInput(Math.max(0, Number(e.target.value) || 0))}
                  placeholder={invoiceDiscountMode === "amount" ? "قيمة الخصم بالجنيه" : "نسبة الخصم %"}
                  className="h-8 text-sm"
                  disabled={items.length === 0}
                />
                {invoiceDiscount > 0 && (
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">قيمة الخصم</span>
                    <span className="font-bold text-destructive">- {formatEGP(invoiceDiscount)}</span>
                  </div>
                )}
              </div>

              {invoiceDiscount > 0 && (
                <div className="flex justify-between"><span className="text-muted-foreground">بعد الخصم</span><span className="font-bold">{formatEGP(subtotalAfterInvoiceDiscount)}</span></div>
              )}


              {/* VAT toggle (optional, editable rate) */}
              <div className="mt-2 p-2.5 rounded-lg bg-surface-2 border border-dashed border-border space-y-2">
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="font-bold text-xs">إضافة ضريبة القيمة المضافة</span>
                  <input type="checkbox" checked={vatEnabled} onChange={(e) => setVatEnabled(e.target.checked)} className="w-4 h-4" />
                </label>
                {vatEnabled && (
                  <>
                    <div className="flex items-center gap-2">
                      <Label className="text-xs whitespace-nowrap">النسبة %</Label>
                      <Input
                        type="number" min={0} max={100} step="0.01"
                        value={vatRate}
                        onChange={(e) => setVatRate(Number(e.target.value) || 0)}
                        className="h-8 text-sm"
                      />
                    </div>
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">قيمة الضريبة</span>
                      <span className="font-bold">{formatEGP(vatAmount)}</span>
                    </div>
                  </>
                )}
            </div>

<div className="mt-3 space-y-1"><Label className="text-xs font-bold">المستلم</Label><LockedRecipientInput value={recipientName} className="" /></div>
            <div className="mt-3 space-y-1">
              <Label className="text-xs font-bold">ملاحظات (تظهر في الفاتورة المطبوعة)</Label>
              <Textarea
                value={invoiceNotes}
                onChange={(e) => setInvoiceNotes(e.target.value)}
                placeholder="مثال: تسليم يوم الأحد — يشمل ضمان شهر"
                rows={2}
                maxLength={300}
                className="text-sm resize-none"
              />
            </div>


              <div className="border-t border-border pt-3 flex justify-between text-base"><span className="font-bold">الإجمالي النهائي</span><span className={`${overLimit && isCashierOnly ? "text-destructive" : "text-primary"} font-extrabold text-xl`}>{formatEGP(total)}</span></div>
              {showCost && items.length > 0 && (
                <div className="mt-3 pt-3 border-t border-dashed border-border space-y-1">
                  <PermPart page="sales" part="cost_total"><div className="flex justify-between text-xs"><span className="text-muted-foreground">إجمالي التكلفة</span><span>{formatEGP(totalCost)}</span></div></PermPart>
                  <PermPart page="sales" part="net_profit"><div className="flex justify-between"><span className="font-bold">💰 صافي الربح</span><span className={!canViewNetProfit ? "text-muted-foreground font-extrabold" : totalProfit >= 0 ? "text-success font-extrabold" : "text-destructive font-extrabold"}>{canViewNetProfit ? formatEGP(totalProfit) : NET_PROFIT_MASK}</span></div></PermPart>
                  <PermPart page="sales" part="profit_pct"><div className="flex justify-between text-xs"><span className="text-muted-foreground">نسبة الربح</span><span className={!canViewNetProfit ? "text-muted-foreground font-bold" : totalProfit >= 0 ? "text-success font-bold" : "text-destructive font-bold"}>{canViewNetProfit ? `${profitPct.toFixed(2)}%` : "---"}</span></div></PermPart>
                </div>
              )}
            </div>

            {lossItems.length > 0 && (
              <div data-testid="below-cost-box" className={`mt-3 p-3 rounded-lg text-xs ${hasLoss ? "bg-destructive/10 border border-destructive/30 text-destructive" : "bg-warning/10 border border-warning/40 text-warning"}`}>
                <div className="flex items-center gap-2 font-bold mb-1">
                  <AlertTriangle className="w-4 h-4" /> {hasLoss ? "لا يمكن إصدار الفاتورة" : "بيع بأقل من سعر الشراء"}
                </div>
                <div>المنتجات التالية يتم بيعها بأقل من سعر الشراء:</div>
                <ul className="mt-1 list-disc list-inside">
                  {lossItems.map((i) => <li key={i.product_id}>{i.product_name}</li>)}
                </ul>
                <div className="mt-1">{hasLoss
                  ? "عدّل السعر أو خفّض الخصم — البيع بأقل من سعر الشراء محتاج صلاحية يفتحها المالك."
                  : "مسموحلك — والمالك سيصله إشعار بهذه الفاتورة."}</div>
              </div>
            )}

            <Button
              className="w-full mt-4 h-14 btn-gradient text-base font-extrabold shadow-lg shadow-primary/20 hover:scale-[1.01] active:scale-[0.98] transition-transform"
              disabled={busy || !items.length || hasLoss || !paymentsValid || (overLimit && isCashierOnly)}
              onClick={() => { printAfterSaveRef.current = false; submit(); }}
              title="Ctrl+S حفظ — Ctrl+P حفظ وطباعة"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Printer className="w-4 h-4 ml-2" /> إنشاء وطباعة</>}
            </Button>
          </div>

          </div>
          )}
        </div>
      </div>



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
            <div><Label>الاسم *</Label><Input className="mt-1.5" value={newCust.name} onChange={(e) => setNewCust({ ...newCust, name: e.target.value })} /></div>
            <div><Label>التليفون</Label><Input dir="ltr" className="text-right mt-1.5" value={newCust.phone} onChange={(e) => setNewCust({ ...newCust, phone: e.target.value })} /></div>
            <div><Label>العنوان</Label><Input className="mt-1.5" value={newCust.address} onChange={(e) => setNewCust({ ...newCust, address: e.target.value })} /></div>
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
