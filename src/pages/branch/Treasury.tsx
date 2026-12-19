import { LateEntryTag } from "@/components/treasury/LateEntryTag";
import { fetchSpendable, spendableOf, sharedNote, type SpendMap } from "@/lib/spendable";
import { fetchBranchOpenShift } from "@/lib/shiftClosingDiff";
import { DateTimeBoxes } from "@/components/forms/DateTimeBoxes";
import { OptionHint } from "@/components/ui/OptionHint";
import { getDisplaySettings } from "@/lib/displaySettings";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { HINTS } from "@/lib/optionHintTexts";
import { ActionsMenu } from "@/components/table/ActionsMenu";
import { disabledVesselKeys, notInList, totalWithoutDisabled } from "@/lib/disabledVessels";
import { PermGate } from "@/components/ProtectedRoute";
import { CANCEL_CATEGORY, dropCancelledPairs } from "@/lib/voucherCancel";
import { cairoTodayDay, addDaysDay, monthStartDay } from "@/lib/cairoDate";
import { loadMyVesselRules, methodLevel, myVesselRulesCache } from "@/lib/vesselAccess";
import { FilterPortal } from "@/components/documents/FilterPortal";
import { UnifiedDocumentFilters, EMPTY_DOCUMENT_FILTERS, type DocumentFilters } from "@/components/documents/UnifiedDocumentFilters";
import { useDocUsers, docUserOptions, useUserOptions } from "@/lib/docUsers";
import { amountIn, dayIn, hasAny, searchHas } from "@/lib/listFilter";
import { MOVEMENT_PAYMENT_OPTIONS, methodMatches } from "@/lib/docMeta";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PermNeed, PermPart, usePartVisible, usePermCustomize } from "@/contexts/PermCustomize";
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from "@/components/ui/tooltip";
import { NumberedPagination } from "@/components/NumberedPagination";

// rows per page: settings ← «البحث والعرض» (owner 2026-12-10)
const PAGE_SIZE = getDisplaySettings().pageSize;
/** Strip PostgREST or()/ilike metacharacters from free text. */
const safeLike = (s: string) => s.replace(/[,()%*\\]/g, " ").trim();
import { useEffect, useState, useMemo, useRef, type ReactNode } from "react";
import { useSelectionTools } from "@/components/table/selectionTools";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { useLocation, useParams, useSearchParams } from "react-router-dom";
import { useListFilter, useRememberedFilter } from "@/hooks/useListFilter";
import { readAll, useWholeList } from "@/hooks/useWholeList";
import { EMPTY_STATE, periodOfFilter, singleValueOf, withPeriod, withSingleValue, type FilterState, type ListColumn } from "@/lib/tableFilter";
import { BranchLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { VesselsCard } from "@/components/treasury/VesselsCard";
import { VesselTransferButton, VesselTransfersTable } from "@/components/treasury/VesselTransfers";
import { PendingHawalas } from "@/components/treasury/PendingHawalas";
import { AmountField, EffectBox, EffectLine, FormShell, ShellField } from "@/components/forms/FormShell";
import { ContactTransferButton } from "@/components/treasury/ContactTransfer";
import { HawalasTable } from "@/components/treasury/HawalasTable";
import { VesselCountButton, VesselCountsTable, useVesselCountBoard } from "@/components/treasury/VesselCounts";
import { MONEY_TRANSFER_STATE_LABEL, canCancelTransfer, moneyTransferState, needsOwnerApproval, receiveSplit, receiverCanAct, sameAccountTransfer, transferEditMode } from "@/lib/treasuryTransfer";
import { CancelMoneyTransferDialog, DecideTransferEditDialog, moneyTransferEditParts, moneyTransferEditStart, saveMoneyTransferEdit, useTransferGraceHours, useTransferLimits } from "@/components/treasury/MoneyTransferDialogs";
import { EditReasonField } from "@/components/forms/EditWindow";
import { VesselAccountSelect, useHasVesselAccounts } from "@/components/payments/VesselAccountSelect";
import { choosable, loadAllPaymentMethods, type PaymentMethodOption } from "@/lib/paymentMethods";
import { REVERSAL_CATEGORIES } from "@/lib/treasuryReversals";
import { applyTreasuryView, loadCancelledOriginals, transferInView, treasuryViewOf, type TreasuryView } from "@/lib/treasuryView";
import { DataTable } from "@/components/DataTable";
import { MetricHint } from "@/components/ui/MetricHint";
import { VouchersTable } from "@/components/VouchersTable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import { accountShown, loadHiddenAccountCategories } from "@/lib/voucherAccountHide";
import { fetchAllRows } from "@/lib/fetchAll";
import { useAuth } from "@/contexts/AuthContext";
import { useReviewBase } from "@/components/review/ReviewBeforeSave";
import { formatDate, formatEGP, formatDateTime, resolveTreasuryOperationNumber, sanitizeOperationalDescription, treasuryCategoryLabel } from "@/lib/format";
import { TreasuryMovementDialog, TreasuryMovement } from "@/components/TreasuryMovementDialog";
import { DetailsChevron } from "@/components/DetailsChevron";
import { notifyMany, getBranchManagers, getTenantAdmins } from "@/lib/notifications";
import { PaymentMethodPicker, emptyPaymentValue, PaymentMethodValue } from "@/components/PaymentMethodPicker";
import { PAYMENT_METHOD_LABELS, PaymentMethod } from "@/lib/paymentMethods";
import { toast } from "sonner";
import * as XLSX from "xlsx";
import { ArrowLeftRight, FileSpreadsheet, CheckCircle2, XCircle, Wallet, Smartphone, CreditCard, Landmark, AlertTriangle, ChevronDown } from "lucide-react";
import { AttachmentsDialogButton } from "@/components/AttachmentsDialogButton";
import { FinancialAmount } from "@/components/FinancialAmount";
import { RecordAttachments } from "@/components/RecordAttachments";
import { useAttachmentCounts } from "@/hooks/useAttachmentCounts";
import { TreasuryMetricsGrid, type PeriodTransaction, type TreasuryChannel } from "@/components/treasury/TreasuryMetricsGrid";
import { detailFilter, isBuiltinVessel, methodOfWord, vesselMeaning, vesselWord, type TreasuryDetail } from "@/lib/treasuryVessels";
import { fetchTreasuryLinks, SRC_LABEL, type TreasuryLink } from "@/lib/treasuryLinks";
import { AccountCell, SourceCell, PrintDocButton } from "@/components/documents/MoneyCells";
import { DocAnnotationsButton } from "@/components/DocAnnotationsDialog";
import { openDocs, OPEN_DOCS_MAX } from "@/lib/openDocs";
import { printDocuments } from "@/lib/bulkPrint";
import { exportToExcel } from "@/lib/export";
import { Eye, Layers, Printer, Pencil, Tags, ExternalLink, ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { MovementTimeButton } from "@/components/treasury/MovementTimeButton";
import { cairoNowTime, moveTimeProblem, moveTimeText } from "@/lib/movementTime";
import { VoucherDialog } from "@/components/VoucherDialog";
import { BranchRequestButton } from "@/components/branchRequests/BranchRequestDialog";
import type { BranchRequest } from "@/lib/branchRequests";
import { rpcErrorText } from "@/lib/rpcError";
import { fetchVoucher, useVoucherActions } from "@/components/vouchers/VoucherActions";
import { SlipActions } from "@/components/treasury/SlipActions";
import { useNavigate } from "react-router-dom";

interface WalletBalances {
  cash_balance: number;
  vodafone_balance: number;
  instapay_balance: number;
  bank_balance: number;
  other_balance: number;
  total_balance: number;
}

const REVERSAL_IN = `(${REVERSAL_CATEGORIES.map((c) => `"${c}"`).join(",")})`;

/** names of the vessels made in «وسائل الدفع» (paymob → PayMob …), filled once they load (0287) */
const VESSEL_NAMES: Record<string, string> = {};
const vesselWordOf = (m?: string | null) => vesselWord(m, VESSEL_NAMES);
const methodOfWordOf = (w?: string | null) => methodOfWord(w, VESSEL_NAMES);
/** «المصدر» of a till row in words, as its cell shows it */
function treasurySourceText(r: any): string {
  const l = r.__link;
  if (l?.cancelled_voucher_number) return `إلغاء سند ${l.cancelled_voucher_number}`;
  if (l?.src_type && l?.src_id) return `${SRC_LABEL[l.src_type] ?? ""} ${l.src_number ?? ""}`.trim();
  if (!r.voucher_id && !l?.src_type) return treasuryCategoryLabel(r.category, r.type);
  return r.voucher_source === "manual" ? "يدوي" : "تلقائي";
}
/** what each column of «حركات الخزنة» shows, for the Excel filters on every row (owner 2026-10-26) */
const MOVE_COLS: ListColumn<any>[] = [
  { key: "reference_number", label: "رقم السند", kind: "text", get: (r) => resolveTreasuryOperationNumber(r.voucher_number, r.invoice_number, r.reference_number) },
  { key: "account", label: "اسم الحساب", kind: "text", get: (r) => r.__account },
  // in + / out −, so the total is the net movement
  { key: "amount", label: "المبلغ", kind: "number", get: (r) => (r.type === "income" ? 1 : -1) * (Number(r.amount) || 0), sum: true, money: true },
  { key: "category", label: "التصنيف", kind: "text", get: (r) => `${treasuryCategoryLabel(r.category, r.type)}${r.is_fee ? " (عمولة)" : ""}` },
  { key: "payment_method", label: "طريقة الدفع", kind: "text", get: (r) => vesselWordOf(r.payment_method) },
  { key: "transaction_date", label: "التاريخ", kind: "date", get: (r) => r.transaction_date },
  { key: "status", label: "الحالة", kind: "text", get: (r) => (r.voucher_status === "cancelled" ? "سند ملغي" : "نشط") },
  { key: "source", label: "المصدر", kind: "text", get: treasurySourceText },
  // 0354 (owner «طبق» 2026-12-09): the running balance of the row's OWN vessel only
  { key: "balance_after", label: "رصيد الوعاء بعد الحركة", kind: "number", get: (r) => r.balance_after },
  { key: "recipient", label: "المستلم", kind: "text", get: (r) => r.recipient_name },
  { key: "description", label: "البيان", kind: "text", get: (r) => sanitizeOperationalDescription(r.description) },
];
/**
 * the period and ONE wallet run in the database for the page (the running balance is per wallet then); every other
 * filter on the whole list — which holds every wallet of the period, so the «طريقة الدفع» arrow lists them all
 */
const needsWholeTill = (s: FilterState) => !!s.sort || Object.entries(s.filters).some(([k, f]) =>
  !((k === "transaction_date" && f.kind === "date" && !f.days?.length) || (k === "payment_method" && f.kind === "values" && f.values.length === 1 && methodOfWordOf(f.values[0]))));

export default function Treasury() {
  const { id: branchId } = useParams<{ id: string }>();
  const tabOn = usePartVisible("treasury");
  const [searchParams, setSearchParams] = useSearchParams();
  const TABS = ["movements", "receipts", "payments", "transfers", "reversals"] as const;
  const rawTab = searchParams.get("tab");
  // «الحركات النشطة / الملغاة» (owner 2026-12-09): the old reversals tab is «حركات الخزينة» in «الملغاة»
  const askedTab = (rawTab === "reversals" ? "movements" : rawTab as (typeof TABS)[number] | null) ?? "movements";
  // a tab hidden for this person (permissions 0114) falls back to the first one he can see
  const initialTab = tabOn(`tab_${askedTab}`) ? askedTab : (TABS.find((t) => tabOn(`tab_${t}`)) ?? askedTab);
  const canSeeCancelled = tabOn("tab_reversals");
  const view: TreasuryView = canSeeCancelled ? treasuryViewOf(searchParams.get("view"), rawTab) : "active";
  const setView = (v: TreasuryView) => setSearchParams((p) => {
    if (p.get("tab") === "reversals") p.set("tab", "movements");
    if (v === "cancelled") p.set("view", "cancelled"); else p.delete("view");
    return p;
  }, { replace: true });
  /** the movements table shows «الملغاة» (reversal rows + the rows they cancelled) */
  const reversalView = view === "cancelled";
  // rows a reversal cancelled (+ the reasons), per branch; null until read
  const [cancelled, setCancelled] = useState<{ ids: string[]; reasons: Record<string, string> } | null>(null);
  useEffect(() => {
    if (!branchId) return;
    let off = false;
    const read = () => loadCancelledOriginals(branchId).then((r) => { if (!off) setCancelled(r); }).catch(() => { if (!off) setCancelled({ ids: [], reasons: {} }); });
    read();
    window.addEventListener("treasury:refresh", read);
    return () => { off = true; window.removeEventListener("treasury:refresh", read); };
  }, [branchId]);
  const cancelledSet = useMemo(() => new Set(cancelled?.ids ?? []), [cancelled]);
  const cancelledSig = cancelled ? cancelled.ids.length + ":" + cancelled.ids.slice(-3).join(",") : "…";
  /** the voucher tabs carry their own filter (the one filter of the tab): the movements filter would be a second box */
  const onVoucherTab = initialTab === "receipts" || initialTab === "payments";
  // tabs with a filter of their own: the movements filter is hidden there and the cards follow THAT filter's period
  const ownFilter = onVoucherTab || initialTab === "transfers" || (initialTab as string) === "vessel_transfers" || (initialTab as string) === "vessel_counts" || (initialTab as string) === "hawalas";
  const { user, profile, branches, isAdmin, hasRole, canInBranch, isOwner, can } = useAuth();
  const reviewBase = useReviewBase(branchId);
  /** «سند قبض / صرف جديد» in the page header (owner 2026-12-02) */
  const [newVoucher, setNewVoucher] = useState<"receipt" | "payment" | null>(null);
  // 0294: «تسوية الوعاء» — the board says who may count (owner / approval mode) and lists the counts
  const { board: vesselBoard, reload: reloadVesselBoard } = useVesselCountBoard(branchId);
  // 0285: «تحويل الفلوس بين الفروع» — يبعت / يستلم per person per branch (owner sets them)
  const canTransfer = !!branchId && canInBranch("money_transfers.create", branchId);
  // 0312 (owner 2026-12-03): a permission, not only the role — «أرصدة الخزينة والأوعية» (default: managers; owner opens it per person)
  const canSeeBalances = isAdmin || hasRole("viewer") || (!!branchId && canInBranch("treasury_balances.view", branchId));
  // «افتح الصفحة وظبطها»: the page shows whole; each balance card's switch also opens / leaves
  // «أرصدة الخزينة والأوعية» for that person (PermNeed) — one switch, what is green is what he sees (2026-12-03)
  const customizing = usePermCustomize().active;
  const showBalances = canSeeBalances || customizing;

  const [rows, setRows] = useState<any[]>([]);
  const [transfers, setTransfers] = useState<any[]>([]);
  /** 0363: what each vessel can pay now (a shared wallet = its whole balance, every branch) */
  const [spendMap, setSpendMap] = useState<SpendMap | null>(null);
  const [walletBalances, setWalletBalances] = useState<WalletBalances>({
    cash_balance: 0, vodafone_balance: 0, instapay_balance: 0, bank_balance: 0, other_balance: 0, total_balance: 0,
  });
  const [lowThreshold, setLowThreshold] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"all" | "income" | "expense">("all");
  // Excel filters of «حركات الخزنة» (owner 2026-10-26), remembered per tab. The bar's period and wallet ARE the
  // «التاريخ» / «طريقة الدفع» column filters (both stay, linked).
  const { pathname } = useLocation();
  // owner 2026-12-10: the period it opens on comes from settings ← «البحث والعرض» (default: the current month);
  // v2 = applied once on every device, then each device remembers its own choice
  const [colState, setColState] = useRememberedFilter(
    `xf:v2:${pathname}:${reversalView ? "reversals" : "movements"}`, undefined, { page: "treasury", column: "transaction_date" },
  );
  // every vessel's name (0287: PayMob / الخزينة … no longer show as «كاش»); a re-render once they load
  const [allVessels, setAllVessels] = useState<PaymentMethodOption[]>([]);
  useEffect(() => { loadAllPaymentMethods().then((m) => {
    for (const o of m) if (o.label) VESSEL_NAMES[o.value] = o.label;
    setAllVessels(m);
  }).catch(() => {}); }, []);
  // owner 2026-12-05: a vessel switched off is gone from this page (list, balance, table, movements) — reports keep it
  const disabledVessels = useMemo(() => disabledVesselKeys(allVessels), [allVessels]);
  const disabledIn = notInList(disabledVessels);
  const methodFilter: "all" | PaymentMethod = methodOfWordOf(singleValueOf(colState, "payment_method")) ?? "all";
  const setMethodFilter = (m: "all" | PaymentMethod) => setColState(withSingleValue(colState, "payment_method", m === "all" ? "" : vesselWordOf(m)));
  // 0287: one number of a vessel (from «حسابات الأوعية»), and the banner of what a card click shows
  const [accountFilter, setAccountFilter] = useState<{ id: string | null } | null>(null);
  const [detailLabel, setDetailLabel] = useState("");
  const [openTransfer, setOpenTransfer] = useState(false);
  // owner 2026-12-11 (محمود علاء's screenshot): with HIS OWN shift open, cash leaves the drawer — show what the drawer
  // holds, not the whole branch cash (the server refuses more than the drawer: DRAWER_SHORT, 0368)
  const [myDrawer, setMyDrawer] = useState<number | null>(null);
  useEffect(() => {
    if (!openTransfer || !branchId) { setMyDrawer(null); return; }
    fetchBranchOpenShift(branchId).then((sh) => setMyDrawer(sh?.mine && sh.expected != null ? sh.expected : null)).catch(() => setMyDrawer(null));
  }, [openTransfer, branchId]);
  const [openReject, setOpenReject] = useState<any | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [tForm, setTForm] = useState({ to: "", amount: "", reason: "", date: cairoTodayDay(), time: "" });
  // 0140: receive part / all of a money transfer (the rest goes back to the sender)
  const [receiveRow, setReceiveRow] = useState<any | null>(null);
  const [receiveAmount, setReceiveAmount] = useState("");
  const [receiveNote, setReceiveNote] = useState("");
  // one window for the receiver (owner 2026-12-09): «تأكيد الاستلام» and «رفض» side by side
  const [receiveMode, setReceiveMode] = useState<"receive" | "reject">("receive");
  const [tPayment, setTPayment] = useState<PaymentMethodValue>(emptyPaymentValue("cash"));
  const limits = useTransferLimits();
  const isOwnerUser = !!isOwner;
  // 0330: «التاريخ والوقت» — owner / manager, or what the owner opened for this employee in this branch
  const canTransferDate = isAdmin || isOwnerUser || (!!branchId && canInBranch("doc_backdate.create", branchId));
  const canTransferTime = isAdmin || isOwnerUser || (!!branchId && canInBranch("doc_time.create", branchId));
  const canMoveTime = isOwnerUser || (!!branchId && canInBranch("move_time.update", branchId));
  const [editTransfer, setEditTransferRow] = useState<any | null>(null);
  // owner 2026-12-12 «أي تعديل يفتح الشاشة الأصلية»: «تعديل» opens «تحويل لفرع آخر» filled with the saved transfer
  const [editReason, setEditReason] = useState("");
  const setEditTransfer = (row: any | null) => {
    setEditTransferRow(row);
    setEditReason("");
    if (row) { const st = moneyTransferEditStart(row); setTForm(st.form); setTPayment(st.pay); }
    else { setTForm({ to: "", amount: "", reason: "", date: cairoTodayDay(), time: "" }); setTPayment(emptyPaymentValue("cash")); }
  };
  const [cancelTransfer, setCancelTransfer] = useState<any | null>(null);
  // 0359: edit requests waiting on a received transfer, by transfer id
  const [editReqs, setEditReqs] = useState<Record<string, any>>({});
  const [decideReq, setDecideReq] = useState<any | null>(null);
  const graceHours = useTransferGraceHours();
  // 0285: the vessel / number the money really arrived on
  const [receiveMethod, setReceiveMethod] = useState("cash");
  const [receiveAccount, setReceiveAccount] = useState("");
  const receiveHasAcc = useHasVesselAccounts(receiveMethod);
  const [vesselOptions, setVesselOptions] = useState<PaymentMethodOption[]>([]);
  useEffect(() => { loadAllPaymentMethods().then((m) => setVesselOptions(m.filter(choosable))).catch(() => {}); }, []);
  const vesselName = (m: string) => vesselOptions.find((o) => o.value === m)?.label ?? PAYMENT_METHOD_LABELS[m as PaymentMethod] ?? m;
  const [viewTransfer, setViewTransfer] = useState<any | null>(null);
  const [viewMovement, setViewMovement] = useState<TreasuryMovement | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Map<string, any>>(new Map());
  const toggleSel = (r: any) => setSelected((prev) => { const n = new Map(prev); if (n.has(r.id)) n.delete(r.id); else n.set(r.id, r); return n; });
  const { from: movFrom, to: movTo } = periodOfFilter(colState, "transaction_date");
  // owner 2026-12-02: on «سندات القبض / الصرف» the cards above follow THAT tab's filter (its period), not the hidden movements one
  // ONE filter for the whole page (owner 2026-12-02): every tab and every card reads the movements' period
  const fromDate = movFrom;
  const toDate = movTo;
  const setPeriod = (f: string, t: string) => setColState(withPeriod(colState, "transaction_date", f, t));
  const setFromDate = (v: string) => setPeriod(v, movTo);
  const setToDate = (v: string) => setPeriod(movFrom, v);
  const [searchText, setSearchText] = useState("");
  const [notesText, setNotesText] = useState("");
  const [minAmount, setMinAmount] = useState("");
  const [maxAmount, setMaxAmount] = useState("");
  const [search, setSearch] = useState("");
  const [notesSearch, setNotesSearch] = useState("");
  // unified filter (2026-11-18): «اللي سجّل الحركة» = treasury.created_by
  const [createdBy, setCreatedBy] = useState("");
  // «التصنيف» of the movements filter: the category column of the till row (what the table shows through treasuryCategoryLabel)
  // the page's ONE filter box: the active tab's filter is drawn in this slot (movements' own, or the tab's via FilterPortal)
  const [filterSlot, setFilterSlot] = useState<HTMLElement | null>(null);
  // the same account balances the vessels card adds up, so the balance card's vessel list reads the same numbers
  const [vesselAccountRows, setVesselAccountRows] = useState<{ payment_method: string; balance: number | string }[]>([]);
  useEffect(() => {
    if (!branchId) return;
    (supabase.rpc as any)("vessel_account_balances", { p_branch: branchId }).then(({ data }: any) => setVesselAccountRows((data ?? []) as any[]));
  }, [branchId, walletBalances.total_balance]);
  // one vessel's balance now (its numbers' balances when it has some), and the till's total without the vessels switched off
  const vesselBalanceNow = (m: string): number => {
    if (m === "cash") return Number(walletBalances.cash_balance) || 0;
    const accs = vesselAccountRows.filter((a) => a.payment_method === m);
    return accs.length ? accs.reduce((t, a) => t + Number(a.balance || 0), 0) : Number((walletBalances as any)[`${m}_balance`]) || 0;
  };
  const shownTotal = totalWithoutDisabled(Number(walletBalances.total_balance), disabledVessels, vesselBalanceNow);
  const [categoryFilter, setCategoryFilter] = useState("");
  const [categoryOptions, setCategoryOptions] = useState<{ value: string; label: string }[]>([]);
  useEffect(() => {
    if (!branchId) return;
    (supabase.from("treasury") as any).select("category").eq("branch_id", branchId).not("category", "is", null).limit(3000)
      .then(({ data }: any) => {
        const seen = Array.from(new Set(((data ?? []) as any[]).map((r) => String(r.category)).filter(Boolean)));
        setCategoryOptions(seen.map((v) => ({ value: v, label: treasuryCategoryLabel(v) })).sort((a, b) => a.label.localeCompare(b.label, "ar")));
      });
  }, [branchId]);
  const recordedByOptions = docUserOptions(useDocUsers(branchId), "id");
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [periodRows, setPeriodRows] = useState<PeriodTransaction[]>([]);
  const [periodLoading, setPeriodLoading] = useState(true);
  /** «الرصيد الافتتاحي»: the till's balance the moment the period starts (null while loading) */
  const [openingBalance, setOpeningBalance] = useState<number | null>(null);
  useEffect(() => { const t = setTimeout(() => setSearch(searchText.trim()), 300); return () => clearTimeout(t); }, [searchText]);
  useEffect(() => { const t = setTimeout(() => setNotesSearch(notesText.trim()), 300); return () => clearTimeout(t); }, [notesText]);
  const colStateSig = JSON.stringify(colState);
  const accSig = accountFilter ? `acc:${accountFilter.id ?? "none"}` : "";
  useEffect(() => { setPage(1); setSelected(new Map()); }, [fromDate, toDate, search, notesSearch, minAmount, maxAmount, tab, methodFilter, reversalView, colStateSig, createdBy, categoryFilter, accSig]);
  const resetFilters = () => {
    setColState(EMPTY_STATE); setSearchText(""); setNotesText(""); setSearch(""); setNotesSearch("");
    setMinAmount(""); setMaxAmount(""); setTab("all"); setCreatedBy(""); setCategoryFilter(""); setAccountFilter(null); setDetailLabel("");
  };
  /** the unified filter's applied values ↔ this page's state (period and wallet live in the column filters) */
  const barValue: DocumentFilters = {
    ...EMPTY_DOCUMENT_FILTERS, q: search, from: fromDate, to: toDate, status: tab === "all" ? "" : tab,
    payment: methodFilter === "all" ? "" : methodFilter, amountMin: minAmount, amountMax: maxAmount, notes: notesSearch, recipient: createdBy, categoryId: categoryFilter,
  };
  const applyBar = (n: DocumentFilters) => {
    setSearchText(n.q); setSearch(n.q.trim()); setNotesText(n.notes); setNotesSearch(n.notes.trim());
    setMinAmount(n.amountMin); setMaxAmount(n.amountMax); setTab((n.status || "all") as any); setCreatedBy(n.recipient); setCategoryFilter(n.categoryId);
    let st = withPeriod(colState, "transaction_date", n.from, n.to);
    st = withSingleValue(st, "payment_method", n.payment ? vesselWordOf(n.payment) : "");
    setColState(st);
  };

  /** the fields every tab shares, set from any tab's filter (the tab's own fields stay with the tab) */
  const applyShared = (n: DocumentFilters) => {
    setSearchText(n.q); setSearch(n.q.trim()); setNotesText(n.notes); setNotesSearch(n.notes.trim());
    setMinAmount(n.amountMin); setMaxAmount(n.amountMax); setCreatedBy(n.recipient);
    let st = withPeriod(colState, "transaction_date", n.from, n.to);
    st = withSingleValue(st, "payment_method", n.payment ? vesselWordOf(n.payment) : "");
    setColState(st);
  };

  /** Applies the page's filters to any treasury query (shared by table page + period totals; the whole list leaves the wallet out). */
  const applyFilters = (q: any, forTable = false, withMethod = true) => {
    let tq = q.eq("branch_id", branchId!);
    // the movements table leaves reversal rows to their own tab; period totals keep every row (true money)
    if (forTable) tq = applyTreasuryView(tq, view, cancelled?.ids ?? [], REVERSAL_IN);
    if (fromDate) tq = tq.gte("transaction_date", fromDate);
    if (toDate) tq = tq.lte("transaction_date", toDate);
    // the page's shared fields (period, search, amount, payment, notes, who recorded) narrow the cards on EVERY tab;
    // the movements-only ones (income / expense, account, category) only while the movements tabs show them
    if (!ownFilter) {
      if (tab !== "all") tq = tq.eq("type", tab);
      if (accountFilter) tq = accountFilter.id ? tq.eq("vessel_account_id", accountFilter.id) : tq.is("vessel_account_id", null);
      if (categoryFilter) tq = tq.eq("category", categoryFilter);
    }
    if (withMethod && methodFilter !== "all") tq = tq.eq("payment_method", methodFilter);
    if (disabledIn) tq = tq.or(disabledIn);
    const s = safeLike(search);
    // 0287: a number typed in the search finds the rows sent from / to it too
      if (s) {
      // «smart» search (owner 2026-12-02): a vessel's or a category's NAME finds its rows too, and a plain number finds that amount
      const low = s.toLowerCase();
      const byMethod = channels.filter((c) => c.label.toLowerCase().includes(low)).map((c) => `payment_method.eq.${c.method}`);
      const byCategory = categoryOptions.filter((c) => c.label.toLowerCase().includes(low)).map((c) => `category.eq.${c.value}`);
      const byAmount = /^\d+(\.\d+)?$/.test(s) ? [`amount.eq.${Number(s)}`] : [];
      tq = tq.or([`reference_number.ilike.%${s}%`, `description.ilike.%${s}%`, `category.ilike.%${s}%`, `transfer_to_account.ilike.%${s}%`, `transfer_from_account.ilike.%${s}%`, ...byMethod, ...byCategory, ...byAmount].join(","));
      }
    const n = safeLike(notesSearch);
    if (n) tq = tq.ilike("description", `%${n}%`);
    if (minAmount !== "" && !isNaN(Number(minAmount))) tq = tq.gte("amount", Number(minAmount));
    if (maxAmount !== "" && !isNaN(Number(maxAmount))) tq = tq.lte("amount", Number(maxAmount));
    if (createdBy) tq = tq.eq("created_by", createdBy);
    return tq;
  };

  // Period totals need every filtered row (table is paginated) — lean columns only, refetched only when filters change.
  const loadPeriod = async () => {
    setPeriodLoading(true);
    try {
      const data = await fetchAllRows<PeriodTransaction & { id: string; category?: string | null; reference_id?: string | null }>(() =>
        applyFilters(supabase.from("treasury").select("id,type,payment_method,amount,vessel_account_id,category,reference_id")).order("transaction_date").order("id"));
      // 0313 (owner 2026-12-03): a cancelled voucher and its reversal leave «دخل / خرج» — as if it never happened
      const refs = [...new Set(data.filter((r) => r.category === CANCEL_CATEGORY && r.reference_id).map((r) => r.reference_id as string))];
      const till: Record<string, string> = {};
      for (let i = 0; i < refs.length; i += 200) {
        const { data: vs } = await supabase.from("vouchers").select("id,treasury_id").in("id", refs.slice(i, i + 200));
        ((vs ?? []) as any[]).forEach((v) => { if (v.treasury_id) till[v.id] = v.treasury_id; });
      }
      setPeriodRows(dropCancelledPairs(data, till));
    } finally { setPeriodLoading(false); }
    // opening balance = balance now − the net of EVERY movement from the period's first day on (no other filter applies)
    try {
      let oq: any = supabase.from("treasury").select("id,type,amount").eq("branch_id", branchId!);
      if (fromDate) oq = oq.gte("transaction_date", fromDate);
      if (disabledIn) oq = oq.or(disabledIn);
      const after = await fetchAllRows<PeriodTransaction>(() => oq.order("id"));
      const net = after.reduce((t, r) => t + (r.type === "income" ? 1 : -1) * (Number(r.amount) || 0), 0);
      setOpeningBalance(Math.round((shownTotal - net) * 100) / 100);
    } catch { setOpeningBalance(null); }
  };
  useEffect(() => { if (branchId) loadPeriod(); }, [branchId, ownFilter, fromDate, toDate, search, notesSearch, minAmount, maxAmount, tab, methodFilter, createdBy, categoryFilter, accSig, walletBalances.total_balance, disabledIn, shownTotal]);

  /** what the table shows beyond the till row: its voucher / invoice, the till after it (0097) and its account / source (0099) */
  const enrichMovements = async (movements: any[], signal?: AbortSignal): Promise<any[]> => {
    // owner 2026-12-03: categories chosen in settings show no account name
    const hiddenAcc = await loadHiddenAccountCategories();
    const movementIds = movements.map((row) => row.id);
    const referenceIds = Array.from(new Set(movements.map((row) => row.reference_id).filter((id): id is string => Boolean(id))));
    const chunks = <T,>(a: T[], n = 200) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
    const inChunks = async (ids: string[], q: (c: string[]) => any) => (await Promise.all(chunks(ids).map(async (c) => {
      let b = q(c);
      if (signal) b = b.abortSignal(signal);
      return ((await b).data ?? []) as any[];
    }))).flat();
    const [vouchers, invoices] = await Promise.all([
      inChunks(movementIds, (c) => supabase.from("vouchers").select("id,treasury_id,voucher_number,status,party_name,recipient_name,description,type,source,source_type,party_id,amount,category_id,branch_id,created_at").in("treasury_id", c)),
      inChunks(referenceIds, (c) => supabase.from("invoices").select("id,invoice_number").in("id", c)),
    ]);
    const voucherByMovement = new Map(vouchers.map((voucher) => [voucher.treasury_id, voucher.voucher_number]));
    const voucherRowByMovement = new Map(vouchers.map((voucher: any) => [voucher.treasury_id, voucher]));
    const invoiceByReference = new Map(invoices.map((invoice) => [invoice.id, invoice.invoice_number]));
    // the till after each row (0097), in the table's own order
    let balQ: any = movementIds.length ? supabase.rpc("treasury_balance_after" as any, { p_branch: branchId, p_ids: movementIds, p_method: methodFilter === "all" ? null : methodFilter } as any) : null;
    if (balQ && signal) balQ = balQ.abortSignal(signal);
    const { data: bal } = balQ ? await balQ : { data: [] as any[] };
    const balanceAfter = new Map(((bal ?? []) as any[]).map((b) => [b.id, Number(b.balance_after)]));
    // «اسم الحساب» / «المصدر» of every row (0099)
    const links = await fetchTreasuryLinks(movementIds, signal).catch(() => new Map<string, TreasuryLink>());
    return movements.map((row) => ({
      ...row,
      party_name: (voucherRowByMovement.get(row.id) as any)?.party_name ?? null,
      __link: links.get(row.id) ?? null,
      __account: accountShown(links.get(row.id)?.account_name ?? (voucherRowByMovement.get(row.id) as any)?.party_name ?? null, hiddenAcc, (voucherRowByMovement.get(row.id) as any)?.category_id, row.category),
      voucher_source: links.get(row.id)?.voucher_source ?? null,
      recipient_name: (voucherRowByMovement.get(row.id) as any)?.recipient_name ?? null,
      balance_after: balanceAfter.get(row.id) ?? null,
      voucher_number: voucherByMovement.get(row.id) ?? null,
      voucher_id: (voucherRowByMovement.get(row.id) as any)?.id ?? null,
      voucher_status: (voucherRowByMovement.get(row.id) as any)?.status ?? null,
      voucher_description: (voucherRowByMovement.get(row.id) as any)?.description ?? null,
      // the moment the voucher was really written (the till row's own created_at sits on its day) — «اتسجل بتاريخ قديم»
      voucher_created_at: (voucherRowByMovement.get(row.id) as any)?.created_at ?? null,
      // the voucher's own fields the row actions decide on (same rules as the voucher tabs)
      __voucher: voucherRowByMovement.get(row.id) ?? null,
      invoice_number: row.reference_id ? invoiceByReference.get(row.reference_id) ?? null : null,
    }));
  };

  // the voucher tabs' «تعديل / تغيير التصنيف / إلغاء» on the till's rows (shared hook, same rules and dialogs)
  const va = useVoucherActions(() => { load(); window.dispatchEvent(new Event("treasury:refresh")); });
  const navTo = useNavigate();
  const load = async () => {
    setLoading(true);
    const tq = applyFilters(supabase.from("treasury").select("*", { count: "exact" }), true);
    const offset = (page - 1) * PAGE_SIZE;
    const [tr, tt, wb, br] = await Promise.all([
      tq.order("moved_at", { ascending: false }).order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + PAGE_SIZE - 1),
      fetchAllRows<any>(() => supabase.from("treasury_transfers").select("*, from_branch:branches!from_branch_id(name), to_branch:branches!to_branch_id(name)").or(`from_branch_id.eq.${branchId},to_branch_id.eq.${branchId}`).order("created_at", { ascending: false }).order("id")).then((data) => ({ data, error: null })),
      supabase.rpc("get_branch_wallet_balances", { p_branch_id: branchId! }),
      supabase.from("branches").select("low_balance_threshold, tenant_id, name").eq("id", branchId!).maybeSingle(),
    ]);
    const movements = (tr.data ?? []) as TreasuryMovement[];
    setRows(await enrichMovements(movements));
    setTotalCount(tr.count ?? 0);
    setTransfers(tt.data ?? []);
    const trIds = (tt.data ?? []).filter((t: any) => t.acknowledged_at && !t.cancelled_at).map((t: any) => t.id);
    if (trIds.length) {
      const { data: er } = await (supabase.from("transfer_edit_requests" as any) as any).select("*").eq("status", "pending").in("transfer_id", trIds.slice(0, 300));
      setEditReqs(Object.fromEntries(((er ?? []) as any[]).map((q) => [q.transfer_id, q])));
    } else setEditReqs({});
    const balances = (wb.data && wb.data[0]) ? (wb.data[0] as any) : null;
    if (balances) setWalletBalances(balances);
    fetchSpendable(branchId!).then(setSpendMap).catch(() => setSpendMap(null));
    const threshold = Number((br.data as any)?.low_balance_threshold ?? 0);
    setLowThreshold(threshold);
    setLoading(false);
    // Low balance alert + once-per-day notification
    if (balances && threshold > 0 && Number(balances.total_balance) < threshold) {
      const key = `low_balance_notified_${branchId}_${cairoTodayDay()}`;
      if (!localStorage.getItem(key)) {
        localStorage.setItem(key, "1");
        const brName = (br.data as any)?.name ?? "الفرع";
        const tenantId = (br.data as any)?.tenant_id;
        const [managers, admins] = await Promise.all([
          getBranchManagers(branchId!),
          tenantId ? getTenantAdmins(tenantId) : Promise.resolve([] as string[]),
        ]);
        const recipients = Array.from(new Set([...(managers ?? []), ...(admins ?? [])]));
        if (recipients.length) {
          await notifyMany(recipients, {
            title: "⚠️ تنبيه: رصيد الخزينة منخفض",
            body: `${brName} — الرصيد الحالي ${formatEGP(Number(balances.total_balance))} أقل من الحد ${formatEGP(threshold)}`,
            type: "general",
            link: `/branch/${branchId}/treasury`,
            relatedEntity: "treasury_low_balance",
          });
        }
      }
    }
  };
  // ===== the whole list behind the 50-row pages (Excel filters, owner 2026-10-26) =====
  // A column filter (other than the period / one wallet) or a sort reads every row the bar's filters leave — enriched
  // like the page — and pages it here; otherwise the database pages it as before. The wallet stays out of that read
  // (applied in memory like any column filter) so its arrow still lists every wallet with its count, as in Excel; it
  // is in the signature only because the running balance is per wallet.
  const wholeSig = `${branchId}|${reversalView}|${cancelledSig}|${fromDate}|${toDate}|${search}|${notesSearch}|${minAmount}|${maxAmount}|${tab}|${methodFilter}|${createdBy}|${categoryFilter}|${accSig}`;
  const whole = useWholeList<any>(wholeSig, async (signal) => {
    const all = await readAll<any>(() => applyFilters(supabase.from("treasury").select("*"), true, false)
      .order("moved_at", { ascending: false }).order("created_at", { ascending: false }).order("id", { ascending: false }), signal);
    return enrichMovements(all, signal);
  }, { auto: needsWholeTill(colState) });
  const { result: listRes, adapter: listAdapter, state: colEff } = useListFilter({
    rows: whole.rows, columns: MOVE_COLS, state: colState, onChange: setColState, ensureRows: whole.ensure,
  });
  const wholeMode = needsWholeTill(colEff);
  useEffect(() => { load(); }, [branchId, fromDate, toDate, search, notesSearch, minAmount, maxAmount, tab, methodFilter, createdBy, categoryFilter, wholeMode ? 0 : page, reversalView, cancelledSig, accSig]);
  useRealtimeRefresh(["vouchers", "treasury", "treasury_transfers"], () => { load(); loadPeriod(); whole.refresh(); });

  const filtered = wholeMode ? (listRes ? listRes.rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) : []) : rows;
  const shownCount = wholeMode ? (listRes ? listRes.rows.length : 0) : totalCount;
  const pageCount = Math.max(1, Math.ceil(shownCount / PAGE_SIZE));
  const tableAdapter = useMemo(() => ({ ...listAdapter, shown: listAdapter.shown ?? totalCount }), [listAdapter, totalCount]);
  /** in / out of what the table covers: the page, or every filtered row */
  const footerRows = wholeMode && listRes ? listRes.rows : filtered;


  const transfer = async () => {
    if (!tForm.to || !tForm.amount) return toast.error("املأ البيانات");
    const amt = Number(tForm.amount);
    if (amt <= 0) return toast.error("المبلغ يجب أن يكون أكبر من صفر");
    const tErr = (await import("@/lib/paymentMethods")).validateTransferPayment(tPayment);
    if (tErr) return toast.error(tErr);
    // also add transfer_from_account if set
    (tPayment as any).transfer_from_account = tPayment.transfer_from_account ?? null;

    const walletKey = `${tPayment.method}_balance` as keyof WalletBalances;
    const available = spendableOf(spendMap, tPayment.method) ?? Number(walletBalances[walletKey] ?? 0);
    // 0317: the same account on both sides = no commission
    const sameAcc = sameAccountTransfer(tPayment.transfer_from_account, tPayment.transfer_to_account);
    if (available < amt + (sameAcc ? 0 : tPayment.fee_amount)) {
      return toast.error(`رصيد وعاء ${vesselWordOf(tPayment.method)}${sharedNote(spendMap, tPayment.method)} غير كافٍ — المتاح: ${formatEGP(available)}`);
    }

    const tTime = canTransferTime ? tForm.time : "";
    const tp = moveTimeProblem(tForm.date || cairoTodayDay(), tTime, cairoTodayDay(), cairoNowTime());
    if (tp) return toast.error(tp);
    const { data: newTransferId, error } = await supabase.rpc((tTime ? "transfer_treasury_atomic_at" : "transfer_treasury_atomic") as any, {
      ...(tTime ? { p_time: tTime } : {}),
      p_from_branch: branchId!,
      p_to_branch: tForm.to,
      p_amount: amt,
      p_reason: tForm.reason || null,
      p_payment_method: tPayment.method,
      // the same account on both sides / cash = no commission: the amount follows the mode (it sent 15 with «none»)
      p_fee_amount: tPayment.method === "cash" || sameAcc ? 0 : tPayment.fee_amount,
      p_fee_mode: tPayment.method === "cash" || sameAcc ? "none" : (tPayment.fee_mode ?? "none"),
      p_fee_value: Number(tPayment.fee_value) || 0,
      p_reference_number: tPayment.reference_number || null,
      p_transfer_to_account: tPayment.transfer_to_account || null,
      ...(tPayment.transfer_from_account ? { p_transfer_from_account: tPayment.transfer_from_account } : {}),
      p_fee_actually_charged: true,
      p_date: canTransferDate && tForm.date ? tForm.date : null,
    } as any);
    if (error) return toast.error(error.message);

    // «إيصال التحويل» goes on the transfer itself (its 📎 in «تحويلات بين الفروع»)
    if ((tPayment.proof_files?.length ?? 0) > 0 && tPayment.method !== "cash") {
      const { data: tr } = await supabase.from("treasury_transfers").select("id")
        .eq("from_branch_id", branchId!).eq("to_branch_id", tForm.to).eq("amount", amt)
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (tr?.id) {
        const { uploadRecordAttachment } = await import("@/lib/attachmentUpload");
        for (const f of tPayment.proof_files!) {
          try { await uploadRecordAttachment("treasury_transfer", tr.id, f, user?.id); }
          catch (e: any) { toast.error(`إيصال ${f.name}: ${e?.message ?? "فشل الرفع"}`); }
        }
      } else toast.warning("الإيصال ما لم يتم رفعه — ارفعه من 📎 على التحويل");
    }

    // 0321: a send opened from «طلبات من الفروع» closes that request (all → «تم التنفيذ», less → «تم تنفيذ جزء»)
    if (fulfillReq && newTransferId) {
      const { data: fr, error: fe } = await supabase.rpc("fulfill_branch_request" as any, { p_id: fulfillReq.id, p_money_transfer: newTransferId } as any);
      if (fe) toast.error("تم التحويل لكن لم يُربط بالطلب: " + rpcErrorText(fe));
      else toast.success((fr as any)?.status === "fulfilled" ? `تم تنفيذ الطلب ${fulfillReq.request_number} بالكامل` : `تم تنفيذ جزء من الطلب ${fulfillReq.request_number}`);
      setFulfillReq(null);
    }
    const toBr = branches.find((b) => b.id === tForm.to);

    toast.success(needsOwnerApproval(amt, limits.money, isOwnerUser)
      ? `تم إرساله لصاحب الشركة يوافق — لا توجد أموال تم تحريكها حتى يوافق`
      : `تم تحويل ${formatEGP(amt)} لـ ${toBr?.name ?? "الفرع"}`);
    setOpenTransfer(false);
    setTForm({ to: "", amount: "", reason: "", date: cairoTodayDay(), time: "" });
    setTPayment(emptyPaymentValue("cash"));
    load();
  };


  const acknowledge = (t: any, mode: "receive" | "reject" = "receive") => {
    setReceiveMode(mode); setRejectReason("");
    setReceiveRow(t); setReceiveAmount(String(Number(t.amount))); setReceiveNote("");
    setReceiveMethod(t.payment_method ?? "cash"); setReceiveAccount(t.transfer_to_account ?? "");
  };
  const confirmReceive = async () => {
    if (!receiveRow) return;
    const split = receiveSplit(Number(receiveRow.amount), receiveAmount, receiveNote);
    if (split.error) return toast.error(split.error);
    const got = split.received;
    if (got > 0 && receiveHasAcc && !receiveAccount) return toast.error("اختر الرقم / الحساب الذي الأموال وصلت عليه");
    const { error } = await supabase.rpc("receive_treasury_transfer" as any, {
      p_transfer_id: receiveRow.id, p_received: got, p_note: receiveNote.trim() || null,
      p_method: receiveMethod, p_account: receiveAccount || null,
    } as any);
    if (error) return toast.error(error.message);
    const back = Number(receiveRow.amount) - got;
    toast.success(back > 0 ? `تم استلام ${formatEGP(got)} — ورجع ${formatEGP(back)} للفرع المرسل` : "تم تأكيد الاستلام");
    setReceiveRow(null); load();
  };

  const reject = async () => {
    const row = receiveRow ?? openReject;
    if (!row) return;
    if (!rejectReason.trim()) return toast.error("اكتب سبب الرفض");
    const { error } = await supabase.rpc("reject_treasury_transfer", {
      p_transfer_id: row.id, p_reason: rejectReason,
    } as any);
    if (error) return toast.error(error.message);
    toast.success("تم رفض التحويل وإرجاع المبلغ للمرسِل");
    setOpenReject(null); setReceiveRow(null); setRejectReason(""); load();
  };

  const otherBranches = branches.filter((b) => b.id !== branchId);
  const canAck = !!branchId && canInBranch("money_transfers.update", branchId);
  // 0321: «إرسال» on a «طلب أموال من فرع» opens «تحويل لفرع» filled with the request (he may send less — owner answer 3)
  const [fulfillReq, setFulfillReq] = useState<BranchRequest | null>(null);
  const askedFulfill = searchParams.get("fulfill");
  useEffect(() => {
    if (!askedFulfill || !canTransfer) return;
    const next = new URLSearchParams(searchParams); next.delete("fulfill"); setSearchParams(next, { replace: true });
    (async () => {
      const { data } = await (supabase.from("branch_requests" as any) as any).select("*").eq("id", askedFulfill).maybeSingle();
      const req = data as BranchRequest | null;
      if (!req || req.kind !== "money") return toast.error("الطلب غير موجود");
      if (req.from_branch_id !== branchId) return toast.error("هذا الطلب على فرع آخر");
      if (req.status !== "pending") return toast.info(`تم الرد على الطلب ${req.request_number} من قبل`);
      setFulfillReq(req);
      setTForm({ to: req.to_branch_id, amount: String(Number(req.amount)), reason: `تنفيذ طلب ${req.request_number}${req.reason ? ` — ${req.reason}` : ""}`, date: cairoTodayDay(), time: "" });
      setOpenTransfer(true);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askedFulfill, canTransfer]);
  // «صندوق الوارد» → «استلام» opens THIS window on that transfer (?tab=transfers&receive=<id>)
  const askedReceive = searchParams.get("receive");
  useEffect(() => {
    if (!askedReceive || !canAck) return;
    const t = transfers.find((x: any) => x.id === askedReceive);
    if (!t) return;
    if (t.to_branch_id === branchId && receiverCanAct(t)) acknowledge(t);
    const next = new URLSearchParams(searchParams); next.delete("receive"); setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askedReceive, transfers, canAck]);
  // «تحويلات بين الفروع» — unified filter (owner 2026-11-18): رقم العملية / السبب، الفترة، المبلغ، طريقة الدفع، الحالة،
  // الاتجاه (صادر / وارد)، اللي سجّل التحويل (transferred_by)
  const [tfOwn, setTf] = useState<DocumentFilters>(EMPTY_DOCUMENT_FILTERS);
  const tf: DocumentFilters = { ...tfOwn, q: barValue.q, from: barValue.from, to: barValue.to, amountMin: barValue.amountMin, amountMax: barValue.amountMax, payment: barValue.payment, recipient: barValue.recipient };
  const setTfAll = (n: DocumentFilters) => { setTf(n); applyShared(n); };
  const transferUsers = useUserOptions(transfers.map((r: any) => r.transferred_by));
  const transferState = (r: any) => moneyTransferState(r);
  const transfersShown = useMemo(() => transfers.filter((r: any) =>
    searchHas([r.reference_number, r.reason, r.from_branch?.name, r.to_branch?.name, r.amount, r.fee_amount, vesselWordOf(r.payment_method), MONEY_TRANSFER_STATE_LABEL[transferState(r) as keyof typeof MONEY_TRANSFER_STATE_LABEL], r.from_branch_id === branchId ? "صادر" : "وارد", formatDateTime(r.created_at)], tf.q) && dayIn(r.created_at, tf.from, tf.to)
    && amountIn(r.amount, tf.amountMin, tf.amountMax) && methodMatches(r.payment_method ?? "cash", tf.payment)
    && transferInView(transferState(r), view)
    && (!tf.status || transferState(r) === tf.status) && (!tf.recipient || r.transferred_by === tf.recipient)
    && (!tf.toBranch || (r.from_branch_id === branchId ? r.to_branch_id : r.from_branch_id) === tf.toBranch)
    && (!tf.settleClass || (tf.settleClass === "fee") === (Number(r.fee_amount ?? 0) > 0))
    && (!tf.fromBranch || (tf.fromBranch === "out" ? r.from_branch_id === branchId : r.to_branch_id === branchId))), [transfers, tf, branchId, view]);
  const transferAttCounts = useAttachmentCounts("treasury_transfer", useMemo(() => transfers.map((t: any) => t.id), [transfers]));
  // «إيصال التحويل» of each till movement lives on its voucher
  const movementAttCounts = useAttachmentCounts("voucher", useMemo(() => rows.map((r: any) => r.voucher_id).filter(Boolean), [rows]));

  // 0281: a vessel «مخفي خالص» for this person is not shown at all
  const [vesselRules, setVesselRules] = useState(myVesselRulesCache());
  useEffect(() => { loadMyVesselRules().then(setVesselRules).catch(() => {}); }, []);
  const shownVessel = (m: string) => m === "other" || methodLevel(vesselRules, m) !== "hidden";
  // 0287: one card per vessel by its own name (PayMob / الخزينة …) instead of «وسائل أخرى», each with what it shows
  const channels = useMemo<TreasuryChannel[]>(() => {
    const kindOf = (m: string) => (allVessels.find((o) => o.value === m) as any)?.kind ?? null;
    // every vessel of the settings (stays when a card filters the page to one vessel) + any key only the rows have
    const custom = [...new Set([...allVessels.filter((o) => (o.access ?? "use") !== "hidden").map((o) => o.value), ...periodRows.map((r) => String(r.payment_method ?? "cash"))])]
      .filter((m) => !isBuiltinVessel(m)).sort((a, b) => vesselWordOf(a).localeCompare(vesselWordOf(b), "ar"));
    return [
      { method: "cash", label: "حركة النقد (الصندوق)", icon: Wallet, color: "text-success", meaning: vesselMeaning("cash", "نقدي") },
      { method: "vodafone", label: "حركة فودافون كاش", icon: Smartphone, color: "text-destructive", meaning: vesselMeaning("vodafone", "محفظة") },
      { method: "instapay", label: "حركة انستاباي", icon: CreditCard, color: "text-primary", meaning: vesselMeaning("instapay", "انستاباي") },
      { method: "bank", label: "حركة الحساب البنكي", icon: Landmark, color: "text-primary", meaning: vesselMeaning("bank", "بنكي") },
      ...custom.map((m) => ({ method: m, label: vesselWordOf(m), icon: Wallet, color: "text-warning", meaning: vesselMeaning(m, vesselWordOf(m), kindOf(m)) })),
    ].filter((c) => shownVessel(c.method) && !disabledVessels.includes(c.method));
  }, [periodRows, vesselRules, allVessels, disabledVessels]);

  /** 0287: a card / account row → «حركات الخزنة» filtered to it, scrolled to, with a banner + «اعرض الكل» */
  const [pendingDetail, setPendingDetail] = useState<TreasuryDetail | null>(null);
  const applyDetail = (d: TreasuryDetail) => {
    const f = detailFilter(d);
    let st = f.allTime ? withPeriod(colState, "transaction_date", "", "") : colState;
    st = withSingleValue(st, "payment_method", f.method ? vesselWordOf(f.method) : "");
    setColState(st);
    setTab(f.type);
    setAccountFilter(f.account ?? null);
    setDetailLabel(f.label);
    setTimeout(() => document.getElementById("treasury-movements")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    // the cards above may still change height while the filtered rows load (2026-11-30: filter + «الأوعية» above the table) —
    // land on the table once they settled
    setTimeout(() => { const el = document.getElementById("treasury-movements"); const top = el?.getBoundingClientRect().top ?? 0;
      if (el && (top > 200 || top < -100)) el.scrollIntoView({ block: "start" }); }, 900);
  };
  const showDetails = (d: TreasuryDetail) => {
    if (initialTab !== "movements") { setPendingDetail(d); setSearchParams((p) => { p.set("tab", "movements"); return p; }, { replace: true }); return; }
    applyDetail(d);
  };
  // the remembered filters switch to the movements tab's own first; then the pick lands on them
  useEffect(() => { if (pendingDetail && initialTab === "movements") { const d = pendingDetail; setPendingDetail(null); setTimeout(() => applyDetail(d), 0); } }, [pendingDetail, initialTab]);

  // تحويلات واردة لسه محصلش عليها تأكيد استلام — الفلوس دي مش مضافة للرصيد
  const pendingIncoming = useMemo(
    () => transfers.filter((t: any) => t.to_branch_id === branchId && receiverCanAct(t)),
    [transfers, branchId]
  );
  const pendingIncomingTotal = pendingIncoming.reduce((s: number, t: any) => s + (Number(t.amount) || 0), 0);



  const [exporting, setExporting] = useState(false);
  /** `filtered` = only what the movements filter leaves (the filter's own Excel / PDF); the action menu's one is the whole ledger */
  const exportLedger = async (filtered: boolean | "pdf" = false) => {
    if (!branchId) return;
    setExporting(true);
    try {
      const base = () => supabase.from("treasury")
        .select("id,type,category,amount,description,reference_id,reference_number,payment_method,transaction_date");
      const all = await fetchAllRows<any>(() => (filtered ? applyFilters(base(), false) : base().eq("branch_id", branchId))
        .order("transaction_date", { ascending: true }).order("id"));
      const ids = all.map((r) => r.id);
      const refIds = [...new Set(all.map((r) => r.reference_id).filter(Boolean))] as string[];
      const chunk = <T,>(a: T[], n = 200) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
      const vMap = new Map<string, any>(); const iMap = new Map<string, any>();
      for (const c of chunk(ids)) {
        const { data } = await supabase.from("vouchers").select("treasury_id,voucher_number,party_name").in("treasury_id", c);
        (data ?? []).forEach((v: any) => vMap.set(v.treasury_id, v));
      }
      for (const c of chunk(refIds)) {
        const { data } = await supabase.from("invoices").select("id,invoice_number,contact:contacts!invoices_contact_id_fkey(name)").in("id", c);
        (data ?? []).forEach((v: any) => iMap.set(v.id, v));
      }
      const header = ["م", "تاريخ السند / الحركة", "رقم السند / العملية", "نوع الحركة", "التصنيف", "الجهة / المستلم", "البيان / الملاحظات", "الوعاء المالي", "وارد (+)", "منصرف (-)", "رصيد الوعاء بعد الحركة"];
      const aoa: any[][] = [header];
      // 0354: the running balance of each row's OWN vessel (cash rows → cash, wallet rows → that wallet)
      const runBy = new Map<string, number>();
      all.forEach((r, i) => {
        const v = vMap.get(r.id); const inv = r.reference_id ? iMap.get(r.reference_id) : null;
        const amt = Number(r.amount ?? 0); const isIn = r.type === "income";
        const vk = r.payment_method ?? "cash"; const run = Math.round(((runBy.get(vk) ?? 0) + (isIn ? amt : -amt)) * 100) / 100; runBy.set(vk, run);
        aoa.push([i + 1, formatDate(r.transaction_date),
          resolveTreasuryOperationNumber(v?.voucher_number, inv?.invoice_number, r.reference_number),
          isIn ? "وارد" : "منصرف", treasuryCategoryLabel(r.category, r.type),
          v?.party_name || inv?.contact?.name || "—", sanitizeOperationalDescription(r.description) || "—",
          vesselWordOf(r.payment_method),
          isIn ? amt : 0, isIn ? 0 : amt, run]);
      });
      if (filtered === "pdf") {
        const body = aoa.slice(1).map((r) => r.map((c) => String(c)));
        const { printReport } = await import("@/lib/export");
        const { sheetHtml } = await import("@/lib/tableExport");
        printReport(`كشف الخزينة (حسب الفلتر) — ${all.length} حركة`, `<h1>كشف الخزينة</h1><div class="meta">${fromDate || "البداية"} إلى ${toDate || "النهاية"} · ${all.length} حركة</div>${sheetHtml({ headers: header.map(String), rows: body })}`, { landscape: true });
        return;
      }
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      const n = all.length; const last = n + 1;
      const s = last + 2;
      XLSX.utils.sheet_add_aoa(ws, [
        ["", "إجمالي المقبوضات (الوارد)"], ["", "إجمالي المصروفات (المنصرف)"], ["", "صافي رصيد الخزينة"],
      ], { origin: `A${s}` });
      ws[`C${s}`] = { t: "n", f: n ? `SUM(I2:I${last})` : "0" };
      ws[`C${s + 1}`] = { t: "n", f: n ? `SUM(J2:J${last})` : "0" };
      ws[`C${s + 2}`] = { t: "n", f: `C${s}-C${s + 1}` };
      ws["!ref"] = `A1:K${s + 2}`;
      ws["!cols"] = [6, 18, 16, 10, 20, 24, 40, 14, 14, 14, 16].map((wch) => ({ wch }));
      ws["!views"] = [{ RTL: true }] as any;
      const wb = XLSX.utils.book_new();
      wb.Workbook = { Views: [{ RTL: true }] } as any;
      XLSX.utils.book_append_sheet(wb, ws, "كشف الخزينة");
      XLSX.writeFile(wb, `كشف-خزينة-الفرع${filtered ? "-حسب-الفلتر" : ""}-${cairoTodayDay()}.xlsx`);
      toast.success(`تم تصدير ${n} حركة`);
    } catch (e: any) {
      toast.error(e?.message ?? "تعذر التصدير");
    } finally { setExporting(false); }
  };

  // owner 2026-11-30: the movements filter sits right under «رصيد الخزنة دلوقتي» (its period drives the cards too)
  const movementFilters = (
    <PermPart page="treasury" part="filters"><UnifiedDocumentFilters
      title="حركات الخزينة"
      noun="حركة"
      shown={{ from: shownCount ? (page - 1) * PAGE_SIZE + 1 : 0, to: Math.min(page * PAGE_SIZE, shownCount), total: shownCount }}
      value={barValue}
      onChange={applyBar}
      onReset={resetFilters}
      hasAnyFilter={Object.values(barValue).some(Boolean) || colStateSig !== JSON.stringify(EMPTY_STATE)}
      showAmount
      showNotes
      searchLabel="بحث شامل (رقم العملية، البيان، التصنيف، رقم المحفظة/الحساب)"
      searchPlaceholder="رقم العملية، البيان، التصنيف، رقم المحفظة..."
      customField={(d, set) => (
        <UnifiedDocumentFilters.Field label="النوع">
          <UnifiedDocumentFilters.Select value={d.status} options={[{ value: "income", label: "دخول" }, { value: "expense", label: "خروج" }]} onChange={(v) => set({ status: v })} />
        </UnifiedDocumentFilters.Field>
      )}
      extraFields={(d, set) => (
        <UnifiedDocumentFilters.Field label="التصنيف">
          <UnifiedDocumentFilters.Select value={d.categoryId} options={categoryOptions} onChange={(v) => set({ categoryId: v })} ariaLabel="التصنيف" />
        </UnifiedDocumentFilters.Field>
      )}
      paymentOptions={[
        ...(["cash", "vodafone", "instapay", "bank"] as PaymentMethod[]).map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] })),
        // 0287: the vessels made in the settings too (PayMob / الخزينة …)
        ...allVessels.filter((o) => !isBuiltinVessel(o.value) && shownVessel(o.value) && !disabledVessels.includes(o.value)).map((o) => ({ value: o.value, label: o.label })),
      ]}
      recipientOptions={recordedByOptions}
      recipientLabel="من سجّل الحركة"
      exports={canSeeBalances ? { excel: () => exportLedger(true), pdf: () => exportLedger("pdf"), busy: exporting } : false}
    /></PermPart>
  );

  const filterBox = <div><div>{ownFilter ? null : movementFilters}</div><div ref={setFilterSlot} /></div>;

  return (
    <BranchLayout>
      <PageHeader title="الخزينة" subtitle="عرض فقط — كل الحركات تتم عبر سندات القبض والصرف"
        actions={<div className="flex flex-wrap items-center gap-2">
          {branchId && (
            <PermGate perm="receipt_vouchers.create" branch={branchId}><Button type="button" onClick={() => setNewVoucher("receipt")} data-testid="new-receipt-voucher"
              className="gap-1.5 border border-success/50 bg-success/10 text-success hover:bg-success/20 font-semibold"><ArrowDownLeft className="w-4 h-4" /> سند قبض جديد</Button></PermGate>
          )}
          {branchId && (
            <PermGate perm="payment_vouchers.create" branch={branchId}><Button type="button" onClick={() => setNewVoucher("payment")} data-testid="new-payment-voucher"
              className="gap-1.5 border border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20 font-semibold"><ArrowUpRight className="w-4 h-4" /> سند صرف جديد</Button></PermGate>
          )}
          {/* the till's actions in ONE «⋮ إجراءات» (owner 2026-11-28); the rows of every tab have their own «⋮».
              «طلب أموال من فرع» lives here too (owner 2026-12-05 «حطها في زرار الإجراءات») */}
          <ActionsMenu testId="treasury-actions">
            <BranchRequestButton kind="money" branchId={branchId} />
            {branchId && canInBranch("vessel_transfers.create", branchId) && (
              <VesselTransferButton branchId={branchId} onDone={() => window.dispatchEvent(new Event("treasury:refresh"))} />
            )}
            {branchId && (
              <VesselCountButton branchId={branchId} board={vesselBoard} onDone={() => window.dispatchEvent(new Event("treasury:refresh"))} />
            )}
            {branchId && <ContactTransferButton branchId={branchId} onDone={() => window.dispatchEvent(new Event("treasury:refresh"))} />}
            {!!branchId && otherBranches.length > 0 && (
              <PermGate perm="money_transfers.create" branch={branchId} bare><PermPart page="treasury" part="transfer_button"><Button className="btn-gradient" onClick={() => setOpenTransfer(true)}>
                <ArrowLeftRight className="w-4 h-4 ml-1" /> تحويل لفرع
              </Button></PermPart></PermGate>
            )}
          </ActionsMenu>
        </div>}
      />

      {branchId && <PendingHawalas branchId={branchId} onChanged={() => window.dispatchEvent(new Event("treasury:refresh"))} />}

      {showBalances ? (
        <PermNeed perm="treasury_balances.view"><TreasuryMetricsGrid
          cumulativeBalance={shownTotal}
          vesselBalances={channels.map((c) => ({ value: c.method, label: c.label, balance: vesselBalanceNow(c.method) }))}
          periodRows={periodRows}
          openingBalance={openingBalance}
          channels={channels}
          loading={periodLoading}
          onPick={showDetails}
          afterBalance={<PermNeed>{filterBox}</PermNeed>}
          showChannels={false}
          lowThresholdAlert={lowThreshold > 0 && shownTotal < lowThreshold ? (
            <div className="mt-4 flex items-center justify-center gap-2 p-3 rounded-lg bg-destructive/10 text-destructive border border-destructive/30">
              <AlertTriangle className="w-5 h-5" />
              <span className="font-semibold">تنبيه: الرصيد أقل من الحد المسموح ({formatEGP(lowThreshold)})</span>
            </div>
          ) : null}
        /></PermNeed>
      ) : (
        <>
          <div className="card-elevated p-6 mb-6 text-center text-muted-foreground">
            أرصدة الخزينة غير متاحة لدورك. يمكنك تسجيل الحركات فقط.
          </div>
          {filterBox}
        </>
      )}

      {/* owner 2026-11-30 «الاول»: the vessel cards + «حسابات الأوعية» + «عمولات التحويل» are ONE card */}
      {showBalances && branchId && <PermNeed perm="treasury_balances.view"><PermPart page="treasury" part="transfer_fees" group><VesselsCard branchId={branchId} channels={channels} periodRows={periodRows}
        cashBalance={Number(walletBalances.cash_balance)} walletBalances={walletBalances as unknown as Record<string, number>}
        from={fromDate || undefined} to={toDate || undefined} loading={periodLoading}
        onPick={showDetails} onPickAccount={(a) => showDetails({ kind: "account", ...a })} narrowed={!!detailLabel} /></PermPart></PermNeed>}

      {pendingIncoming.length > 0 && (
        <PermPart page="treasury" part="pending_incoming"><div className="card-elevated p-4 mb-6 border border-warning/40 bg-warning/5">
          <div className="flex items-center gap-2 text-warning font-bold mb-1">
            <AlertTriangle className="w-5 h-5" />
            فيه {pendingIncoming.length} تحويل وارد لا يزال محتاج تأكيد استلام
          </div>
          <div className="text-sm text-muted-foreground">
            إجمالي <span className="font-bold text-foreground">{formatEGP(pendingIncomingTotal)}</span> —
            هذه الأموال <span className="font-bold">لم تُضف إلى رصيد الخزينة بعد</span>، سيتم إضافة بمجرد أن تأكد الاستلام من تبويب «تحويلات بين الفروع».
          </div>
        </div></PermPart>
      )}


      {canSeeCancelled && (
        <PermPart page="treasury" part="tab_reversals"><div className="flex flex-wrap items-center gap-2 mb-3" role="tablist" aria-label="عرض الحركات" data-testid="treasury-view">
          {(["active", "cancelled"] as const).map((v) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} data-testid={`treasury-view-${v}`} onClick={() => setView(v)}
              className={`px-4 py-1.5 rounded-full text-sm font-bold border transition-colors ${view === v
                ? (v === "cancelled" ? "bg-destructive text-destructive-foreground border-destructive" : "bg-primary text-primary-foreground border-primary")
                : "bg-background border-border text-muted-foreground hover:border-primary/50"}`}>
              {v === "active" ? "الحركات النشطة" : "الحركات الملغاة"}
            </button>
          ))}
          {view === "cancelled" && <span className="text-xs text-muted-foreground">حركات أُلغيت وحركات الإلغاء التي عكستها، مع السبب — للمراجعة فقط. أرصدة الخزينة والبطاقات أعلاه محسوبة على كل الحركات كالمعتاد.</span>}
        </div></PermPart>
      )}

      <Tabs value={initialTab} onValueChange={(v) => setSearchParams((p) => { p.set("tab", v); return p; }, { replace: true })}>
        <TabsList>
          <TabsTrigger value="movements">حركات الخزينة</TabsTrigger>
          <TabsTrigger value="receipts">سندات القبض</TabsTrigger>
          <TabsTrigger value="payments">سندات الصرف</TabsTrigger>
          <TabsTrigger value="hawalas" data-testid="tab-hawalas">حوالات بين الحسابات</TabsTrigger>
          <TabsTrigger value="transfers">تحويلات بين الفروع ({transfers.length})</TabsTrigger>
          <TabsTrigger value="vessel_transfers">تحويلات بين الأوعية</TabsTrigger>
          <TabsTrigger value="vessel_counts">تسويات الأوعية{vesselBoard?.counts.some((c) => c.status === "pending") ? ` (${vesselBoard.counts.filter((c) => c.status === "pending").length} بانتظار القرار)` : ""}</TabsTrigger>
        </TabsList>

        <TabsContent value="receipts" className="mt-4">
          <VouchersTable branchId={branchId} type="receipt" newInHeader view={view} filterSlot={filterSlot} shared={barValue} onShared={applyShared} />
        </TabsContent>

        <TabsContent value="payments" className="mt-4">
          <VouchersTable branchId={branchId} type="payment" newInHeader view={view} filterSlot={filterSlot} shared={barValue} onShared={applyShared} />
        </TabsContent>



        <TabsContent value="movements" className="mt-4">
          <div id="treasury-movements" className="scroll-mt-20" />
          {detailLabel && !reversalView && (
            <div data-testid="treasury-detail-banner" className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
              <span>تعرض: <b>{detailLabel}</b></span>
              <span className="text-xs text-muted-foreground">— يمكنك أن تدوّر جوّاها من البحث تحت</span>
              <Button size="sm" variant="outline" className="ms-auto" onClick={resetFilters}>اعرض الكل</Button>
            </div>
          )}


          <TooltipProvider delayDuration={200}>
          <PermPart page="treasury" part="selection_bar"><TreasurySelectionBar rows={Array.from(selected.values())} branchId={branchId!} onSelectPage={() => setSelected(new Map(filtered.map((r: any) => [r.id, r])))}
                                onClear={() => setSelected(new Map())} /></PermPart>
          {/* owner 2026-11-29: above the table, plainly — «داخل / خارج» are the sums of THIS page's movements, + the net */}
          {filtered.length > 0 && <PageSums rows={footerRows} wholeMode={wholeMode} testId="treasury-page-sums" top />}
          <DataTable mobileCards permPage="treasury" permTable="moves" loading={wholeMode ? !listRes : loading} rows={filtered} indexColumn={{ offset: (page - 1) * PAGE_SIZE }} minTableWidth="1500px"
            excel={{ id: reversalView ? "reversals" : "movements", server: tableAdapter }}
            getRowKey={(r: any) => r.id}
            isRowExpanded={(r: any) => expandedId === r.id}
            renderExpandedRow={(r: any) => <MovementDetailsRow r={r} branchId={branchId!} />}
            footer={filtered.length ? (
              <tr><td colSpan={99} className="p-0"><PageSums rows={footerRows} wholeMode={wholeMode} testId="treasury-page-sums-bottom" /></td></tr>
            ) : undefined}
            columns={[
              // owner order 2026-10-16: ✓ · رقم السند · اسم الحساب · المبلغ · التصنيف · طريقة الدفع · التاريخ · الحالة · المصدر · … · إجراءات
              { key: "__sel", header: "✓", align: "center", className: "w-[40px]", render: (r: any) => (
                <input type="checkbox" className="h-4 w-4 accent-primary cursor-pointer" checked={selected.has(r.id)}
                       onClick={(e) => e.stopPropagation()} onChange={() => toggleSel(r)} aria-label="تحديد الحركة" />
              ) },
              { key: "reference_number", header: "رقم السند", align: "center", width: "10rem", render: (r: any) => (
                <span className="inline-flex items-center gap-1">
                  <button type="button" aria-label={expandedId === r.id ? "إخفاء تفاصيل الحركة" : "عرض تفاصيل الحركة"} aria-expanded={expandedId === r.id}
                          className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
                          onClick={(e) => { e.stopPropagation(); setExpandedId((c) => c === r.id ? null : r.id); }}>
                    <ChevronDown className={`h-4 w-4 transition-transform ${expandedId === r.id ? "rotate-180" : ""}`} />
                  </button>
                  <Badge variant="secondary" dir="ltr" className="unicode-isolate rounded-md font-mono text-xs font-bold">
                    {resolveTreasuryOperationNumber(r.voucher_number, r.invoice_number, r.reference_number)}
                  </Badge>
                </span>
              )},
              { key: "account", header: "اسم الحساب", align: "right", className: "min-w-[170px] text-right", render: (r: any) => <AccountCell name={r.__account} /> },
              { key: "amount", header: "المبلغ", align: "center", width: "9rem", numeric: true, render: (r: any) => (
                <span dir="ltr" className={`unicode-isolate inline-block font-bold ${r.type === "income" ? "text-success" : "text-destructive"}`}>
                  {r.type === "income" ? "+" : "−"} {formatEGP(r.amount)}
                </span>
              )},
              { key: "category", header: "التصنيف", align: "center", width: "10rem", render: (r: any) => (
                <span>{treasuryCategoryLabel(r.category, r.type)}{r.is_fee ? <span className="ml-1 text-warning text-xs">(عمولة)</span> : null}</span>
              )},
              { key: "payment_method", header: "طريقة الدفع", align: "center", width: "7rem", render: (r: any) => vesselWordOf(r.payment_method) },
              { key: "transaction_date", header: "التاريخ", align: "center", width: "8rem", render: (r: any) => (
                <div className="leading-tight whitespace-nowrap">
                  <div>{formatDate(r.transaction_date)}</div>
                  {r.moved_at && <div className="text-[11px] text-muted-foreground" data-testid="till-time">{moveTimeText(r.moved_at)}</div>}
                  <LateEntryTag day={r.transaction_date} writtenAt={r.voucher_created_at} row={r} />
                </div>
              )},
              { key: "status", header: "الحالة", align: "center", width: "6rem", render: (r: any) => REVERSAL_CATEGORIES.includes(r.category)
                ? <span className="font-semibold text-warning">حركة إلغاء</span>
                : r.voucher_status === "cancelled" || cancelledSet.has(r.id)
                ? <span className="font-semibold text-destructive">{r.voucher_status === "cancelled" ? "سند ملغي" : "ملغاة"}</span> : <span>نشط</span> },
              ...(reversalView ? [{ key: "cancel_reason", header: "سبب الإلغاء", align: "right" as const, className: "min-w-[160px] text-right", render: (r: any) => {
                const why = cancelled?.reasons[r.id] ?? (r.reference_id ? cancelled?.reasons[r.reference_id] : undefined);
                return why ? <span className="text-sm" data-testid="cancel-reason">{why}</span> : <span className="text-muted-foreground">—</span>;
              } }] : []),
              { key: "source", header: "المصدر", align: "center", width: "10rem", render: (r: any) => (
                <SourceCell link={r.__link} branchId={branchId!} source={r.voucher_source}
                            fallback={!r.voucher_id && !r.__link?.src_type ? treasuryCategoryLabel(r.category, r.type) : null} />
              )},
              { key: "balance_after", header: "رصيد الوعاء بعد الحركة", align: "center", width: "12rem", numeric: true, render: (r: any) => r.balance_after == null ? "—" : (
                <span data-testid="balance-after"><span className="text-muted-foreground font-normal">{vesselWordOf(r.payment_method)}: </span>
                  <span dir="ltr" className={`unicode-isolate tabular-nums font-semibold ${r.balance_after < 0 ? "text-destructive" : ""}`}>{formatEGP(r.balance_after)}</span></span>
              )},
              { key: "recipient", header: "المستلم", align: "center", width: "8rem", render: (r: any) => r.recipient_name
                ? <span className="block truncate max-w-[9rem] mx-auto" title={r.recipient_name}>{r.recipient_name}</span> : <span className="text-muted-foreground">—</span> },
              { key: "description", header: "البيان", align: "right", width: "16rem", className: "whitespace-normal break-words leading-6", render: (r: any) => {
                const text = sanitizeOperationalDescription(r.description);
                return text ? <span dir="rtl" className="unicode-isolate block w-full whitespace-normal break-words text-right line-clamp-2" title={text}>{text}</span> : "—";
              }},
              { key: "actions", header: "إجراءات", align: "center", width: "12rem", render: (r: any) => (
                <div className="flex items-center justify-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                  <Button variant="ghost" size="icon" className="h-8 w-8" title="عرض الحركة" onClick={() => setViewMovement(r as TreasuryMovement)}>
                    <Eye className="w-4 h-4" />
                  </Button>
                  {r.voucher_id && <PrintDocButton kind={r.type === "income" ? "income" : "expense"} id={r.voucher_id} title="طباعة السند" />}
                  {r.voucher_id && r.voucher_status === "active" && (
                    <DocAnnotationsButton kind="voucher" id={r.voucher_id} recipient={r.recipient_name} notes={r.voucher_description ?? r.description} onSaved={() => load()} />
                  )}
                  {r.voucher_id ? (
                    <AttachmentsDialogButton recordType="voucher" recordId={r.voucher_id} count={movementAttCounts[r.voucher_id] ?? 0}
                                             canEdit={r.voucher_status === "active"} label={`مرفقات السند ${r.voucher_number ?? ""}`} />
                  ) : null}
                  {/* the voucher tabs' own actions, same rules (owner 2026-11-28); a row with no voucher is changed from its page */}
                  {!reversalView && r.__voucher && va.canEdit(r.__voucher) && (
                    <Button variant="ghost" size="icon" className="h-8 w-8" title="تعديل السند"
                      onClick={async () => { const v = await fetchVoucher(r.__voucher.id); if (v) va.openEdit(v); }}><Pencil className="w-4 h-4" /></Button>
                  )}
                  {/* 0328: the owner moves the row to another hour of its own day */}
                  {!reversalView && canMoveTime && r.category !== "إلغاء سند" && (
                    <MovementTimeButton row={{ id: r.id, transaction_date: r.transaction_date, moved_at: r.moved_at, number: r.voucher_number ?? r.reference_number }} onDone={() => load()} />
                  )}
                  {!reversalView && r.__voucher && va.canCategory(r.__voucher) && (
                    <Button variant="ghost" size="icon" className="h-8 w-8" title="تغيير التصنيف" onClick={() => va.openCategory(r.__voucher)}><Tags className="w-4 h-4" /></Button>
                  )}
                  {/* a reversal row («إلغاء سند …») opens the voucher it cancelled */}
                  {r.__link?.cancelled_voucher_id && (
                    <Button variant="ghost" size="icon" className="h-8 w-8" title={`فتح السند الأصلي ${r.__link.cancelled_voucher_number ?? ""}`}
                      onClick={() => navTo(`/branch/${branchId}/vouchers/${r.__link.cancelled_voucher_id}`)}><ExternalLink className="w-4 h-4" /></Button>
                  )}
                  {!reversalView && r.__voucher && va.canCancel(r.__voucher) && (
                    <Button variant="ghost" size="icon" className="h-8 w-8 text-warning" title="إلغاء السند" data-own-confirm=""
                      onClick={() => va.openCancel(r.__voucher)}><XCircle className="w-4 h-4" /></Button>
                  )}
                </div>
              )},
            ]} />
          </TooltipProvider>
          {pageCount > 1 && (
            <div className="mt-4 flex justify-center">
              <NumberedPagination page={page} pageCount={pageCount} onChange={setPage} disabled={loading} />
            </div>
          )}


        </TabsContent>

        <TabsContent value="transfers" className="mt-4">
          <FilterPortal slot={filterSlot}><UnifiedDocumentFilters
            title="التحويلات بين الفروع" noun="تحويل" shown={{ from: transfersShown.length ? 1 : 0, to: transfersShown.length, total: transfersShown.length }}
            value={tf} onChange={setTfAll} onReset={() => { setTf(EMPTY_DOCUMENT_FILTERS); applyShared(EMPTY_DOCUMENT_FILTERS); }} hasAnyFilter={hasAny(tf)}
            searchLabel="بحث (رقم العملية، السبب، الفرع)" searchPlaceholder="رقم العملية أو السبب..."
            showAmount paymentOptions={MOVEMENT_PAYMENT_OPTIONS.filter((o) => o.value !== "credit")}
            statusOptions={(["pending", "waiting", "confirmed", "rejected", "refused", "cancelled"] as const).map((v) => ({ value: v, label: MONEY_TRANSFER_STATE_LABEL[v] }))}
            recipientOptions={transferUsers} recipientLabel="من سجّل التحويل"
            extraFields={(d, set) => (<>
              <UnifiedDocumentFilters.Field label="الفرع الآخر">
                <UnifiedDocumentFilters.Select value={d.toBranch} options={otherBranches.map((b) => ({ value: b.id, label: b.name }))} onChange={(v) => set({ toBranch: v })} ariaLabel="الفرع الآخر" />
              </UnifiedDocumentFilters.Field>
              <UnifiedDocumentFilters.Field label="العمولة">
                <UnifiedDocumentFilters.Select value={d.settleClass} options={[{ value: "fee", label: "بعمولة" }, { value: "nofee", label: "بدون عمولة" }]} onChange={(v) => set({ settleClass: v })} ariaLabel="العمولة" />
              </UnifiedDocumentFilters.Field>
            </>)}
            customField={(d, set) => (
              <UnifiedDocumentFilters.Field label="الاتجاه">
                <UnifiedDocumentFilters.Select value={d.fromBranch} options={[{ value: "out", label: "↗ صادر" }, { value: "in", label: "↘ وارد" }]} onChange={(v) => set({ fromBranch: v })} ariaLabel="الاتجاه" />
              </UnifiedDocumentFilters.Field>
            )} /></FilterPortal>
          <DataTable permPage="treasury" permTable="transfers" loading={loading} rows={transfersShown} indexColumn
            onRowClick={(r: any) => setViewTransfer(r)}
            columns={[
              { key: "details", header: "تفاصيل", align: "center", width: "5rem", render: (r: any) => (
                <DetailsChevron label="عرض تفاصيل التحويل" onClick={() => setViewTransfer(r)} />
              )},
              { key: "created_at", header: "التاريخ", render: (r: any) => formatDateTime(r.created_at) },
              { key: "direction", header: "الاتجاه", render: (r: any) => (
                r.from_branch_id === branchId
                  ? <span className="text-destructive font-bold">↗ صادر</span>
                  : <span className="text-success font-bold">↘ وارد</span>
              )},
              { key: "from", header: "من", render: (r: any) => r.from_branch?.name ?? "—" },
              { key: "to", header: "إلى", render: (r: any) => r.to_branch?.name ?? "—" },
              { key: "amount", header: "المبلغ", render: (r: any) => <span className="font-bold">{formatEGP(r.amount)}</span> },
              { key: "method", header: "طريقة الدفع", render: (r: any) => (
                <span className="text-xs">{vesselWordOf(r.payment_method)}</span>
              )},
              { key: "fee", header: "عمولة", render: (r: any) => Number(r.fee_amount) > 0 ? <span className="text-warning text-xs">{formatEGP(r.fee_amount)}</span> : "—" },
              { key: "ref", header: "رقم العملية", render: (r: any) => r.reference_number ?? "—" },
              { key: "reason", header: "السبب", render: (r: any) => r.reason ?? "—" },
              { key: "ack", header: "الحالة", render: (r: any) => {
                const st = moneyTransferState(r);
                const er = editReqs[r.id];
                if (st === "confirmed" && er) return (
                  <div className="flex flex-wrap items-center gap-1" onClick={(e) => e.stopPropagation()}>
                    <span className="text-xs px-2 py-1 rounded bg-warning/15 text-warning font-bold" data-testid={`transfer-edit-pending-${r.id}`}>✏️ طلب تعديل ينتظر الرد</span>
                    {((r.to_branch_id === branchId && canAck) || isOwnerUser) && (
                      <Button size="sm" variant="outline" onClick={() => setDecideReq(er)} data-testid={`transfer-edit-decide-${r.id}`}>رد على الطلب</Button>
                    )}
                  </div>);
                if (st === "confirmed") return (
                  <span className="text-xs px-2 py-1 rounded bg-success/15 text-success font-bold">
                    ✓ {Number(r.returned_amount) > 0 ? `تم استلام ${formatEGP(r.received_amount)} ورجع ${formatEGP(r.returned_amount)}` : "مؤكد"}
                    {r.received_method && r.received_method !== r.payment_method ? ` على ${vesselName(r.received_method)}` : ""} {formatDateTime(r.acknowledged_at)}
                  </span>);
                if (st === "rejected") return <span className="text-xs px-2 py-1 rounded bg-destructive/15 text-destructive font-bold">✗ مرفوض</span>;
                if (st === "cancelled") return <span className="text-xs px-2 py-1 rounded bg-muted text-muted-foreground font-bold" title={r.cancel_reason ?? ""}>🚫 تم إلغاؤه{r.cancel_reason ? ` — ${r.cancel_reason}` : ""}</span>;
                if (st === "refused") return <span className="text-xs px-2 py-1 rounded bg-destructive/15 text-destructive font-bold">✗ المالك رفضه</span>;
                if (st === "waiting") return <span className="text-xs px-2 py-1 rounded bg-warning/15 text-warning font-bold">⏳ بانتظار موافقة المالك</span>;
                return r.to_branch_id === branchId && canAck ? (
                  <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                    <Button size="sm" variant="outline" onClick={() => acknowledge(r)}><CheckCircle2 className="w-3.5 h-3.5 ml-1" /> تأكيد</Button>
                    <Button size="sm" variant="outline" className="text-destructive" onClick={() => acknowledge(r, "reject")}><XCircle className="w-3.5 h-3.5 ml-1" /> رفض</Button>
                  </div>
                ) : <span className="text-xs px-2 py-1 rounded bg-warning/15 text-warning">بانتظار الاستلام</span>;
              }},
              { key: "actions", header: "الإجراءات", render: (r: any) => (
                <div className="flex flex-wrap justify-center gap-1" onClick={(e) => e.stopPropagation()}>
                  {/* عرض + «إذن تحويل» A4 / 80مم (owner 2026-11-28) */}
                  <SlipActions title={`إذن تحويل بين الفروع ${r.reference_number ?? ""}`.trim()} onView={() => setViewTransfer(r)} testId="branch-transfer"
                    lines={[
                      ["التاريخ", formatDateTime(r.created_at)], ["من", r.from_branch?.name ?? "—"], ["إلى", r.to_branch?.name ?? "—"],
                      ["المبلغ", formatEGP(r.amount)], ["الوعاء", vesselName(r.payment_method ?? "cash")],
                      ["العمولة", Number(r.fee_amount) > 0 ? formatEGP(r.fee_amount) : "—"],
                      ["تم استلام", r.received_amount != null ? formatEGP(r.received_amount) : "—"], ["عاد للمرسل", Number(r.returned_amount) > 0 ? formatEGP(r.returned_amount) : "—"],
                      ["الحالة", MONEY_TRANSFER_STATE_LABEL[moneyTransferState(r)] ?? "—"], ["رقم العملية", r.reference_number ?? "—"], ["السبب", r.reason ?? "—"],
                    ]} />
                  {(() => {
                    // 0359: before receipt the sender; after it a request within the grace, the owner always
                    const sender = r.from_branch_id === branchId && canTransfer;
                    const mode = transferEditMode(r, { isOwner: isOwnerUser, graceHours });
                    const canEdit = (sender || isOwnerUser) && (mode === "direct" || mode === "request") && !editReqs[r.id];
                    const canCancel = (sender || isOwnerUser) && canCancelTransfer(r, isOwnerUser);
                    return (
                      <>
                        {canEdit && <Button size="sm" variant="outline" onClick={() => setEditTransfer(r)} data-testid={`transfer-edit-${r.id}`}>{mode === "request" ? "طلب تعديل" : "تعديل"}</Button>}
                        {canCancel && <Button size="sm" variant="outline" className="text-destructive" data-own-confirm="" onClick={() => setCancelTransfer(r)} data-testid={`transfer-cancel-${r.id}`}>إلغاء</Button>}
                      </>
                    );
                  })()}
                  <AttachmentsDialogButton recordType="treasury_transfer" recordId={r.id} count={transferAttCounts[r.id] ?? 0} />
                </div>
              )},
            ]} />
        </TabsContent>
        <TabsContent value="hawalas" className="mt-4">
          {branchId && <HawalasTable branchId={branchId} view={view} vesselName={vesselName} />}
        </TabsContent>

        <TabsContent value="vessel_transfers" className="mt-4">
          {branchId && <VesselTransfersTable filterSlot={filterSlot} branchId={branchId} view={view} canCancel={canInBranch("vessel_transfers.create", branchId)} shared={barValue} onShared={applyShared} />}
        </TabsContent>

        <TabsContent value="vessel_counts" className="mt-4">
          {branchId && <VesselCountsTable branchId={branchId} view={view} shared={barValue} onShared={applyShared} filterSlot={filterSlot} board={vesselBoard} onDone={() => { reloadVesselBoard(); window.dispatchEvent(new Event("treasury:refresh")); }} />}
        </TabsContent>
      </Tabs>

      {(() => {
        const branchAvail = canSeeBalances ? (spendableOf(spendMap, tPayment.method) ?? Number(walletBalances[`${tPayment.method}_balance` as keyof WalletBalances] ?? 0)) : null;
        const fromDrawer = tPayment.method === "cash" && myDrawer !== null;
        const avail = fromDrawer ? (branchAvail === null ? myDrawer : Math.min(branchAvail, myDrawer)) : branchAvail;
        const amt = Number(tForm.amount) || 0;
        const toName = branches.find((b) => b.id === tForm.to)?.name;
        const ed = editTransfer ? moneyTransferEditParts(editTransfer, tForm, tPayment, { isOwner: isOwnerUser, graceHours,
          branchName: (id) => branches.find((b) => b.id === id)?.name ?? (id === editTransfer.to_branch_id ? editTransfer.to_branch?.name : "") ?? "—", vesselName }) : null;
        const tProblem = !tForm.to ? "اختر الفرع المستهدف" : !(amt > 0) ? "اكتب المبلغ" : ed && !ed.diff.length ? "لم يتغير شيء" : ed && !editReason.trim() ? "اكتب سبب التعديل" : null;
        const saveEdit = async () => {
          if (!ed) return;
          if (tProblem) return toast.error(tProblem);
          if (await saveMoneyTransferEdit(ed.args, editReason)) { setEditTransfer(null); load(); }
        };
        const fromId = editTransfer?.from_branch_id ?? branchId;
        return (
          <FormShell open={openTransfer || !!editTransfer} onOpenChange={(v) => { if (!v && editTransfer) { setEditTransfer(null); return; } setOpenTransfer(v); if (!v) setFulfillReq(null); }} testId={ed ? "edit-transfer-dialog" : "branch-transfer-dialog"}
            icon={ed ? <Pencil className="h-5 w-5" /> : <ArrowLeftRight className="h-5 w-5" />} tone={ed?.mode === "request" ? "warning" : "primary"}
            title={ed ? `تعديل تحويل ${formatEGP(Number(editTransfer.amount))}${editTransfer.reference_number ? ` — ${editTransfer.reference_number}` : ""}` : "تحويل لفرع آخر"}
            subtitle={`من ${branches.find((b) => b.id === fromId)?.name ?? "الفرع الحالي"}`}
            description={ed ? ed.description : "تُخصم الأموال من خزينتك مباشرة، ولا تدخل خزينة الفرع الآخر إلا عندما يؤكد الاستلام. وما دام لم يُستلم يمكنك تعديله أو إلغاؤه."}
            chips={ed ? [{ label: "الحالة", value: ed.stateLabel }, { label: "التاريخ", value: editTransfer.transfer_date ?? "—" }] : [
              { label: "الوعاء", value: vesselWordOf(tPayment.method) },
              ...(avail !== null ? [{ label: fromDrawer ? "في درج ورديتك" : spendMap?.[tPayment.method]?.shared ? "المتاح في المحفظة المشتركة" : "المتاح فيه", value: formatEGP(avail) }, { label: "الإجمالي في خزنتك", value: formatEGP(walletBalances.total_balance) }] : []),
              ...(toName ? [{ label: "إلى", value: toName }] : []),
            ]}
            top={fulfillReq ? (
              <div className="mt-3 rounded-lg border border-primary/30 bg-background p-3 text-sm" data-testid="fulfill-banner">
                <div className="font-semibold">تنفيذ الطلب {fulfillReq.request_number} — المطلوب {formatEGP(Number(fulfillReq.amount))}</div>
                <div className="text-xs text-muted-foreground">يمكنك تحويل المبلغ كله أو جزء منه.</div>
              </div>
            ) : undefined}
            primaryLabel={ed ? (ed.mode === "request" ? "إرسال طلب التعديل" : "حفظ التعديلات") : "تحويل"} onPrimary={ed ? saveEdit : transfer}
            primaryTestId={ed ? "edit-transfer-save" : "branch-transfer-save"} backLabel="إلغاء"
            problem={ed ? tProblem : tProblem ?? (fromDrawer && avail !== null && amt > avail + 0.009 ? `الدرج فيه ${formatEGP(avail)} فقط — اكتب مبلغًا أقل أو اختر وعاءً آخر` : null)}
            showProblem={ed ? ed.diff.length > 0 || editReason !== "" : tForm.amount !== "" || !!tForm.to}
            reviewBranchId={branchId} review={ed ? { rows: [{ label: "سبب التعديل", value: editReason.trim() }], effects: ed.diff.map((d) => ({ label: d.label, before: d.before, after: d.after })) } : () => ({
              title: `تحويل لفرع ${toName ?? ""}`.trim(),
              rows: [...reviewBase(tForm.date, canTransferTime ? tForm.time : ""),
                { label: "إلى فرع", value: toName ?? "" },
                { label: "طريقة التنفيذ", value: `${vesselWordOf(tPayment.method)}${tPayment.transfer_from_account ? ` — من ${tPayment.transfer_from_account}` : ""}${tPayment.transfer_to_account ? ` — إلى ${tPayment.transfer_to_account}` : ""}${tPayment.reference_number ? ` — رقم العملية ${tPayment.reference_number}` : ""}` },
                Number(tPayment.fee_amount) > 0 && { label: "العمولة", value: formatEGP(Number(tPayment.fee_amount)) },
                fulfillReq && { label: "تنفيذ طلب", value: `${fulfillReq.request_number} (المطلوب ${formatEGP(Number(fulfillReq.amount))})` },
                { label: "السبب", value: tForm.reason.trim() },
                (tPayment.proof_files?.length ?? 0) > 0 && { label: "المرفقات", value: (tPayment.proof_files ?? []).map((f: File) => f.name).join("، ") }],
              amount: amt, day: tForm.date,
              effects: [
                avail !== null && { label: vesselWordOf(tPayment.method), before: avail, after: avail - amt - (Number(tPayment.fee_amount) || 0), warn: avail - amt < 0 },
                { label: toName ?? "الفرع الآخر", after: `يصله ${formatEGP(amt)} بعد تأكيد الاستلام` },
              ].filter(Boolean) as any,
              note: needsOwnerApproval(amt, limits.money, isOwnerUser) ? "المبلغ فوق الحد — يذهب لصاحب الشركة يوافق عليه أولاً." : undefined,
            })}>
            <ShellField label="الفرع المستهدف" htmlFor="tf-to" required
              hint={ed && tForm.to !== editTransfer.to_branch_id ? "فرع جديد — يستلمه من جديد ويخرج من الفرع القديم" : "الفرع الذي سيستلم الأموال ويؤكد الاستلام"}>
              <select id="tf-to" className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm" value={tForm.to} disabled={!!fulfillReq && !ed} onChange={(e) => setTForm({ ...tForm, to: e.target.value })} data-testid="edit-transfer-to">
                <option value="">— اختر —</option>
                {(ed ? branches.filter((b) => b.id !== fromId) : otherBranches).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </ShellField>
            <AmountField id="tf-amount" required value={tForm.amount} onChange={(v) => setTForm({ ...tForm, amount: v })} testId={ed ? "edit-transfer-amount" : "transfer-amount"} hint="يخرج من الوعاء المختار تحت" />
            <PaymentMethodPicker amountIsParty amount={amt} value={tPayment} onChange={setTPayment} label="طريقة التنفيذ" direction="both" />
            {tPayment.method !== "cash" && sameAccountTransfer(tPayment.transfer_from_account, tPayment.transfer_to_account) && (
              <div className="rounded-lg border border-success/40 bg-success/10 p-3 text-sm" data-testid="same-account">
                نفس الحساب على الجانبين — المبلغ ينتقل للفرع الآخر <b>بدون عمولة</b> ولا يُحسب على حد الحساب اليومي أو الشهري. الفرع الآخر يؤكد الاستلام كالعادة.
              </div>
            )}
            {(canTransferDate || canTransferTime) && (
              <section className="grid gap-4 sm:grid-cols-2">
                <div>
                  <DateTimeBoxes dateLabel="تاريخ التحويل" note="اليوم والساعة التي خرجت فيها الأموال فعلاً" date={tForm.date} onDate={(d) => setTForm((x: any) => ({ ...x, date: d }))} time={tForm.time} onTime={(t) => setTForm((x: any) => ({ ...x, time: t }))}
                    dateDisabled={!canTransferDate} timeDisabled={!canTransferTime || !!ed} testId="transfer-moment" />
                </div>
              </section>
            )}
            <ShellField label="السبب" hint="يظهر للفرع الآخر مع التحويل"><Textarea value={tForm.reason} onChange={(e) => setTForm({ ...tForm, reason: e.target.value })} rows={2} data-testid="edit-transfer-note" /></ShellField>
            {ed && (<>
              <EffectBox testId="edit-transfer-diff" note={ed.mode === "request" ? "لا يتغير شيء الآن — ينتظر موافقة الفرع المستلم أو المالك." : undefined}>
                {ed.diff.length ? ed.diff.map((d) => <EffectLine key={d.label} label={d.label} before={d.before} after={d.after} />)
                  : <div className="text-muted-foreground">غيّر أي خانة وستظهر هنا «قبل ← بعد».</div>}
              </EffectBox>
              <EditReasonField value={editReason} onChange={setEditReason} />
            </>)}
            {!ed && needsOwnerApproval(amt, limits.money, isOwnerUser) && (
              <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm" data-testid="needs-approval">
                المبلغ فوق {formatEGP(limits.money)} — التحويل سيذهب لصاحب الشركة يوافق عليه أولاً، ولا توجد أموال سيتم تحريكه حتى يوافق.
              </div>
            )}
            {!ed && amt > 0 && toName && (
              <EffectBox testId="branch-transfer-effect" note="تدخل خزينة الفرع الآخر عندما يؤكد الاستلام؛ لو استلم أقل يعود الفرق لك في يوم التحويل.">
                {avail !== null && <EffectLine label={fromDrawer ? "درج ورديتك (نقدي)" : vesselWordOf(tPayment.method)} before={formatEGP(avail)} after={formatEGP(avail - amt)} warn={avail - amt < 0} />}
                <EffectLine label={toName} before={<>يصله {formatEGP(amt)} بعد تأكيد الاستلام</>} />
              </EffectBox>
            )}
          </FormShell>
        );
      })()}


      {receiveRow && (() => {
        const r = receiveRow; const total = Number(r.amount);
        const got = Number(receiveAmount) || 0; const back = Math.max(0, total - got);
        const sender = r.from_branch?.name ?? branches.find((b) => b.id === r.from_branch_id)?.name ?? "الفرع المرسل";
        const rejecting = receiveMode === "reject";
        const problem = rejecting ? (!rejectReason.trim() ? "اكتب سبب الرفض" : null)
          : got < 0 || got > total ? "المبلغ بين صفر والمبلغ المرسل"
          : got > 0 && receiveHasAcc && !receiveAccount ? "اختر الرقم أو الحساب الذي وصلت عليه"
          : back > 0 && !receiveNote.trim() ? "اكتب سبب الفرق" : null;
        return (
          <FormShell open onOpenChange={(v) => !v && setReceiveRow(null)} testId="receive-transfer-dialog"
            icon={rejecting ? <XCircle className="w-5 h-5" /> : <ArrowDownLeft className="w-5 h-5" />} tone={rejecting ? "warning" : "success"}
            title={<span className="flex items-center gap-1">{rejecting ? "رفض تحويل" : "استلام تحويل"} {formatEGP(total)} <OptionHint {...HINTS.receiveTransfer} testId="hint-receive-transfer" /></span>}
            subtitle={`من ${sender}`}
            description={rejecting ? "المبلغ كله يعود لخزينة الفرع المرسل في نفس يوم التحويل. العمولة إن وُجدت لا تُسترد." : "اكتب ما وصلك فعلاً. لو أقل، الفرق يعود لخزينة الفرع المرسل في نفس يوم التحويل."}
            chips={[
              { label: "أُرسل من", value: `${vesselName(r.payment_method ?? "cash")}${r.transfer_from_account ? ` — ${r.transfer_from_account}` : ""}` },
              ...(r.transfer_to_account ? [{ label: "إلى", value: r.transfer_to_account }] : []),
              ...(Number(r.fee_amount) > 0 ? [{ label: "العمولة", value: formatEGP(Number(r.fee_amount)) }] : []),
              ...(r.reference_number ? [{ label: "رقم العملية", value: r.reference_number }] : []),
            ]}
            primaryLabel={rejecting ? "تأكيد الرفض" : "تأكيد الاستلام"} primaryTestId={rejecting ? "receive-reject-confirm" : "receive-confirm"}
            onPrimary={() => (problem ? toast.error(problem) : rejecting ? reject() : confirmReceive())} problem={problem}
            reviewBranchId={branchId} review={() => ({
              title: rejecting ? `رفض تحويل ${formatEGP(total)} من ${sender}` : `استلام تحويل من ${sender}`,
              rows: [...reviewBase(),
                { label: "من", value: sender },
                { label: "أُرسل", value: `${formatEGP(total)} — ${vesselName(r.payment_method ?? "cash")}${r.transfer_from_account ? ` من ${r.transfer_from_account}` : ""}` },
                !rejecting && got > 0 && { label: "وصل على", value: `${vesselName(receiveMethod)}${receiveAccount ? ` — ${receiveAccount}` : ""}` },
                rejecting && { label: "سبب الرفض", value: rejectReason.trim() },
                !rejecting && back > 0 && { label: "سبب الفرق", value: receiveNote.trim() }],
              amount: rejecting ? total : got,
              amountLabel: rejecting ? "يعود للمرسل" : "المبلغ الذي وصل",
              effects: rejecting
                ? [{ label: "يعود لخزينة " + sender, after: formatEGP(total) }, { label: "يدخل خزينتك", after: formatEGP(0) }]
                : [{ label: `يدخل خزينتك (${vesselName(receiveMethod)})`, after: formatEGP(got) }, ...(back > 0 ? [{ label: "يعود لخزينة " + sender, after: formatEGP(back), warn: true }] : [])],
            })}
            footerExtra={rejecting
              ? <Button variant="outline" onClick={() => setReceiveMode("receive")} data-testid="receive-back">رجوع للاستلام</Button>
              : <Button variant="outline" className="text-destructive border-destructive/40" onClick={() => setReceiveMode("reject")} data-testid="receive-reject"><XCircle className="w-4 h-4 ml-1" /> رفض</Button>}>
            {rejecting ? (
              <>
                <ShellField label="سبب الرفض" required htmlFor="receive-reject-reason" hint="يصل للفرع المرسل في الإشعار.">
                  <Textarea id="receive-reject-reason" rows={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} data-testid="receive-reject-reason" />
                  <div className="mt-2"><CancelReasonChips value={rejectReason} onChange={setRejectReason} kind="reject" /></div>
                </ShellField>
                <EffectBox testId="receive-effect">
                  <EffectLine label="يعود للفرع المرسل" before={formatEGP(total)} />
                  <EffectLine label="يدخل خزينتك" before={formatEGP(0)} />
                </EffectBox>
              </>
            ) : (
              <>
                <AmountField id="receive-amount" label="المبلغ الذي وصل" value={receiveAmount} onChange={setReceiveAmount} testId="receive-amount" required />
                {got > 0 && (
                  <ShellField label="وصلت على أي وعاء؟" hint={receiveMethod !== (r.payment_method ?? "cash") ? `أُرسلت ${vesselName(r.payment_method ?? "cash")} — ستدخل خزينتك على ${vesselName(receiveMethod)}.` : undefined}>
                    <Select value={receiveMethod} onValueChange={(v) => { setReceiveMethod(v); setReceiveAccount(v === r.payment_method ? (r.transfer_to_account ?? "") : ""); }}>
                      <SelectTrigger aria-label="وصلت على أي وعاء"><SelectValue /></SelectTrigger>
                      <SelectContent>{vesselOptions.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </ShellField>
                )}
                {got > 0 && receiveHasAcc && (
                  <ShellField label="الرقم أو الحساب الذي وصلت عليه" required>
                    <VesselAccountSelect method={receiveMethod} value={receiveAccount} onChange={setReceiveAccount} />
                  </ShellField>
                )}
                {back > 0 && (
                  <ShellField label="سبب الفرق" required htmlFor="receive-note">
                    <Textarea id="receive-note" rows={2} value={receiveNote} onChange={(e) => setReceiveNote(e.target.value)} />
                    <div className="mt-2"><CancelReasonChips value={receiveNote} onChange={setReceiveNote} kind="reject" /></div>
                  </ShellField>
                )}
                <EffectBox testId="receive-effect">
                  <EffectLine label="يدخل خزينتك" before={formatEGP(got)} after={got > 0 ? vesselName(receiveMethod) : undefined} />
                  {back > 0 && <EffectLine label="يعود للفرع المرسل" before={formatEGP(back)} warn />}
                </EffectBox>
              </>
            )}
          </FormShell>
        );
      })()}

      <DecideTransferEditDialog req={decideReq} row={decideReq ? transfers.find((t) => t.id === decideReq.transfer_id) ?? null : null}
        branches={branches} vesselName={vesselName} onClose={() => setDecideReq(null)} onDone={load} />
      <CancelMoneyTransferDialog row={cancelTransfer} onClose={() => setCancelTransfer(null)} onDone={load} />

      <Dialog open={!!viewTransfer} onOpenChange={(o) => !o && setViewTransfer(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto" dir="rtl">
          <DialogHeader>
            <DialogTitle>
              تحويل خزينة — {formatEGP(Number(viewTransfer?.amount ?? 0))}
            </DialogTitle>
          </DialogHeader>
          {viewTransfer && (
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-2 bg-surface-2 rounded-lg p-3">
                <div><span className="text-muted-foreground">من:</span> <b>{viewTransfer.from_branch?.name ?? "—"}</b></div>
                <div><span className="text-muted-foreground">إلى:</span> <b>{viewTransfer.to_branch?.name ?? "—"}</b></div>
                <div><span className="text-muted-foreground">التاريخ:</span> {formatDateTime(viewTransfer.created_at)}</div>
                <div><span className="text-muted-foreground">طريقة الدفع:</span> {PAYMENT_METHOD_LABELS[(viewTransfer.payment_method ?? "cash") as PaymentMethod]}</div>
                {Number(viewTransfer.fee_amount) > 0 && (
                  <div><span className="text-muted-foreground">العمولة:</span> <span className="text-warning">{formatEGP(viewTransfer.fee_amount)}</span></div>
                )}
                {viewTransfer.reference_number && (
                  <div><span className="text-muted-foreground">رقم العملية:</span> {viewTransfer.reference_number}</div>
                )}
                {viewTransfer.reason && (
                  <div className="col-span-2"><span className="text-muted-foreground">السبب:</span> {viewTransfer.reason}</div>
                )}
                <div className="col-span-2">
                  <span className="text-muted-foreground">الحالة:</span>{" "}
                  <b>{MONEY_TRANSFER_STATE_LABEL[moneyTransferState(viewTransfer)]}</b>
                  {viewTransfer.acknowledged_at && <> — {formatDateTime(viewTransfer.acknowledged_at)}{viewTransfer.received_by ? ` (${viewTransfer.received_by})` : ""}</>}
                  {viewTransfer.cancel_reason && <> — {viewTransfer.cancel_reason}</>}
                </div>
                {viewTransfer.edit_note && <div className="col-span-2 text-xs text-muted-foreground">التعديلات: {viewTransfer.edit_note}</div>}
                <div className="hidden">
                </div>
              </div>
              <RecordAttachments recordType="treasury_transfer" recordId={viewTransfer.id} />
            </div>
          )}
        </DialogContent>
      </Dialog>
      <TreasuryMovementDialog
        movement={viewMovement}
        open={!!viewMovement}
        onOpenChange={(o) => { if (!o) setViewMovement(null); }}
        branchName={branches.find((b) => b.id === branchId)?.name}
        methodLabel={viewMovement ? vesselWordOf(viewMovement.payment_method) : undefined}
      />


      {va.dialogs}
      {branchId && newVoucher && (
        <VoucherDialog open onOpenChange={(v) => { if (!v) setNewVoucher(null); }} branchId={branchId} type={newVoucher}
          onSuccess={() => { window.dispatchEvent(new Event("vouchers:refresh")); window.dispatchEvent(new Event("treasury:refresh")); }} />
      )}
    </BranchLayout>
  );
}

/** The arrow under a till row: the voucher, the document it came from, who entered it and when, its receipt. */
function MovementDetailsRow({ r, branchId }: { r: any; branchId: string }) {
  const l: TreasuryLink | null = r.__link;
  const Item = ({ k, children }: { k: string; children: ReactNode }) => (
    <div className="flex gap-2"><span className="text-muted-foreground whitespace-nowrap">{k}:</span><span className="font-semibold">{children}</span></div>
  );
  return (
    <div className="space-y-2 bg-muted/30 p-3 text-xs" dir="rtl">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <Item k="اسم الحساب">{r.__account ?? "—"}</Item>
        <Item k="المصدر"><SourceCell link={l} branchId={branchId} source={r.voucher_source} fallback={!r.voucher_id && !l?.src_type ? treasuryCategoryLabel(r.category, r.type) : null} /></Item>
        <Item k="السند">{r.voucher_number ?? "—"}{r.voucher_status === "cancelled" ? " (ملغي)" : ""}</Item>
        <Item k="داخل / خارج">{r.type === "income" ? "داخل" : "خارج"} • {vesselWordOf(r.payment_method)}{r.reference_number ? ` • رقم العملية ${r.reference_number}` : ""}</Item>
        <Item k="تاريخ الحركة">{formatDate(r.transaction_date)}</Item>
        <Item k="تم تسجيل فعلياً">{formatDateTime(r.created_at)}</Item>
        {l?.cancelled_voucher_number && <Item k="تلغي">السند {l.cancelled_voucher_number}</Item>}
      </div>
      {r.voucher_id && <RecordAttachments recordType="voucher" recordId={r.voucher_id} />}
    </div>
  );
}

/** Selection bar of the till table: totals in / out, open the vouchers as tabs, print them, export the rows. */
function TreasurySelectionBar({ rows, branchId, onSelectPage, onClear }: { rows: any[]; branchId: string; onSelectPage: () => void; onClear: () => void }) {
  const nav = useNavigate();
  const barRef = useRef<HTMLDivElement>(null);
  useSelectionTools(barRef, { onSelectPage, selectedCount: rows.length, onClear });
  const inSum = rows.filter((r) => r.type === "income").reduce((x, r) => x + Number(r.amount || 0), 0);
  const outSum = rows.filter((r) => r.type !== "income").reduce((x, r) => x + Number(r.amount || 0), 0);
  const withVoucher = rows.filter((r) => r.voucher_id);
  const openAll = () => {
    const list = withVoucher.slice(0, OPEN_DOCS_MAX).map((r) => ({ path: `/branch/${branchId}/vouchers/${r.voucher_id}`, label: r.voucher_number ?? "سند" }));
    if (!list.length) return toast.info("الحركات المحددة ليس لها سندات تُفتح");
    openDocs(list);
    if (withVoucher.length > OPEN_DOCS_MAX) toast.info(`تم فتح أول ${OPEN_DOCS_MAX} فقط — أقصى عدد تابات`);
    nav(list[0].path);
  };
  const printAll = async (format: "a4" | "thermal") => {
    try {
      const rec = withVoucher.filter((r) => r.type === "income").map((r) => r.voucher_id);
      const pay = withVoucher.filter((r) => r.type !== "income").map((r) => r.voucher_id);
      if (!rec.length && !pay.length) return toast.info("الحركات المحددة ليس لها سندات تُطبع");
      if (rec.length) await printDocuments("income", rec, format);
      if (pay.length) await printDocuments("expense", pay, format);
    } catch (e: any) { toast.error(e?.message ?? "تعذر الطباعة"); }
  };
  const exportSel = () => exportToExcel("حركات-خزينة-محددة", [{
    name: "الحركات",
    rows: rows.map((r, i) => ({
      "#": i + 1, "رقم السند": resolveTreasuryOperationNumber(r.voucher_number, r.invoice_number, r.reference_number), "اسم الحساب": r.__account ?? "",
      "داخل": r.type === "income" ? Number(r.amount) : 0, "خارج": r.type !== "income" ? Number(r.amount) : 0, "التصنيف": treasuryCategoryLabel(r.category, r.type),
      "طريقة الدفع": vesselWordOf(r.payment_method), "التاريخ": formatDate(r.transaction_date), "الحالة": r.voucher_status === "cancelled" ? "سند ملغي" : "نشط",
      "رصيد الوعاء بعد الحركة": r.balance_after ?? "", "البيان": sanitizeOperationalDescription(r.description) ?? "",
    })),
  }]);
  return (
    <div ref={barRef} className="mb-2 flex flex-wrap items-center gap-2 text-xs">
      <Button size="sm" variant="ghost" className="h-7" onClick={onSelectPage}>تحديد كل الصفحة</Button>
      {rows.length > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-1.5 rounded-lg border bg-card px-3 py-1.5 shadow-sm">
          <span className="font-bold">محدد {rows.length} حركة</span>
          <span>داخل <b className="text-success tabular-nums">{formatEGP(inSum)}</b></span>
          <span>خارج <b className="text-destructive tabular-nums">{formatEGP(outSum)}</b></span>
          <Button size="sm" variant="outline" className="h-7 gap-1" onClick={openAll}><Layers className="h-3.5 w-3.5" />فتح السندات</Button>
          <Button size="sm" variant="outline" className="h-7 gap-1" onClick={() => printAll("a4")}><Printer className="h-3.5 w-3.5" />طباعة A4</Button>
          <Button size="sm" variant="outline" className="h-7 gap-1" onClick={() => printAll("thermal")}><Printer className="h-3.5 w-3.5" />طباعة حراري</Button>
          <Button size="sm" variant="outline" className="h-7 gap-1" onClick={exportSel}><FileSpreadsheet className="h-3.5 w-3.5" />تصدير المحدد</Button>
          <Button size="sm" variant="ghost" className="h-7" onClick={onClear}>إلغاء التحديد</Button>
        </div>
      )}
    </div>
  );
}

/** «داخل / خارج / الصافي» of the movements the table shows, with a line saying what they cover (owner 2026-11-29). */
function PageSums({ rows, wholeMode, testId, top }: { rows: any[]; wholeMode: boolean; testId: string; top?: boolean }) {
  const inn = rows.filter((r) => r.type === "income").reduce((x, r) => x + Number(r.amount || 0), 0);
  const out = rows.filter((r) => r.type !== "income").reduce((x, r) => x + Number(r.amount || 0), 0);
  return (
    <div data-testid={testId}
      className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-sm ${top ? "mb-2 rounded-lg border border-border bg-surface-2" : ""}`}>
      <span className={top ? "text-xs font-semibold text-foreground" : "text-xs text-muted-foreground"}>
        {wholeMode ? `«داخل / خارج» = مجموع كل الحركات التي بالفلتر (${rows.length} حركة)` : `«داخل / خارج» = مجموع الحركات التي في هذه الصفحة فقط (${rows.length} حركة) — غير الفترة كلها`}
      </span>
      <span className="flex flex-wrap items-center gap-4">
        <span>داخل: <b className="text-success tabular-nums">{formatEGP(inn)}</b></span>
        <span>خارج: <b className="text-destructive tabular-nums">{formatEGP(out)}</b></span>
        <span>الصافي: <b className={`tabular-nums ${inn - out < 0 ? "text-destructive" : "text-success"}`}>{formatEGP(inn - out)}</b></span>
      </span>
    </div>
  );
}
