import { FieldTitle } from "@/components/forms/Field";
import { OwnerAccountActions } from "@/components/contact/OwnerAccountActions";
import { getDisplaySettings } from "@/lib/displaySettings";
import { PermGate } from "@/components/ProtectedRoute";
import { useHiddenContactIds } from "@/components/contact/HideContactButton";
import { useInternalAccounts } from "@/components/contact/InternalBranchBadge";
import { netOf, netText, netTone, netLabel, netKind, debitOf, creditOf } from "@/lib/netBalance";
import { InternalBranchBadge } from "@/components/contact/InternalBranchBadge";
import { InternalBranchesPanel } from "@/components/internalBranches/InternalBranchesPanel";
import { useEffect, useState, useMemo, useRef } from "react";
import { useSelectionTools } from "@/components/table/selectionTools";
import { PermTable } from "@/components/PermTable";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useListFilter, useRememberedFilter } from "@/hooks/useListFilter";
import { useWholeList } from "@/hooks/useWholeList";
import { isActive, type ListColumn } from "@/lib/tableFilter";
import { PermPart, usePartVisible } from "@/contexts/PermCustomize";
import { BranchLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { DataTable } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { formatEGP } from "@/lib/format";
import { toast } from "sonner";
import { Plus, Users, UserCheck, Truck, UserPlus, TruckIcon, Pencil, Trash2, FileSpreadsheet, Printer, ArrowUpRight, ArrowDownLeft, FileText, Filter, Check, Scale, Receipt, Wallet, ChevronDown, ChevronUp, Archive } from "lucide-react";
import { ContactDetailsDrawer } from "@/components/ContactDetailsDrawer";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { useAuth } from "@/contexts/AuthContext";
import { featureInPlan } from "@/lib/planFeatures";
import { createApprovalRequest } from "@/lib/approvalRequests";
import { exportToExcel, printReport } from "@/lib/export";
import { MetricCardWithHint } from "@/components/MetricCardWithHint";
import { Clock } from "lucide-react";
import { confirmAlert } from "@/components/ConfirmDialog";
import { VoucherDialog } from "@/components/VoucherDialog";

import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { saveContact, deleteContact } from "@/lib/contactWrites";
import { OpeningBalanceFields } from "@/components/contact/OpeningBalanceFields";
import { HeaderActionsMenu } from "@/components/layout/HeaderActionsMenu";
import { CONTACT_OPENING_KEY, OpeningForm, fetchContactOpening, openingChanged, openingFormOf, openingProblem, saveContactOpening } from "@/lib/contactOpening";
import { fetchAllContactsPage, fetchContactsPage, type BalanceFilter, type ContactPageTotals } from "@/lib/ledger";
import { balanceFiltersFor, useHideZero } from "@/lib/hideZero";
import { HideZeroToggle } from "@/components/HideZeroToggle";
import { Search, Layers, Building2 } from "lucide-react";
import { openDocs, OPEN_DOCS_MAX } from "@/lib/openDocs";
import { printStatements } from "@/lib/bulkPrint";

type ContactType = "customer" | "supplier" | "both";

const TYPE_LABELS: Record<ContactType, string> = {
  customer: "عميل",
  supplier: "مورد",
  both: "عميل ومورد",
};

/** What we are owed and what we owe, from the two separate accounts (never netted against each other). */
const owes = (r: any) => {
  const c = Number(r.customer_balance ?? 0), su = Number(r.supplier_balance ?? 0);
  return {
    us: { fromCustomer: Math.max(c, 0), supplierAdvance: Math.max(-su, 0) },
    them: { toSupplier: Math.max(su, 0), customerAdvance: Math.max(-c, 0) },
  };
};
const positive = (v: number) => (v > 0.005 ? v : null);
/**
 * What each column shows, for the Excel filters on every contact (owner 2026-10-26). A side's balance is signed
 * (+ he owes us / we owe him, − an advance), so «أكبر من 0» = عليه لنا; «لينا عنده» / «علينا له» add up.
 */
const CONTACT_COLS: ListColumn<any>[] = [
  { key: "name", label: "اسم الحساب", kind: "text", get: (r) => r.name },
  { key: "type", label: "طبيعة الحساب", kind: "text", get: (r) => TYPE_LABELS[r.type as ContactType] ?? r.type },
  { key: "phone", label: "التليفون", kind: "text", get: (r) => r.phone },
  { key: "address", label: "العنوان", kind: "text", get: (r) => r.address },
  { key: "notes", label: "الملاحظات", kind: "text", get: (r) => r.notes },
  { key: "account_no", label: "رقم الحساب", kind: "number", get: (r) => r.account_no ?? null },
  // ONE balance per account: دائن + (علينا له)، مدين − (لنا عنده)
  // «الرصيد الحالى» = two columns under one title (owner 2026-12-13): مدين (لنا عنده) | دائن (علينا له); netOf: + دائن, − مدين
  { key: "__debit", label: "مدين", kind: "number", get: (r) => debitOf(r), sum: true },
  { key: "__credit", label: "دائن", kind: "number", get: (r) => creditOf(r), sum: true },
];

export default function Contacts() {
  const { id: branchId } = useParams<{ id: string }>();
  const { tenantId, user, profile, isAdmin, hasRole, canInBranch, can, planState } = useAuth();
  const ibInPlan = featureInPlan(planState, "internal_branches");
  // 0307: «الرصيد الافتتاحي» in the form — the owner, or whoever he opened it for
  const canOpening = can(CONTACT_OPENING_KEY);
  const partShown = usePartVisible("customers");
  const [opening, setOpening] = useState<OpeningForm>(openingFormOf(0));
  const [openingNow, setOpeningNow] = useState<number | null>(null);
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  // «الفروع الداخلية» (0341) is a tab of its own: the contacts list keeps «الكل» behind it
  const showInternal = sp.get("tab") === "internal";
  const filter = (showInternal ? "all" : (sp.get("tab") ?? "all")) as "all" | ContactType;

  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [deleteTarget, setDeleteTarget] = useState<any>(null);
  const [reqReason, setReqReason] = useState("");
  const [form, setForm] = useState({
    name: "",
    type: "customer" as ContactType,
    contact_person: "",
    phone: "",
    email: "",
    address: "",
    notes: "",
  });
  const [search, setSearch] = useState("");
  const [voucherCtx, setVoucherCtx] = useState<{ type: "receipt" | "payment"; contact: any } | null>(null);
  type BalanceKey = BalanceFilter;
  const [balanceFilters, setBalanceFilters] = useState<BalanceKey[]>([]);
  // «استبعاد الصفر» (owner 2026-11-15): on by default, remembered; a chip he picks himself wins
  const [hideZero, setHideZero] = useHideZero("contacts");
  const effBalance = balanceFiltersFor(balanceFilters, hideZero);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const toggleBalance = (k: BalanceKey) =>
    setBalanceFilters((prev) => prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]);
  // the account's ONE balance (owner 2026-11-12 «حساب جاري»): مدين / دائن / صفر — plus the instalments that are late
  const BALANCE_LABELS: Record<BalanceKey, string> = {
    debit: "مدين (لنا لديه)", credit: "دائن (علينا له)", zero: "رصيده صفر", overdue: "عليهم أقساط متأخرة",
    owe_us: "عملاء عليهم أموال لنا", customer_advance: "عملاء لهم مقدم لدينا", we_owe: "موردين لهم أموال علينا",
    supplier_advance: "موردين لنا لديهم مقدم", settled: "حساباتهم مسددة",
  };
  const isManager = hasRole("branch_manager");
  // 0262 (owner 2026-11-18): the buttons follow «العملاء والموردين» — يضيف / يعدل / يلغي — in this branch; the server checks
  // the same switch (save_contact / delete_contact), so whoever has it acts directly
  const canEditC = canInBranch("customers.update", branchId);
  const canArchiveC = canInBranch("customers.delete", branchId);
  // the owner's account actions on every row (merge / hide / both settlements, owner 2026-11-28): one read for the list
  const [hiddenTick, setHiddenTick] = useState(0);
  const hiddenIds = useHiddenContactIds(hiddenTick);
  const internalAccounts = useInternalAccounts();

  // rows per page: settings ← «البحث والعرض» (owner 2026-12-10)
  const PAGE_SIZE = getDisplaySettings().pageSize;
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState({ all: 0, customer: 0, supplier: 0, both: 0 });
  const [totals, setTotals] = useState<ContactPageTotals | null>(null);
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => { const t = setTimeout(() => setDebouncedSearch(search.trim()), 300); return () => clearTimeout(t); }, [search]);
  useEffect(() => { setPage(0); }, [debouncedSearch, filter, balanceFilters, hideZero, branchId]);

  // All filtering, search and paging run in the database (contacts_page RPC, unified ledger) — no 1,000-row cap.
  // Balances are this branch's documents and money; customer and supplier sides are separate (no netting).
  const fetchPage = (limit: number, offset: number) => fetchContactsPage({
    branchId: branchId!, type: filter, query: debouncedSearch || null, balance: effBalance, limit, offset,
  });
  const reqRef = useRef(0);
  const load = async () => {
    if (!branchId) return;
    const id = ++reqRef.current;
    setLoading(true);
    try {
      const res = await fetchPage(PAGE_SIZE, page * PAGE_SIZE);
      if (id !== reqRef.current) return;
      setRows(res.rows);
      setTotal(res.total);
      setCounts({ all: 0, customer: 0, supplier: 0, both: 0, ...res.counts });
      setTotals(res.totals);
    } catch (e: any) {
      if (id === reqRef.current) toast.error(e.message ?? "تعذر تحميل الجهات");
    } finally {
      if (id === reqRef.current) setLoading(false);
    }
  };
  // ===== Excel filters on every contact the bar leaves (owner 2026-10-26), remembered per tab =====
  // A column filter / sort reads the whole list (contacts_page, 1,000 at a time) and pages it here; otherwise the
  // database pages it as before. The tabs, the search and the balance chips stay the database filters; both combine.
  const { pathname } = useLocation();
  const [colState, setColState] = useRememberedFilter(`xf:v1:${pathname}:${filter}`);
  const wholeSig = `${branchId}|${filter}|${debouncedSearch}|${effBalance.join(",")}`;
  const whole = useWholeList<any>(wholeSig, async () => (await fetchAllContactsPage({
    branchId: branchId!, type: filter, query: debouncedSearch || null, balance: effBalance,
  })).rows, { auto: isActive(colState) });
  const { result: listRes, adapter: listAdapter, state: colEff, apply } = useListFilter({
    rows: whole.rows, columns: CONTACT_COLS, state: colState, onChange: setColState, ensureRows: whole.ensure,
  });
  const wholeMode = isActive(colEff);
  const colSig = JSON.stringify(colEff);
  useEffect(() => { setPage(0); }, [colSig]);
  useEffect(() => { if (!wholeMode) load(); /* eslint-disable-next-line */ }, [branchId, wholeMode ? 0 : page, debouncedSearch, filter, balanceFilters, hideZero, wholeMode]);

  // Realtime: refresh on contact changes AND on any transaction that affects balance (triggers will update contacts row)
  useRealtimeRefresh(["contacts", "invoices", "invoice_payments", "returns", "shipments", "supplier_payments", "purchase_returns", "vouchers", "payment_transactions", "customer_credit_log"], () => { whole.refresh(); if (!wholeMode) load(); });

  const filtered = wholeMode ? (listRes ? listRes.rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE) : []) : rows;
  const shownTotal = wholeMode ? (listRes ? listRes.rows.length : 0) : total;
  // the totals row under «مدين» / «دائن»: the column filters' own sums, else the server's totals of the whole list (= the cards)
  const tableAdapter = useMemo(() => ({ ...listAdapter, shown: listAdapter.shown ?? total,
    totals: listAdapter.totals ?? (totals ? { __debit: Number(totals.debit_total) || 0, __credit: Number(totals.credit_total) || 0 } : undefined) }), [listAdapter, total, totals]);

  // Selection (owner request 2026-10-16): open as tabs, print statements, export — kept across pages
  const [selected, setSelected] = useState<Map<string, any>>(new Map());
  useEffect(() => { setSelected(new Map()); }, [debouncedSearch, filter, balanceFilters, hideZero, branchId, colSig]);
  const toggleSel = (r: any) => setSelected((prev) => { const n = new Map(prev); if (n.has(r.id)) n.delete(r.id); else n.set(r.id, r); return n; });
  const selRows = Array.from(selected.values());
  const selBarRef = useRef<HTMLDivElement>(null);
  useSelectionTools(selBarRef, {
    onSelectPage: () => setSelected((prev) => { const n = new Map(prev); filtered.forEach((r: any) => n.set(r.id, r)); return n; }),
    selectedCount: selRows.length, onClear: () => setSelected(new Map()),
  });
  const exportSelected = () => exportToExcel("جهات-محددة", [{
    name: "الجهات",
    rows: selRows.map((r, i) => {
      const net = netOf(r.customer_balance, r.supplier_balance);
      return {
        "#": i + 1, "رقم الحساب": r.account_no ?? "", "اسم الحساب": r.name, "مدين": net < 0 ? -net : "", "دائن": net > 0 ? net : "",
        "طبيعة الحساب": TYPE_LABELS[r.type as ContactType] ?? r.type, "التليفون": r.phone ?? "", "العنوان": r.address ?? "", "الملاحظة": r.notes ?? "",
      };
    }),
  }]);


  // Excel / PDF export of the current filtered view
  const sideText = (side: "c" | "s", v: number) => Math.abs(v) <= 0.005 ? "مسدد"
    : side === "c" ? (v > 0 ? "مدين" : "دائن") : (v > 0 ? "دائن" : "مدين");
  const exportRows = async () => {
    const read: any[] = [];
    for (let off = 0; ; off += 1000) {
      const p = await fetchPage(1000, off);
      read.push(...p.rows);
      if (p.rows.length < 1000) break;
    }
    // what the column filters leave too, in the order shown
    const all = apply(read);
    // a side is exported when the contact has that role OR still carries a balance on it (a contact whose
    // type changed keeps its old side's balance — it must never disappear from the export)
    const hasSide = (r: any, sd: "c" | "s") => {
      const role = sd === "c" ? r.type !== "supplier" : r.type !== "customer";
      const bal = Number(sd === "c" ? r.customer_balance : r.supplier_balance) || 0;
      return role || Math.abs(bal) > 0.005;
    };
    // ONE net balance per account like the screen (owner 2026-11-14: no open / closed invoices anywhere)
    return all.map((r: any) => {
      const net = netOf(r.customer_balance, r.supplier_balance);
      return {
        "رقم الحساب": r.account_no ?? "",
        "اسم الحساب": r.name,
        "طبيعة الحساب": TYPE_LABELS[(r.type ?? "customer") as ContactType],
        "التليفون": r.phone ?? "",
        "العنوان": r.address ?? "",
        "مدين": net < 0 ? -net : "",
        "دائن": net > 0 ? net : "",
      };
    });
  };
  const filterSuffix = balanceFilters.length === 1 ? `_${balanceFilters[0]}` : "";
  const handleExportExcel = async () => {
    const data = await exportRows();
    if (!data.length) return toast.error("لا توجد بيانات للتصدير");
    exportToExcel("العملاء_والموردين" + filterSuffix, [{ name: "الأرصدة", rows: data }]);
  };
  const handleExportPDF = async () => {
    const data = await exportRows();
    if (!data.length) return toast.error("لا توجد بيانات للتصدير");
    const title = "أرصدة العملاء والموردين" + (filterSuffix ? ` (${BALANCE_LABELS[balanceFilters[0]]})` : "");
    const summary = `
      <div class="kpi">
        <div><span class="muted">إجمالي المدين (لنا)</span><b class="pos">${formatEGP(totals?.debit_total ?? 0)}</b></div>
        <div><span class="muted">إجمالي الدائن (علينا)</span><b class="neg">${formatEGP(totals?.credit_total ?? 0)}</b></div>
        <div><span class="muted">الصافي</span><b>${formatEGP(Math.abs((totals?.credit_total ?? 0) - (totals?.debit_total ?? 0)))} ${netLabel((totals?.credit_total ?? 0) - (totals?.debit_total ?? 0))}</b></div>
      </div>`;
    // «الرصيد الحالى» over «مدين» / «دائن» on paper too (owner 2026-12-13)
    const keys = Object.keys(data[0]);
    const head = `<tr>${keys.map((k) => k === "مدين" ? `<th colspan="2">الرصيد الحالى</th>` : k === "دائن" ? "" : `<th rowspan="2">${k}</th>`).join("")}</tr><tr><th>مدين</th><th>دائن</th></tr>`;
    const body = data.map(r => `<tr>${Object.entries(r).map(([k, v]) => {
      if (k.startsWith("حساب ") && v !== "") return `<td><b>${formatEGP(Math.abs(Number(v as any)))}</b></td>`;
      if ((k === "مدين" || k === "دائن") && v !== "") return `<td class="${k === "مدين" ? "pos" : "neg"}"><b>${formatEGP(Number(v))}</b></td>`;
      return `<td>${v ?? ""}</td>`;
    }).join("")}</tr>`).join("");
    printReport(title, `${summary}<${"table"}><thead>${head}</thead><tbody>${body}</tbody></${"table"}>`);
  };

  const openNew = () => {
    setEditing(null);
    setForm({ name: "", type: "customer", contact_person: "", phone: "", email: "", address: "", notes: "" });
    setOpening(openingFormOf(0)); setOpeningNow(0);
    setOpen(true);
  };

  const openEdit = (r: any) => {
    setEditing(r);
    setForm({
      name: r.name ?? "",
      type: (r.type ?? "customer") as ContactType,
      contact_person: r.contact_person ?? "",
      phone: r.phone ?? "",
      email: r.email ?? "",
      address: r.address ?? "",
      notes: r.notes ?? "",
    });
    setReqReason("");
    setOpening(openingFormOf(0)); setOpeningNow(null);
    if (canOpening) void fetchContactOpening(r.id).then((b) => { setOpeningNow(b); setOpening(openingFormOf(b)); });
    setOpen(true);
  };

  // after the account itself is saved: its opening balance (only the difference is posted)
  const saveOpening = async (contactId: string) => {
    if (!canOpening || openingNow === null || !openingChanged(opening, openingNow)) return;
    const { error } = await saveContactOpening(contactId, opening);
    if (error) toast.error(`تم حفظ الحساب، لكن الرصيد الافتتاحي لم يُسجَّل: ${error}`);
    else toast.success("تم تسجيل الرصيد الافتتاحي");
  };

  // تحذير لو نفس رقم التليفون موجود قبل كده (مسموح بالتأكيد فقط)
  const phoneDuplicateOk = async () => {
    const phone = (form.phone || "").trim();
    if (!phone) return true;
    let q = supabase.from("contacts").select("id,name,type").eq("phone", phone).limit(3);
    if (editing) q = q.neq("id", editing.id);
    const { data } = await q;
    if (!data?.length) return true;
    return confirmAlert({
      title: "هذا الرقم مستخدم من قبل 📞",
      description: `يوجد ${data.length === 1 ? "" : data.length + " "}${data.length === 1 ? "حساب" : "حسابات"} بنفس التليفون: ${data
        .map((c: any) => `${c.name} (${c.type === "supplier" ? "مورد" : "عميل"})`)
        .join("، ")}. تحب تكمّل الحفظ أيضاً؟`,
      confirmLabel: "نعم، كمّل",
      cancelLabel: "لا، هعدّله",
      tone: "warning",
    });
  };

  const submit = async () => {
    if (!form.name) return toast.error("الاسم مطلوب");
    if (canOpening && openingProblem(opening)) return toast.error(openingProblem(opening)!);
    if (!(await phoneDuplicateOk())) return;


    // EDIT
    if (editing) {
      const payload: any = {
        name: form.name,
        contact_person: form.contact_person || null,
        phone: form.phone || null,
        email: form.email ? form.email.trim().toLowerCase() : null,
        address: form.address || null,
        notes: form.notes || null,
      };
      if (!canEditC) return toast.error("غير مسموحلك تعدّل بيانات الحسابات");
      const { error } = await saveContact(editing.id, payload);
      if (error) return toast.error(error.message);
      toast.success("تم التحديث");
      await saveOpening(editing.id);
      setOpen(false);
      setEditing(null);
      load();
      return;
    }

    // NEW
    const payload: any = {
      name: form.name,
      type: form.type,
      contact_person: form.contact_person || null,
      phone: form.phone || null,
      email: form.email ? form.email.trim().toLowerCase() : null,
      address: form.address || null,
      notes: form.notes || null,
      branch_id: form.type === "supplier" ? null : branchId,
    };
    const { data: created, error } = await saveContact(null, payload);
    if (error) return toast.error(error.message);
    toast.success("تمت الإضافة");
    if (created?.id) await saveOpening(created.id);
    setOpen(false);
    setForm({ name: "", type: "customer", contact_person: "", phone: "", email: "", address: "", notes: "" });
    load();
  };

  const onDelete = async () => {
    if (!deleteTarget) return;
    if (!canArchiveC) return toast.error("غير مسموحلك تأرشف حسابات");
    const { error } = await deleteContact(deleteTarget.id);
    if (error) return toast.error(error.message);
    toast.success("تمت الأرشفة — المستندات والحركات محفوظة");
    setDeleteTarget(null);
    setReqReason("");
    load();
  };

  const drawerContact = useMemo(() => filtered.find((r: any) => r.id === expandedId) ?? rows.find((r) => r.id === expandedId) ?? null, [filtered, rows, expandedId]);

  const promoteToBoth = async (r: any, asWhat: "customer" | "supplier") => {
    if (r.type === "both") return;
    // لو حاليًا عميل وعايز نضيفه كمورد، أو العكس → النوع يصبح both
    const { error } = await saveContact(r.id, { type: "both" });
    if (error) return toast.error(error.message);
    toast.success(asWhat === "supplier" ? "تمت إضافته كمورد أيضاً" : "تمت إضافته كعميل أيضاً");
    load();
  };

  return (
    <BranchLayout>
      <PageHeader
        title="الموردين والعملاء"
        actions={
          <div className="flex flex-wrap gap-2">
            {/* PDF item 3 (owner 2026-11-30): the less used actions in ONE ⋮ next to «إضافة جهة» */}
            <HeaderActionsMenu items={[
              { label: "أرصدة مدين / دائن", icon: <Scale className="w-4 h-4" />, onClick: () => nav(`/branch/${branchId}/accounts-balances`) },
              { label: "الأرشيف", icon: <Archive className="w-4 h-4" />, onClick: () => nav(`/branch/${branchId}/archive`) },
              { label: "تصدير Excel", icon: <FileSpreadsheet className="w-4 h-4" />, onClick: handleExportExcel, disabled: !total, show: partShown("export_buttons") },
              { label: "تصدير PDF", icon: <Printer className="w-4 h-4" />, onClick: handleExportPDF, disabled: !total, show: partShown("export_buttons") },
            ]} />
            <PermGate perm="customers.create" branch={branchId} bare><PermPart page="customers" part="add_button"><Button className="btn-gradient" onClick={openNew}>
              <Plus className="w-4 h-4 ml-1" /> إضافة جهة
            </Button></PermPart></PermGate>
          </div>
        }
      />

      <PermPart page="customers" part="counts_line"><div className={`mb-4 text-base sm:text-lg font-semibold text-foreground/90 ${showInternal ? "hidden" : ""}`}>
        {counts.both > 0
          ? <>إجمالي <span className="text-primary">{counts.all}</span> جهة • <span className="text-primary">{counts.customer - counts.both}</span> عميل • <span className="text-primary">{counts.supplier - counts.both}</span> مورد • <span className="text-primary">{counts.both}</span> عميل ومورد</>
          : <>إجمالي <span className="text-primary">{counts.all}</span> جهة • <span className="text-primary">{counts.customer}</span> عميل • <span className="text-primary">{counts.supplier}</span> مورد</>
        }
      </div></PermPart>


      {/* owner 2026-11-12 «حساب جاري»: three cards on the accounts' ONE balance (instalments removed 2026-11-14);
          the «الفروع الداخلية» tab shows the branches' own cards instead (owner 2026-12-13) */}
      <div className={`grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4 ${showInternal ? "hidden" : ""}`} data-testid="contacts-cards">
        <MetricCardWithHint
          label="إجمالي المدين (لنا)"
          active={balanceFilters.length === 1 && balanceFilters[0] === "debit"}
          onClick={() => setBalanceFilters((p) => (p.length === 1 && p[0] === "debit" ? [] : ["debit"]))}
          value={totals?.debit_total ?? 0}
          tone="success"
          icon={<ArrowDownLeft />}
          metricHint={{ meaning: "مجموع أرصدة الحسابات المدينة: ما لنا عند الناس.", source: "الدفتر الموحد: رصيد كل حساب في هذا الفرع (ناحية العميل − ناحية المورد).", formula: "Σ رصيد كل حساب رصيده مدين" }}
        />
        <MetricCardWithHint
          label="إجمالي الدائن (علينا)"
          active={balanceFilters.length === 1 && balanceFilters[0] === "credit"}
          onClick={() => setBalanceFilters((p) => (p.length === 1 && p[0] === "credit" ? [] : ["credit"]))}
          value={totals?.credit_total ?? 0}
          tone="destructive"
          icon={<ArrowUpRight />}
          metricHint={{ meaning: "مجموع أرصدة الحسابات الدائنة: ما علينا للناس.", source: "الدفتر الموحد: رصيد كل حساب في هذا الفرع (ناحية العميل − ناحية المورد).", formula: "Σ رصيد كل حساب رصيده دائن" }}
        />
        <MetricCardWithHint
          label={`الصافي — ${netLabel((totals?.credit_total ?? 0) - (totals?.debit_total ?? 0))}`}
          value={Math.abs((totals?.credit_total ?? 0) - (totals?.debit_total ?? 0))}
          tone={netKind((totals?.credit_total ?? 0) - (totals?.debit_total ?? 0)) === "credit" ? "destructive" : netKind((totals?.credit_total ?? 0) - (totals?.debit_total ?? 0)) === "debit" ? "success" : "primary"}
          icon={<Wallet />}
          metricHint={{ meaning: "الفرق بين الكارتين: مدين (أخضر) = لنا أكثر مما علينا، دائن (أحمر) = علينا أكثر.", source: "الكارتين الذين قبله.", formula: "إجمالي الدائن − إجمالي المدين" }}
        />
      </div>

      <div className="flex flex-wrap gap-3 mb-4 items-center justify-between">
        <Tabs value={showInternal ? "internal" : filter} onValueChange={(v) => setSp({ tab: v })}>
          <TabsList>
            <TabsTrigger value="all" className="gap-1.5">
              <Users className="w-3.5 h-3.5" /> الكل <Badge variant="secondary" className="ml-1">{counts.all}</Badge>
            </TabsTrigger>
            <TabsTrigger value="customer" className="gap-1.5">
              <UserCheck className="w-3.5 h-3.5" /> عملاء <Badge variant="secondary" className="ml-1">{counts.customer}</Badge>
            </TabsTrigger>
            <TabsTrigger value="supplier" className="gap-1.5">
              <Truck className="w-3.5 h-3.5" /> موردين <Badge variant="secondary" className="ml-1">{counts.supplier}</Badge>
            </TabsTrigger>
            {ibInPlan && (
              <TabsTrigger value="internal" className="gap-1.5" data-testid="tab-internal-branches">
                <Building2 className="w-3.5 h-3.5" /> الفروع الداخلية
              </TabsTrigger>
            )}
          </TabsList>
        </Tabs>
        <div className={`flex flex-wrap items-center gap-2 ${showInternal ? "hidden" : ""}`}>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="h-9 gap-2 min-w-[200px] justify-between">
                <span className="flex items-center gap-1.5">
                  <Filter className="w-3.5 h-3.5" />
                  {balanceFilters.length === 0
                    ? "كل العملاء والموردين"
                    : `${balanceFilters.length} تصنيف محدد`}
                </span>
                {balanceFilters.length > 0 && (
                  <Badge variant="secondary" className="h-5">{balanceFilters.length}</Badge>
                )}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-64 p-2" align="end">
              <div className="text-xs text-muted-foreground px-2 pb-2 border-b mb-1">
                اختر تصنيف أو أكثر
              </div>
              {(["debit", "credit", "zero"] as const).map((k) => (
                <label
                  key={k}
                  className="flex items-center gap-2 px-2 py-2 rounded-md hover:bg-accent cursor-pointer text-sm"
                >
                  <Checkbox
                    checked={balanceFilters.includes(k)}
                    onCheckedChange={() => toggleBalance(k)}
                  />
                  <span className="flex-1">{BALANCE_LABELS[k]}</span>
                </label>
              ))}
              {balanceFilters.length > 0 && (
                <button
                  onClick={() => setBalanceFilters([])}
                  className="w-full mt-1 pt-2 border-t text-xs text-muted-foreground hover:text-foreground"
                >
                  مسح الاختيارات
                </button>
              )}
            </PopoverContent>
          </Popover>
          <HideZeroToggle checked={hideZero} onChange={setHideZero} label="استبعاد الأرصدة الصفر" />
          <div className="relative w-full sm:w-80">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="الاسم، التليفون، المسؤول، العنوان، الملاحظات..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-10 pr-9 bg-background"
            />
          </div>
        </div>
      </div>

      <div ref={selBarRef} className={`mb-2 flex flex-wrap items-center gap-2 text-xs ${showInternal ? "hidden" : ""}`}>
        <Button size="sm" variant="ghost" className="h-7" onClick={() => setSelected((prev) => { const n = new Map(prev); filtered.forEach((r: any) => n.set(r.id, r)); return n; })}>تحديد كل الصفحة</Button>
        {selRows.length > 0 && (
          <div className="sticky top-2 z-10 flex flex-wrap items-center gap-1.5 rounded-lg border bg-card px-3 py-1.5 shadow-sm">
            <span className="font-bold">محدد {selRows.length} جهة</span>
            <Button size="sm" variant="outline" className="h-7 gap-1" onClick={() => {
              const list = selRows.slice(0, OPEN_DOCS_MAX).map((r) => ({ path: `/branch/${branchId}/contacts/${r.id}`, label: r.name }));
              openDocs(list);
              if (selRows.length > OPEN_DOCS_MAX) toast.info(`تم فتح أول ${OPEN_DOCS_MAX} فقط — أقصى عدد تابات`);
              if (list[0]) nav(list[0].path);
            }}><Layers className="h-3.5 w-3.5" />فتح الكل</Button>
            <Button size="sm" variant="outline" className="h-7 gap-1" onClick={async () => {
              try { await printStatements(selRows.map((r) => ({ id: r.id, name: r.name, type: r.type })), branchId ?? null, null); }
              catch (e: any) { toast.error(e?.message ?? "تعذر الطباعة"); }
            }}><Printer className="h-3.5 w-3.5" />طباعة كشوف الحساب</Button>
            <Button size="sm" variant="outline" className="h-7 gap-1" onClick={exportSelected}><FileSpreadsheet className="h-3.5 w-3.5" />تصدير المحدد</Button>
            <Button size="sm" variant="ghost" className="h-7" onClick={() => setSelected(new Map())}>إلغاء التحديد</Button>
          </div>
        )}
      </div>
      {showInternal && branchId && <InternalBranchesPanel branchId={branchId} />}
      <div className={showInternal ? "hidden" : undefined}>
      <DataTable mobileCards
        loading={wholeMode ? !listRes : loading}
        rows={filtered}
        excel={{ id: `contacts-${filter}`, server: tableAdapter }}
        indexColumn={{ offset: page * PAGE_SIZE }}
        onRowClick={(r: any) => setExpandedId(r.id)}
        getRowKey={(r: any) => r.id}
        columns={[
          {
            key: "__sel", header: "✓", align: "center", className: "w-[40px]",
            render: (r: any) => (
              <input type="checkbox" className="h-4 w-4 accent-primary cursor-pointer" checked={selected.has(r.id)}
                     onClick={(e) => e.stopPropagation()} onChange={() => toggleSel(r)} aria-label={`تحديد ${r.name}`} />
            ),
          },
          { key: "account_no", header: "رقم الحساب", render: (r: any) => <span className="font-mono text-xs">{r.account_no ?? "—"}</span> },
          {
            key: "name",
            header: "اسم الحساب",
            width: "13rem",   // the name never squeezes to one word per line
            render: (r: any) => {
              const open = expandedId === r.id;
              return (
                <div className="flex items-start gap-2">
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-label={open ? `إغلاق تفاصيل ${r.name}` : `عرض تفاصيل ${r.name}`}
                    className="mt-0.5 rounded-md p-1 text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
                    onClick={(e) => { e.stopPropagation(); setExpandedId(open ? null : r.id); }}
                  >
                    {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                  </button>
                  <div>
                    <div className="font-semibold">{r.name}<InternalBranchBadge id={r.id} /></div>
                    {r.contact_person && <div className="text-xs text-muted-foreground">{r.contact_person}</div>}
                  </div>
                </div>
              );
            },
          },
          ...([["__debit", "مدين", "text-success"], ["__credit", "دائن", "text-destructive"]] as const).map(([key, header, tone]) => ({
            // «الرصيد الحالى» over two columns (owner 2026-12-13): each account's ONE balance sits in مدين or دائن, the other «—»
            key, header, headGroup: "الرصيد الحالى", align: "center" as const, total: true, width: "9.5rem",
            render: (r: any) => {
              const v = key === "__debit" ? debitOf(r) : creditOf(r);
              const all = netOf(r.customer_balance_all, r.supplier_balance_all), net = netOf(r.customer_balance, r.supplier_balance);
              const mine = key === "__debit" ? net < -0.005 : net > 0.005;
              return (
                // the all-branches balance (when it differs) is the cell's tooltip — a second line was cut in the narrow column
                v ? <span className={`font-bold whitespace-nowrap tabular-nums ${tone}`}
                    title={mine && Math.abs(all - net) > 0.005 ? `${formatEGP(v)} — كل الفروع: ${netText(all)}` : formatEGP(v)}>{v.toLocaleString("en-US", { maximumFractionDigits: 2 })}</span>
                  : <span className="text-muted-foreground">—</span>
              );
            },
          })),
          {
            key: "type",
            header: "طبيعة الحساب",
            render: (r: any) => {
              const t = r.type as ContactType;
              const variant = t === "customer" ? "default" : t === "supplier" ? "secondary" : "outline";
              return <Badge variant={variant as any} className="whitespace-nowrap">{TYPE_LABELS[t]}</Badge>;
            },
          },
          { key: "phone", header: "التليفون", width: "9rem", render: (r: any) => <span dir="ltr">{r.phone ?? "—"}</span> },
          { key: "address", header: "العنوان", render: (r: any) => r.address ?? "—" },
          {
            key: "notes",
            header: "الملاحظة",
            render: (r: any) => (
              <div className="flex items-start gap-1 max-w-[16rem]" onClick={(e) => e.stopPropagation()}>
                <span className="text-xs whitespace-pre-wrap break-words line-clamp-3" title={r.notes ?? ""}>{r.notes || "—"}</span>
                {canEditC && (
                  <button type="button" aria-label={`تعديل ملاحظات ${r.name}`} className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground" onClick={() => openEdit(r)}>
                    <Pencil className="w-3 h-3" />
                  </button>
                )}
              </div>
            ),
          },
          {
            key: "actions",
            header: "الإجراءات",   // one «⋮» per row on screen (the buttons live in its menu)
            width: "4rem",
            render: (r: any) => {
              const t = r.type as ContactType;
              return (
                <div className="flex min-w-max items-center justify-center gap-1.5 px-1" onClick={(e) => e.stopPropagation()}>
                  <Button size="sm" variant="outline" title="كشف حساب" onClick={() => nav(`/branch/${branchId}/contacts/${r.id}`)}>
                    <FileText className="w-3.5 h-3.5" />
                  </Button>
                  {/* سند قبض: يظهر للعميل وللجهة المشتركة ويفتح النافذة ببيانات الجهة الحالية */}
                  {(
                    <Button
                      size="sm"
                      variant="outline"
                      className="border-success/50 bg-success/10 text-success hover:bg-success/20 hover:text-success"
                      title="سند قبض"
                      aria-label={`إنشاء سند قبض لـ ${r.name}`}
                      data-voucher-action="receipt"
                      onClick={() => setVoucherCtx({ type: "receipt", contact: r })}
                    >
                      <Receipt className="w-4 h-4" aria-hidden="true" />
                    </Button>
                  )}
                  {/* سند صرف: يظهر للمورد وللجهة المشتركة ويفتح النافذة ببيانات الجهة الحالية */}
                  {(
                    <Button
                      size="sm"
                      variant="outline"
                      className="border-destructive/50 bg-destructive/10 text-destructive hover:bg-destructive/20 hover:text-destructive"
                      title="سند صرف"
                      aria-label={`إنشاء سند صرف لـ ${r.name}`}
                      data-voucher-action="payment"
                      onClick={() => setVoucherCtx({ type: "payment", contact: r })}
                    >
                      <Wallet className="w-4 h-4" aria-hidden="true" />
                    </Button>
                  )}
                  {t === "customer" && (
                    <Button size="sm" variant="outline" title="إضافة كمورد أيضاً" onClick={() => promoteToBoth(r, "supplier")}>
                      <TruckIcon className="w-3.5 h-3.5" />
                    </Button>
                  )}
                  {t === "supplier" && (
                    <Button size="sm" variant="outline" title="إضافة كعميل أيضاً" onClick={() => promoteToBoth(r, "customer")}>
                      <UserPlus className="w-3.5 h-3.5" />
                    </Button>
                  )}
                  {canEditC && (
                    <Button size="sm" variant="outline" title="تعديل" onClick={() => openEdit(r)}>
                      <Pencil className="w-3.5 h-3.5" />
                    </Button>
                  )}
                  <OwnerAccountActions row={r} branchId={branchId ?? null} hidden={hiddenIds ? hiddenIds.has(r.id) : null}
                    internal={!!internalAccounts?.byId.has(r.id)} onDone={() => { setHiddenTick((x) => x + 1); load(); }} />
                  {canArchiveC && (
                    <Button size="sm" variant="outline" className="text-destructive border-destructive/30 hover:bg-destructive/10" title="أرشفة" data-own-confirm="" onClick={() => { setDeleteTarget(r); setReqReason(""); }}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              );
            },
          },
        ]}
      />
      {shownTotal > PAGE_SIZE && (
        <div className="mt-3 flex items-center justify-between gap-2 text-sm">
          <span className="text-muted-foreground tabular-nums">
            {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, shownTotal)} من {shownTotal}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page === 0 || loading} onClick={() => setPage((p) => p - 1)}>السابق</Button>
            <Button variant="outline" size="sm" disabled={(page + 1) * PAGE_SIZE >= shownTotal || loading} onClick={() => setPage((p) => p + 1)}>التالي</Button>
          </div>
        </div>
      )}
      </div>

      {voucherCtx && branchId && (
        <VoucherDialog
          open
          onOpenChange={(o) => { if (!o) setVoucherCtx(null); }}
          branchId={branchId}
          type={voucherCtx.type}
          initialParty={{
            type: voucherCtx.contact.type === "both"
              ? (voucherCtx.type === "payment" ? "supplier" : "customer")
              : (voucherCtx.contact.type === "supplier" ? "supplier" : "customer"),
            id: voucherCtx.contact.id,
            name: voucherCtx.contact.name,
          }}
          onSuccess={() => { setVoucherCtx(null); load(); }}
        />
      )}

      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setEditing(null); }}>
        <DialogContent className="max-h-[92vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editing ? "تعديل جهة" : "إضافة جهة جديدة"}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            {!editing && (
              <div>
                <FieldTitle required>النوع</FieldTitle>
                <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v as ContactType })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="customer">عميل</SelectItem>
                    <SelectItem value="supplier">مورد</SelectItem>
                    <SelectItem value="both">عميل ومورد</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            <div>
              <FieldTitle required>الاسم</FieldTitle>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="mt-1.5" />
            </div>
            <div>
              <FieldTitle>المسؤول</FieldTitle>
              <Input value={form.contact_person} onChange={(e) => setForm({ ...form, contact_person: e.target.value })} className="mt-1.5" />
            </div>
            <div>
              <FieldTitle>التليفون</FieldTitle>
              <Input dir="ltr" className="text-right" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
            <div>
              <Label>البريد الإلكتروني <span className="text-xs text-muted-foreground">(اختياري — لإرسال الفواتير وكشف الحساب)</span></Label>
              <Input type="email" dir="ltr" className="text-right mt-1.5" placeholder="name@example.com"
                value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
            <div>
              <FieldTitle>العنوان</FieldTitle>
              <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="mt-1.5" />
            </div>
            <div>
              <FieldTitle>ملاحظات</FieldTitle>
              <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="mt-1.5" />
            </div>
            {canOpening && openingNow !== null && <OpeningBalanceFields value={opening} onChange={setOpening} current={openingNow} />}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>إلغاء</Button>
            <Button className="btn-gradient" onClick={submit}>{editing ? "حفظ" : "إضافة"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => { if (!o) { setDeleteTarget(null); setReqReason(""); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>أرشفة الجهة</AlertDialogTitle>
            <AlertDialogDescription>
              <>سيتم أرشفة <b>{deleteTarget?.name}</b> وتختفي من القوائم — لا يوجد حذف نهائي، ومستنداتها وحركاتها محفوظة. غير مسموح لو عليها أو لها رصيد مفتوح.</>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>إلغاء</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive hover:bg-destructive/90" onClick={onDelete}>
              أرشفة
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {tenantId && branchId && (
        <ContactDetailsDrawer
          contact={drawerContact}
          tenantId={tenantId}
          branchId={branchId}
          canSettle={isAdmin || isManager || hasRole("cashier") || hasRole("accountant")}
          onClose={() => setExpandedId(null)}
          onSettled={load}
        />
      )}
    </BranchLayout>
  );
}
