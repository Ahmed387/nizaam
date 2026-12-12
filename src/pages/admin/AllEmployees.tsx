import { CheckField, FieldHint, FieldTitle } from "@/components/forms/Field";
import { rpcErrorText } from "@/lib/rpcError";
import { useEffect, useMemo, useState } from "react";
import { deleteEmployee } from "@/lib/employeeDelete";
import { PermCard, autoButtons } from "@/contexts/PermCustomize";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { useNavigate, useSearchParams } from "react-router-dom";
import { backToPartnerUrl } from "@/lib/partnerWizard";
import * as XLSX from "xlsx";
import { AdminLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { DataTable } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { supabase } from "@/integrations/supabase/client";
import { searchMatch } from "@/lib/search";
import { edgeErrorMessage } from "@/lib/edgeError";
import { ShiftEditor, ShiftValue, emptyShift } from "@/components/ShiftEditor";
import { useAuth } from "@/contexts/AuthContext";
import { isTplRole, tplId, tplRole } from "@/lib/companyRoles";
import { MANAGED_ROLES } from "@/lib/roles";
import { formatEGP, formatDate } from "@/lib/format";
import { toast } from "sonner";
import { Plus, FileSpreadsheet, Users, UserCheck, UserX, Wallet, Pencil, Trash2, ClipboardCheck, Eye, EyeOff, CalendarRange, UserCircle, CalendarDays, Coins, RotateCcw, Banknote, SlidersHorizontal, ShieldCheck } from "lucide-react";
import { PayrollRun } from "@/components/payroll/PayrollRun";
import { PayrollSettingsTab } from "@/components/payroll/PayrollSettingsTab";
import { usePayrollAvailable } from "@/lib/payroll";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FinancialAmount } from "@/components/FinancialAmount";
import AllAttendance from "./AllAttendance";
import ShiftsHistory from "./ShiftsHistory";
import Presence from "./Presence";
import MonthlyAttendanceReport from "./MonthlyAttendanceReport";
import { useBranchScope } from "@/lib/branchScope";
import { cairoTodayDay } from "@/lib/cairoDate";
import { EmployeeLink } from "@/components/employees/EmployeeLink";
import { PayTypeFields } from "@/components/payroll/DailyWages";
import { PAY_TYPE_LABEL, payTypeOf, payTypePatch, payTypeProblem, type PayType } from "@/lib/payType";

const POSITIONS = [
  { value: "كاشير", role: "cashier" },
  { value: "مدير فرع", role: "branch_manager" },
  { value: "أمين مخزن", role: "warehouse" },
  { value: "محاسب", role: "accountant" },
  { value: "ملاحظ (حضور وانصراف)", role: "supervisor" },
  { value: "عامل", role: "worker" },
  { value: "سواق", role: "driver" },
];


export default function AllEmployees() {
  const nav = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get("tab") ?? "list";
  const { can, isAdmin, isOwner, isViewer, hasRole, roleLabel, roleSettings } = useAuth();
  // 0378: «مسير الشهر» / «إعدادات المرتبات» show once the server side is there
  const payrollOn = usePayrollAvailable(isAdmin || isOwner);
  // company roles (migration 0115): «مندوب مبيعات» … are picked like any role; the account gets their ready role
  const [companyRoles, setCompanyRoles] = useState<{ id: string; name: string; base_role: string }[]>([]);
  const [companyRoleByUser, setCompanyRoleByUser] = useState<Record<string, string>>({});
  const hiddenRoles = new Set(roleSettings.filter((x) => x.hidden).map((x) => x.role));
  const showShifts = isAdmin || can("admin_shifts.view") || hasRole("super_admin") || hasRole("supervisor");
  const showPresence = isAdmin || isViewer || can("admin_presence.view") || hasRole("supervisor") || hasRole("super_admin");
  const [emps, setEmps] = useState<any[]>([]);
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const { filterBranches } = useBranchScope();
  const [advRemaining, setAdvRemaining] = useState<Record<string, number>>({});
  // قسط السلفة المستحق هذا الشهر (عرض فقط — لا يُنشئ أي حركة مالية)
  const [advInstallment, setAdvInstallment] = useState<Record<string, number>>({});
  const [userBranches, setUserBranches] = useState<Record<string, { branch_id: string; access_level: string }[]>>({});
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState("");
  const [branchFilter, setBranchFilter] = useState("all");
  // owner 2026-12-03: a stopped employee shows nowhere but here, under «الموقوفين», until «إرجاع»
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("active");
  const [accessFilter, setAccessFilter] = useState<"all" | "with" | "without">("all");
  const [payFilter, setPayFilter] = useState<"all" | PayType>("all");
  const [payEdit, setPayEdit] = useState<{ payType: PayType; dailyWage: string }>({ payType: "monthly", dailyWage: "" });
  // 0378: insurance is the owner's choice per employee; allowances are added to every monthly salary
  const [ins, setIns] = useState<{ insured: boolean; wage: string; allowances: string }>({ insured: false, wage: "", allowances: "" });

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [deleteTarget, setDeleteTarget] = useState<any>(null);
  const [deleting, setDeleting] = useState(false);
  const [form, setForm] = useState({
    name: "", job_title: "", phone: "", email: "", login_password: "", national_id: "",
    base_salary: "",
    hire_date: cairoTodayDay(), branch_id: "", role: "", is_active: true,
  });
  const [shift, setShift] = useState<ShiftValue>(emptyShift());
  const [allowedBranchIds, setAllowedBranchIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [showPwd, setShowPwd] = useState(false);
  const baseOf = (r: string) => (isTplRole(r) ? companyRoles.find((t) => t.id === tplId(r))?.base_role ?? "" : r);
  const isSimpleRole = baseOf(form.role) === "worker" || baseOf(form.role) === "driver";


  const load = async () => {
    setLoading(true);
    const [{ data: e }, { data: b }, { data: a }] = await Promise.all([
      supabase.from("employees").select("*").order("created_at", { ascending: false }),
      supabase.from("branches").select("id, name").eq("is_active", true).eq("is_system", false).order("name"),
      supabase.from("advances").select("employee_id, remaining, monthly_deduct"),
    ]);
    setEmps(e ?? []);
    const [{ data: tpl }, { data: ucr }] = await Promise.all([
      supabase.from("permission_templates" as any).select("id, name, base_role").order("name"),
      supabase.from("user_company_roles" as any).select("user_id, template_id"),
    ]);
    setCompanyRoles(((tpl ?? []) as any[]));
    setCompanyRoleByUser(Object.fromEntries(((ucr ?? []) as any[]).map((x) => [x.user_id, x.template_id])));
    setBranches(filterBranches((b ?? []) as any) as any);
    const map: Record<string, number> = {};
    const inst: Record<string, number> = {};
    for (const x of (a ?? []) as any[]) {
      const remaining = Number(x.remaining) || 0;
      map[x.employee_id] = (map[x.employee_id] ?? 0) + remaining;
      // القسط الشهري لا يتعدى المتبقي غير المسدد
      const due = Math.min(Number(x.monthly_deduct) || 0, remaining);
      inst[x.employee_id] = (inst[x.employee_id] ?? 0) + due;
    }
    setAdvRemaining(map);
    setAdvInstallment(inst);
    const uids = (e ?? []).map((x: any) => x.user_id).filter(Boolean);
    if (uids.length) {
      const { data: bu } = await supabase.from("branch_users").select("user_id, branch_id, access_level").in("user_id", uids);
      const ub: Record<string, { branch_id: string; access_level: string }[]> = {};
      for (const r of (bu ?? []) as any[]) {
        (ub[r.user_id] = ub[r.user_id] || []).push({ branch_id: r.branch_id, access_level: r.access_level ?? "manage" });
      }
      setUserBranches(ub);
    } else setUserBranches({});
    setLoading(false);
  };
  useEffect(() => { load(); }, []);
  useRealtimeRefresh(["employees", "branches", "advances", "branch_users"], load);

  const enriched = useMemo(() => emps.map((e) => ({
    ...e,
    branch_name: branches.find((b) => b.id === e.branch_id)?.name ?? "—",
    advance_remaining: advRemaining[e.id] ?? 0,
    advance_installment: advInstallment[e.id] ?? 0,
    allowed_branches: e.user_id ? (userBranches[e.user_id] ?? []) : [],
  })), [emps, branches, advRemaining, advInstallment, userBranches]);

  const filtered = useMemo(() => enriched.filter((e) => {
    if (search && !searchMatch(search, e.name, e.job_title, e.phone)) return false;
    if (branchFilter !== "all" && e.branch_id !== branchFilter) return false;
    if (statusFilter === "active" && !e.is_active) return false;
    if (statusFilter === "inactive" && e.is_active) return false;
    if (accessFilter === "with" && e.has_system_access === false) return false;
    if (accessFilter === "without" && e.has_system_access !== false) return false;
    if (payFilter !== "all" && payTypeOf(e) !== payFilter) return false;
    return true;
  }), [enriched, search, branchFilter, statusFilter, accessFilter, payFilter]);

  const stats = useMemo(() => ({
    total: enriched.length,
    active: enriched.filter((e) => e.is_active).length,
    inactive: enriched.filter((e) => !e.is_active).length,
    salaryTotal: enriched.filter((e) => e.is_active).reduce((s, e) => s + Number(e.base_salary), 0),
    advanceDue: enriched.filter((e) => e.is_active).reduce((s, e) => s + Number(e.advance_installment || 0), 0),
  }), [enriched]);
  // صافي الرواتب = إجمالي رواتب النشطين - أقساط السلف غير المسددة لنفس الشهر (عرض تحليلي فقط)
  const netSalaryTotal = Math.max(0, stats.salaryTotal - stats.advanceDue);

  const openNew = () => {
    setForm({ name: "", job_title: "", phone: "", email: "", login_password: "", national_id: "", base_salary: "", hire_date: cairoTodayDay(), branch_id: "", role: "", is_active: true });
    setPayEdit({ payType: "monthly", dailyWage: "" });
    setIns({ insured: false, wage: "", allowances: "" });
    setShift(emptyShift());
    setAllowedBranchIds([]);
    setEditing(null);
    setOpen(true);
  };
  // «شريك جديد» ← «موظف وشريك جديد» (owner 2026-11-29): opened with ?new=1&for_partner=1&name=… — after saving him,
  // back to the partner wizard to finish (backToPartnerUrl)
  const forPartner = searchParams.get("for_partner") === "1";
  useEffect(() => {
    if (searchParams.get("new") !== "1") return;
    openNew();
    const nm = searchParams.get("name");
    if (nm) setForm((f) => ({ ...f, name: nm }));
    const next = new URLSearchParams(searchParams); next.delete("new"); next.delete("name"); setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // closed without saving: the next new employee is an ordinary one
  const [wasOpen, setWasOpen] = useState(false);
  useEffect(() => {
    if (open) { setWasOpen(true); return; }
    if (wasOpen && forPartner) { const next = new URLSearchParams(searchParams); next.delete("for_partner"); setSearchParams(next, { replace: true }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const openEdit = (e: any) => {
    setEditing(e);
    setPayEdit({ payType: payTypeOf(e), dailyWage: e.daily_wage != null ? String(e.daily_wage) : "" });
    setIns({ insured: !!e.insured, wage: e.insurable_wage ? String(e.insurable_wage) : "", allowances: Number(e.allowances) ? String(e.allowances) : "" });
    setForm({
      name: e.name ?? "", job_title: e.job_title ?? "", phone: e.phone ?? "", email: e.email ?? "", login_password: "",
      national_id: e.national_id ?? "",
      base_salary: String(e.base_salary ?? ""), hire_date: e.hire_date ?? cairoTodayDay(),
      branch_id: e.branch_id ?? "", role: e.user_id && companyRoleByUser[e.user_id] ? tplRole(companyRoleByUser[e.user_id]) : e.role ?? "", is_active: e.is_active ?? true,
    });
    setAllowedBranchIds(e.user_id ? (userBranches[e.user_id] ?? []).map((b) => b.branch_id) : (e.branch_id ? [e.branch_id] : []));
    setShift({
      work_start: e.work_start ?? null,
      work_end: e.work_end ?? null,
      work_days: Array.isArray(e.work_days) ? e.work_days : [0,1,2,3,4,5],
      late_grace_minutes: e.late_grace_minutes ?? 15,
    });
    setOpen(true);
  };


  const onPositionChange = (val: string) => {
    const pos = POSITIONS.find((p) => p.value === val);
    setForm({ ...form, job_title: val, role: pos?.role ?? form.role });
  };

  const submit = async () => {
    if (!form.name || !form.job_title || !form.branch_id || !form.role) return toast.error("املأ الاسم والوظيفة والفرع والصلاحية");
    if (!form.phone) return toast.error("التليفون مطلوب");
    const payErr = payTypeProblem(payEdit.payType, payEdit.dailyWage);
    if (payErr) return toast.error(payErr);
    if (!isSimpleRole) {
      if (!form.email) return toast.error("البريد الإلكتروني مطلوب لدخول الموظف");
      if (!editing && (!form.login_password || form.login_password.length < 8 || !/[A-Za-z]/.test(form.login_password) || !/[0-9]/.test(form.login_password))) return toast.error("كلمة المرور يجب تكون 8 أحرف على الأقل وتحتوي على حرف ورقم");
      if (editing && form.login_password && (form.login_password.length < 8 || !/[A-Za-z]/.test(form.login_password) || !/[0-9]/.test(form.login_password))) return toast.error("كلمة المرور يجب تكون 8 أحرف على الأقل وتحتوي على حرف ورقم");
      if (!allowedBranchIds.length && !form.branch_id) return toast.error("اختر الفروع المسموح بها");
    }

    setSaving(true);
    const { data, error } = await supabase.functions.invoke("admin-create-employee", {
      body: {
        employee_id: editing?.id ?? null,
        name: form.name.trim(),
        job_title: form.job_title,
        phone: form.phone.trim(),
        national_id: form.national_id.trim() || null,
        base_salary: Number(form.base_salary) || 0,
        hire_date: form.hire_date,
        branch_id: form.branch_id,
        allowed_branch_ids: isSimpleRole ? [] : allowedBranchIds,
        role: baseOf(form.role),
        is_active: form.is_active,
        has_system_access: !isSimpleRole,
        email: isSimpleRole ? null : form.email.trim().toLowerCase(),
        password: form.login_password || null,
        work_start: shift.work_start,
        work_end: shift.work_end,
        work_days: shift.work_days,
        late_grace_minutes: shift.late_grace_minutes,
      },
    });
    setSaving(false);
    const errMsg = await edgeErrorMessage(error, data);
    if (errMsg) return toast.error(String(errMsg));

    // 0270: نوع القبض بيتحفظ على الموظف بعد ما الحساب يتعمل
    const empId = (data as any)?.employee_id ?? editing?.id ?? null;
    if (empId) {
      const { error: ptErr } = await supabase.from("employees").update(payTypePatch(payEdit.payType, payEdit.dailyWage) as any).eq("id", empId);
      if (ptErr) toast.error(`تم حفظ الموظف، لكن نوع القبض لم يُحفظ: ${ptErr.message}`);
      if (payrollOn) {
        const { error: insErr } = await (supabase.rpc as any)("set_employee_payroll", {
          p_employee: empId, p_insured: ins.insured, p_insurable_wage: Number(ins.wage) || null, p_allowances: Number(ins.allowances) || 0 });
        if (insErr) toast.error(`تم حفظ الموظف، لكن التأمينات والبدلات لم تُحفظ: ${rpcErrorText(insErr)}`);
      }
    }

    // company role: link him after the account exists; a ready role takes him off his company role
    const uid = (data as any)?.user_id ?? editing?.user_id ?? null;
    if (uid && (isTplRole(form.role) || companyRoleByUser[uid])) {
      const { error: crErr } = await supabase.rpc("set_user_company_role" as any, { p_user: uid, p_template: isTplRole(form.role) ? tplId(form.role) : null } as any);
      if (crErr) toast.error(`الموظف تم حفظه، فقط الدور لم يتم ربطه: ${crErr.message}`);
    }
    toast.success(editing ? "تم التعديل" : "تمت إضافة الموظف وربط حسابه بالفروع");
    setOpen(false);
    if (!editing && forPartner && empId) { nav(backToPartnerUrl(String(empId))); return; }
    load();
  };



  const restore = async (r: any) => {
    const { error } = await supabase.from("employees").update({ is_active: true }).eq("id", r.id);
    if (error) return toast.error(error.message);
    toast.success(`تم إرجاع «${r.name}» — يظهر الآن في كل أنحاء النظام ويستطيع الدخول`);
    load();
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    // owner 2026-12-03: a failed delete says why in Arabic; «تم الحذف» only once he is really gone
    const r = await deleteEmployee(deleteTarget.id);
    setDeleting(false);
    if (r.ok === false) { toast.error(r.error, { duration: 10000 }); load(); return; }
    if (r.warning) toast.warning(r.warning);
    else toast.success("تم حذف الموظف نهائياً");
    setDeleteTarget(null);
    load();
  };


  const [view, setView] = useState<any[] | null>(null); // what the column filters leave (Excel filters), for the exports
  const exportExcel = () => {
    const data = (view ?? filtered).map((e: any) => ({
      "الاسم": e.name,
      "الوظيفة": e.job_title,
      "الفرع": e.branch_name,
      "التليفون": e.phone ?? "—",
      "الراتب": Number(e.base_salary),
      "سلف متبقية": e.advance_remaining,
      "تاريخ التعيين": e.hire_date,
      "الحالة": e.is_active ? "نشط" : "موقوف",
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "الموظفين");
    XLSX.writeFile(wb, `employees-${cairoTodayDay()}.xlsx`);
    toast.success(`تم تصدير ${data.length} موظف`);
  };

  return (
    <AdminLayout>
      <PageHeader title="الموظفين (كل الفروع)" subtitle="عرض موحّد لكل الموظفين عبر فروع الشركة" />


      <Tabs
        value={activeTab}
        onValueChange={(v) => {
          const next = new URLSearchParams(searchParams);
          if (v === "list") next.delete("tab"); else next.set("tab", v);
          setSearchParams(next, { replace: true });
        }}
        className="w-full"
      >
        {/* التبويبات تتكيف مع الشاشات الصغيرة */}
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="list" className="gap-2"><Users className="w-4 h-4" /> قائمة الموظفين</TabsTrigger>
          <TabsTrigger value="attendance" className="gap-2"><ClipboardCheck className="w-4 h-4" /> الحضور (كل الفروع)</TabsTrigger>
          <TabsTrigger value="monthly" className="gap-2"><CalendarDays className="w-4 h-4" /> التقرير الشهري</TabsTrigger>
          {showShifts && <TabsTrigger value="shifts" className="gap-2"><CalendarRange className="w-4 h-4" /> سجل الورديات</TabsTrigger>}
          {showPresence && <TabsTrigger value="presence" className="gap-2"><UserCircle className="w-4 h-4" /> تتبع المستخدمين</TabsTrigger>}
          {payrollOn && <TabsTrigger value="payroll" className="gap-2"><Banknote className="w-4 h-4" /> مسير الشهر</TabsTrigger>}
          {payrollOn && <TabsTrigger value="payroll-settings" className="gap-2"><SlidersHorizontal className="w-4 h-4" /> إعدادات المرتبات</TabsTrigger>}
        </TabsList>

        <TabsContent value="list" className="mt-4 space-y-4">
          {autoButtons(<div className="flex gap-2 flex-wrap justify-end">
            <Button variant="outline" onClick={exportExcel}><FileSpreadsheet className="w-4 h-4 ml-1" /> تصدير Excel</Button>
            <Button className="btn-gradient" onClick={openNew}><Plus className="w-4 h-4 ml-1" /> موظف جديد</Button>
          </div>)}

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 mb-4">
        <PermCard label="إجمالي الموظفين"><div className="p-4 rounded-lg border bg-card">
          <div className="text-xs text-muted-foreground flex items-center gap-1"><Users className="w-3 h-3" /> إجمالي الموظفين</div>
          <div className="text-2xl font-bold mt-1">{stats.total}</div>
        </div></PermCard>
        <PermCard label="النشطين"><div role="button" tabIndex={0} aria-pressed={statusFilter === "active"} data-testid="emp-card-active" onClick={() => setStatusFilter("active")}
          className={`p-4 rounded-lg border bg-success/5 border-success/30 cursor-pointer ${statusFilter === "active" ? "ring-2 ring-success" : ""}`}>
          <div className="text-xs text-success flex items-center gap-1"><UserCheck className="w-3 h-3" /> النشطين</div>
          <div className="text-2xl font-bold mt-1 text-success">{stats.active}</div>
        </div></PermCard>
        <PermCard label="موقوفين"><div role="button" tabIndex={0} aria-pressed={statusFilter === "inactive"} data-testid="emp-card-inactive" onClick={() => setStatusFilter(statusFilter === "inactive" ? "active" : "inactive")}
          className={`p-4 rounded-lg border bg-muted cursor-pointer ${statusFilter === "inactive" ? "ring-2 ring-foreground/40" : ""}`}>
          <div className="text-xs text-muted-foreground flex items-center gap-1"><UserX className="w-3 h-3" /> موقوفين</div>
          <div className="text-2xl font-bold mt-1">{stats.inactive}</div>
        </div></PermCard>
        <PermCard label="إجمالي الرواتب الشهرية"><div className="p-4 rounded-lg border bg-card">
          <div className="text-xs text-muted-foreground flex items-center gap-1"><Wallet className="w-3 h-3" /> إجمالي الرواتب الشهرية</div>
          <FinancialAmount value={stats.salaryTotal} size="md" className="mt-1 justify-start text-primary" />
        </div></PermCard>
        <PermCard label="صافي الرواتب (بعد السلف)"><div className="p-4 rounded-lg border bg-card">
          <div className="text-xs text-muted-foreground flex items-center gap-1"><Coins className="w-3 h-3" /> صافي الرواتب (بعد السلف)</div>
          <FinancialAmount value={netSalaryTotal} size="md" className="mt-1 justify-start text-success" />
          <div className="text-[11px] text-muted-foreground mt-1">أقساط سلف مستحقة: {formatEGP(stats.advanceDue)}</div>
        </div></PermCard>
      </div>

      {statusFilter === "inactive" && (
        <div role="status" data-testid="emp-inactive-note" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
          تعرض الآن <b>الموقوفين</b>: لا يظهرون في أي مكان آخر في النظام ولا يستطيعون الدخول. اضغط <b>«إرجاع»</b> بجانب الموظف ليعود كما كان.
        </div>
      )}
      <div className="flex gap-3 mb-4 flex-wrap">
        <Input placeholder="ابحث بالاسم أو الوظيفة أو التليفون" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-sm" />
        <Select value={branchFilter} onValueChange={setBranchFilter}>
          <SelectTrigger className="w-44"><SelectValue placeholder="الفرع" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">كل الفروع</SelectItem>
            {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={(v: any) => setStatusFilter(v)}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="active">النشطين</SelectItem>
            <SelectItem value="inactive">الموقوفين</SelectItem>
            <SelectItem value="all">الكل</SelectItem>
          </SelectContent>
        </Select>
        <Select value={accessFilter} onValueChange={(v: any) => setAccessFilter(v)}>
          <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">الكل (دخول وبدون دخول)</SelectItem>
            <SelectItem value="with">له دخول على النظام</SelectItem>
            <SelectItem value="without">بدون دخول (عامل/سواق)</SelectItem>
          </SelectContent>
        </Select>
        <Select value={payFilter} onValueChange={(v: any) => setPayFilter(v)}>
          <SelectTrigger className="w-40" data-testid="pay-filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">يومي وشهري</SelectItem>
            <SelectItem value="daily">يقبض يومي</SelectItem>
            <SelectItem value="monthly">يقبض شهري</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <DataTable
        onView={setView}
        loading={loading}
        rows={filtered}
        empty="لا يوجد موظفين"
        onRowClick={(r: any) => window.open(`/admin/employees/${r.id}`, "_blank", "noopener,noreferrer")}
        columns={[
          { key: "name", header: "الاسم", align: "right", width: "14%", render: (r: any) => (
            <div className="text-right leading-tight">
              {/* a stopped employee: «إرجاع» on the name's own line (rows have one fixed height) */}
              <div className="flex items-center gap-1.5 min-w-0">
                {!r.is_active && (
                  <button type="button" aria-label={`إرجاع ${r.name}`} title="إرجاع — يظهر في كل النظام ويستطيع الدخول" onClick={(e) => { e.stopPropagation(); restore(r); }}
                    className="shrink-0 inline-flex items-center gap-1 rounded-md border border-success/40 bg-success/10 px-1.5 py-0.5 text-xs font-bold text-success hover:bg-success/20">
                    <RotateCcw className="w-3 h-3" /> إرجاع
                  </button>
                )}
                <span className="min-w-0 truncate"><EmployeeLink id={r.id} name={r.name} /></span>
              </div>
              <div className="text-xs text-muted-foreground mt-0.5">{r.job_title}</div>
            </div>
          )},
          { key: "branch_name", header: "الفرع الأساسي", align: "right", width: "12%", render: (r: any) => (
            <div className="flex justify-start">
              <span className="inline-block px-2 py-1 rounded-md text-xs font-medium leading-snug bg-primary/10 text-primary text-right">{r.branch_name}</span>
            </div>
          )},
          { key: "allowed_branches", header: "الفروع ومستوى الصلاحية", align: "right", width: "20%", render: (r: any) => {
            if (!r.user_id) return <span className="text-xs text-muted-foreground">بدون حساب</span>;
            if (!r.allowed_branches.length) return <span className="text-xs text-warning">لا فروع — تحتاج إعداد</span>;
            const items = r.allowed_branches
              .map((b: any) => ({ name: branches.find((x) => x.id === b.branch_id)?.name, level: b.access_level }))
              .filter((x: any) => x.name);
            return (
              <div className="flex flex-col gap-1 items-start">
                {items.map((it: any, i: number) => (
                  <span
                    key={i}
                    className={`block w-full px-2 py-1 rounded-md text-[11px] font-medium leading-snug text-right ${
                      it.level === "read"
                        ? "bg-muted text-muted-foreground border border-border"
                        : "bg-success/15 text-success border border-success/30"
                    }`}
                    title={it.level === "read" ? "عرض فقط" : "إدارة كاملة"}
                  >
                    <span className="block">{it.name}</span>
                    <span className="block opacity-80">{it.level === "read" ? "عرض فقط" : "إدارة كاملة"}</span>
                  </span>
                ))}
              </div>
            );
          }},

          { key: "phone", header: "التليفون", align: "right", width: "10%", render: (r: any) => (
            <span dir="ltr" className="block text-right tabular-nums">{r.phone ?? "—"}</span>
          )},
          { key: "base_salary", header: "الراتب", align: "right", numeric: true, width: "10%", render: (r: any) => (
            payTypeOf(r) === "daily"
              ? <span className="block text-right font-bold tabular-nums">{formatEGP(Number(r.daily_wage) || 0)} <span className="text-[11px] text-muted-foreground">/ يوم</span></span>
              : <span className="block text-right font-bold tabular-nums">{formatEGP(r.base_salary)}</span>
          )},
          { key: "pay_type", header: "نوع القبض", align: "center", width: "7%", render: (r: any) => (
            <span className={`rounded px-2 py-0.5 text-xs font-bold ${payTypeOf(r) === "daily" ? "bg-info/15 text-info" : "bg-muted text-muted-foreground"}`}>{PAY_TYPE_LABEL[payTypeOf(r)]}</span>
          )},
          { key: "advance_remaining", header: "سلف متبقية", align: "right", numeric: true, width: "10%", render: (r: any) => (
            r.advance_remaining > 0
              ? <span className="block text-right text-warning font-bold tabular-nums">{formatEGP(r.advance_remaining)}</span>
              : <span className="block text-right text-muted-foreground">—</span>
          )},
          { key: "hire_date", header: "التعيين", align: "center", width: "9%", render: (r: any) => (
            <span className="tabular-nums">{formatDate(r.hire_date)}</span>
          )},
          { key: "is_active", header: "الحالة", align: "center", width: "8%", render: (r: any) => (
            <span className={`inline-flex items-center justify-center h-6 px-2.5 rounded-md text-xs font-medium ${r.is_active ? "bg-success/15 text-success" : "bg-muted text-muted-foreground"}`}>
              {r.is_active ? "نشط" : "موقوف"}
            </span>
          )},
          { key: "actions", header: "إجراءات", align: "center", width: "7%", render: (r: any) => (
            <div className="flex items-center gap-1 justify-center" onClick={(e) => e.stopPropagation()}>
              <Button variant="ghost" size="icon" title="تعديل" onClick={() => openEdit(r)}><Pencil className="w-4 h-4" /></Button>
              <Button variant="ghost" size="icon" title="حذف" onClick={() => setDeleteTarget(r)}><Trash2 className="w-4 h-4 text-destructive" /></Button>
            </div>
          )},
        ]}
      />
        </TabsContent>

        <TabsContent value="attendance" className="mt-4">
          <AllAttendance embedded />
        </TabsContent>

        <TabsContent value="monthly" className="mt-4">
          <MonthlyAttendanceReport embedded />
        </TabsContent>

        {payrollOn && (
          <TabsContent value="payroll" className="mt-4">
            <PayrollRun />
          </TabsContent>
        )}
        {payrollOn && (
          <TabsContent value="payroll-settings" className="mt-4">
            <PayrollSettingsTab />
          </TabsContent>
        )}

        {showShifts && (
          <TabsContent value="shifts" className="mt-4">
            <ShiftsHistory embedded />
          </TabsContent>
        )}


        {showPresence && (
          <TabsContent value="presence" className="mt-4">
            <Presence embedded />
          </TabsContent>
        )}
      </Tabs>


      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader className="pb-2 border-b">
            <DialogTitle className="text-lg">{editing ? "تعديل موظف" : "موظف جديد"}</DialogTitle>
            {!editing && forPartner && (
              <p className="rounded-md bg-primary/10 px-3 py-2 text-xs text-primary" data-testid="for-partner-note">
                هذا موظف وشريك جديد — بعد أن تحفظه ستعود لصفحة الشركاء تكمّل بياناته كشريك.
              </p>
            )}
          </DialogHeader>

          <div className="space-y-5 pt-2">
            {/* بيانات الموظف */}
            <section className="rounded-xl border bg-card p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-primary">
                <Users className="w-4 h-4" /> بيانات الموظف
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <FieldTitle required>الاسم</FieldTitle>
                  <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="mt-1.5" placeholder="اسم الموظف بالكامل" />
                </div>
                <div>
                  <FieldTitle required>التليفون</FieldTitle>
                  <Input dir="ltr" className="text-right" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="01xxxxxxxxx" />
                </div>
                <div>
                  <FieldTitle required>الوظيفة</FieldTitle>
                  <Select value={form.job_title} onValueChange={onPositionChange}>
                    <SelectTrigger><SelectValue placeholder="اختر الوظيفة" /></SelectTrigger>
                    <SelectContent>
                      {POSITIONS.map((p) => <SelectItem key={p.value} value={p.value}>{p.value}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <FieldTitle required>الدور (الصلاحية)</FieldTitle>
                  <Select value={form.role || "none"} onValueChange={(v) => setForm({ ...form, role: v === "none" ? "" : v })}>
                    <SelectTrigger><SelectValue placeholder="اختر الصلاحية" /></SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectLabel>الأدوار الجاهزة</SelectLabel>
                        {MANAGED_ROLES.filter((r) => !hiddenRoles.has(r) || r === form.role).map((r) => <SelectItem key={r} value={r}>{roleLabel(r)}</SelectItem>)}
                      </SelectGroup>
                      {companyRoles.length > 0 && (
                        <SelectGroup>
                          <SelectLabel>أدوار الشركة</SelectLabel>
                          {companyRoles.map((t) => <SelectItem key={t.id} value={tplRole(t.id)}>{t.name} (مبني على {roleLabel(t.base_role)})</SelectItem>)}
                        </SelectGroup>
                      )}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <FieldTitle>الرقم القومي</FieldTitle>
                  <Input dir="ltr" className="text-right" maxLength={14} value={form.national_id} onChange={(e) => setForm({ ...form, national_id: e.target.value.replace(/\D/g, "") })} placeholder="14 رقم" />
                </div>
                <div>
                  <FieldTitle>الراتب الأساسي</FieldTitle>
                  <Input type="number" value={form.base_salary} onChange={(e) => setForm({ ...form, base_salary: e.target.value })} className="mt-1.5" placeholder="0" />
                </div>
                <div className="sm:col-span-2">
                  <PayTypeFields payType={payEdit.payType} dailyWage={payEdit.dailyWage} onChange={setPayEdit} />
                </div>
                {payrollOn && payEdit.payType !== "daily" && (
                  <div className="sm:col-span-2 grid gap-3 rounded-lg border bg-muted/30 p-3 sm:grid-cols-3" data-testid="emp-payroll">
                    <div className="sm:col-span-3">
                      <CheckField id="emp-insured" checked={ins.insured} onChange={(v) => setIns({ ...ins, insured: v })} testId="emp-insured"
                        hint="تُخصم حصته من مرتبه، وتُسجَّل حصة الشركة عليها — حسب «إعدادات المرتبات»">مؤمَّن عليه في التأمينات الاجتماعية</CheckField>
                    </div>
                    {ins.insured && (
                      <div className="sm:col-span-2">
                        <FieldTitle>أجر الاشتراك التأميني</FieldTitle>
                        <Input type="number" min={0} value={ins.wage} onChange={(e) => setIns({ ...ins, wage: e.target.value })} placeholder="فارغ = الراتب الأساسي" data-testid="emp-ins-wage" />
                        <FieldHint>يُحصر بين الحد الأدنى والأقصى في الإعدادات</FieldHint>
                      </div>
                    )}
                    <div className={ins.insured ? "" : "sm:col-span-3"}>
                      <FieldTitle>البدلات الشهرية</FieldTitle>
                      <Input type="number" min={0} value={ins.allowances} onChange={(e) => setIns({ ...ins, allowances: e.target.value })} placeholder="0" data-testid="emp-allowances" />
                      <FieldHint>انتقال، وجبة… تُضاف لكل مرتب شهري</FieldHint>
                    </div>
                  </div>
                )}
                <div>
                  <FieldTitle>تاريخ التعيين</FieldTitle>
                  <Input type="date" value={form.hire_date} onChange={(e) => setForm({ ...form, hire_date: e.target.value })} className="mt-1.5" />
                </div>
              </div>
            </section>

            {/* الفروع */}
            <section className="rounded-xl border bg-card p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-primary">
                <UserCheck className="w-4 h-4" /> الفروع
              </div>
              <div>
                <FieldTitle required>الفرع الأساسي</FieldTitle>
                <Select value={form.branch_id} onValueChange={(v) => setForm({ ...form, branch_id: v })}>
                  <SelectTrigger><SelectValue placeholder="— اختر —" /></SelectTrigger>
                  <SelectContent>
                    {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              {!isSimpleRole && (
                <div className="rounded-lg border bg-muted/30 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <Label>الفروع المسموح بالدخول عليها *</Label>
                    <Button
                      type="button" variant="ghost" size="sm" className="h-7 text-xs"
                      onClick={() => setAllowedBranchIds(
                        allowedBranchIds.length === branches.length ? [] : branches.map((b) => b.id)
                      )}
                    >
                      {allowedBranchIds.length === branches.length ? "إلغاء الكل" : "اختيار كل الفروع"}
                    </Button>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-2 mt-3">
                    {branches.map((b) => {
                      const checked = allowedBranchIds.includes(b.id);
                      return (
                        <label
                          key={b.id}
                          className={`flex items-start gap-2 text-sm rounded-lg border px-3 py-2 cursor-pointer transition-colors ${checked ? "border-primary bg-primary/10" : "bg-background hover:bg-muted/60"}`}
                        >
                          <input
                            type="checkbox"
                            className="mt-0.5 shrink-0 accent-[hsl(var(--primary))]"
                            checked={checked}
                            onChange={(e) => setAllowedBranchIds(
                              e.target.checked
                                ? [...allowedBranchIds, b.id]
                                : allowedBranchIds.filter((x) => x !== b.id)
                            )}
                          />
                          <span className="leading-snug">{b.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* الدخول على النظام */}
            {!isSimpleRole ? (
              <section className="rounded-xl border bg-card p-4 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-primary">
                  <ClipboardCheck className="w-4 h-4" /> بيانات الدخول
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <FieldTitle required>البريد الإلكتروني</FieldTitle>
                    <Input type="email" name="employee-email" autoComplete="off" data-lpignore="true" data-form-type="other" dir="ltr" className="text-right" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="employee@company.com" />
                  </div>
                  <div>
                    <Label>{editing ? "كلمة المرور (اتركها فارغة دون تغيير)" : "كلمة المرور *"}</Label>
                    <div className="relative mt-1.5">
                      <Input type={showPwd ? "text" : "password"} name="employee-new-password" autoComplete="new-password" data-lpignore="true" data-form-type="other" dir="ltr" className="text-right pl-10" value={form.login_password} onChange={(e) => setForm({ ...form, login_password: e.target.value })} placeholder="8 أحرف على الأقل، منها حرف ورقم" />
                      <button type="button" tabIndex={-1} onClick={() => setShowPwd((v) => !v)}
                        className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                        {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-1">
                      {editing
                        ? "كلمة المرور القديمة مشفّرة ولا يمكن عرضها — إذا نسيها الموظف فاكتب كلمة جديدة هنا واضغط على العين لتراها قبل الحفظ."
                        : "اضغط على العين لأن ترى الكلمة التي كتبتها قبل الحفظ."}
                    </p>
                  </div>
                </div>
              </section>
            ) : (
              <div className="text-xs text-muted-foreground bg-muted/40 rounded-lg p-3">
                {form.role === "worker" ? "العمال" : "السواقين"} لا يدخلون على النظام — يتابعهم المحاسب أو أمين المخزن.
              </div>
            )}

            {/* الشيفت */}
            <section className="rounded-xl border bg-card p-4">
              <ShiftEditor value={shift} onChange={setShift} />
            </section>

            {editing && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="accent-[hsl(var(--primary))]" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
                موظف نشط
              </label>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>إلغاء</Button>
            <Button onClick={submit} disabled={saving}>{saving ? "جاري الحفظ..." : editing ? "حفظ" : "إضافة"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>حذف الموظف "{deleteTarget?.name}"؟</AlertDialogTitle>
            <AlertDialogDescription>
              لن يُسمح بالحذف إذا كان للموظف طلبات سلف معلّقة. الأفضل إيقاف تنشيطه بدلاً من الحذف للحفاظ على سجل الرواتب.
              <br /><b className="text-destructive">هذا الإجراء لا يمكن التراجع عنه.</b>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>إلغاء</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={deleting}
              onClick={confirmDelete}
            >
              {deleting ? "جاري الحذف..." : "نعم، احذف"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminLayout>
  );
}
