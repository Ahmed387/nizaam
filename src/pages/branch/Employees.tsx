import { PayrollRun } from "@/components/payroll/PayrollRun";
import { usePayrollAvailable } from "@/lib/payroll";
import { FieldTitle } from "@/components/forms/Field";
import { useEffect, useMemo, useState } from "react";
import { PermGate } from "@/components/ProtectedRoute";
import { autoButtons } from "@/contexts/PermCustomize";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { BranchLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { DataTable } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { formatEGP, formatDate } from "@/lib/format";
import { toast } from "sonner";
import { edgeErrorMessage } from "@/lib/edgeError";
import { Plus, ArrowRight, Eye, EyeOff, FileSpreadsheet, Users, Clock, HandCoins, KeyRound, Banknote, UserCheck, UserX } from "lucide-react";
import { StatCard } from "@/components/StatCard";
import { AttendanceBoard } from "@/components/attendance/AttendanceBoard";
import { AttendanceSheet } from "@/components/attendance/AttendanceSheet";
import { DailyPendingList } from "@/components/payroll/DailyWages";
import { JumpChips } from "@/components/layout/JumpChips";
import { useCanManageAttendance } from "./Attendance";
import { BulkLoginsDialog } from "@/components/BulkLoginsDialog";
import { ExcelImportDialog } from "@/components/ExcelImportDialog";
import { ShiftEditor, ShiftValue, emptyShift } from "@/components/ShiftEditor";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import Attendance from "./Attendance";
import { employeesTabOf, EMP_TAB_KEY, advanceText, type EmpTab } from "@/lib/employeesPage";
import AdvanceRequests from "./AdvanceRequests";
import { cairoTodayDay } from "@/lib/cairoDate";
import { EmployeeLink } from "@/components/employees/EmployeeLink";
import { PayTypeFields } from "@/components/payroll/DailyWages";
import { PAY_TYPE_LABEL, filterByPayType, payTypeOf, payTypePatch, payTypeProblem, type PayType } from "@/lib/payType";


const POSITIONS = [
  { value: "كاشير", role: "cashier" as const },
  { value: "مدير فرع", role: "branch_manager" as const },
  { value: "أمين مخزن", role: "warehouse" as const },
  { value: "محاسب", role: "accountant" as const },
  { value: "ملاحظ (حضور وانصراف)", role: "supervisor" as const },
  { value: "عامل", role: "worker" as const },
  { value: "سواق", role: "driver" as const },
];

export default function Employees() {
  const { id: branchId } = useParams<{ id: string }>();
  const nav = useNavigate();
  const { tenant, isAdmin, isOwner, hasRole, canInBranch } = useAuth();
  // 0378: «مسير الشهر» for whoever pays salaries in this branch (the server checks the same roles + the switch)
  const payrollOn = usePayrollAvailable((isAdmin || isOwner || hasRole("branch_manager") || hasRole("accountant")) && canInBranch("salaries.create", branchId));
  // 0264: «الموظفين ← يضيف» in this branch; anyone but the owner / admin adds only regular roles (the server checks the same)
  const limitedRoles = !isAdmin;
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [showPwd, setShowPwd] = useState(false);
  const [form, setForm] = useState({
    name: "",
    job_title: "",
    email: "",
    phone: "",
    national_id: "",
    address: "",
    base_salary: "",
    login_password: "",
    role: "cashier",
    hire_date: cairoTodayDay(),
  });
  const [shift, setShift] = useState<ShiftValue>(emptyShift());
  const [payEdit, setPayEdit] = useState<{ payType: PayType; dailyWage: string }>({ payType: "monthly", dailyWage: "" });
  const [payFilter, setPayFilter] = useState<"all" | PayType>("all");
  const shownRows = useMemo(() => filterByPayType(rows, payFilter === "all" ? null : payFilter), [rows, payFilter]);

  // Workers & Drivers don't need system access — minimal form
  const isSimpleRole = form.role === "worker" || form.role === "driver";

  const load = async () => {
    setLoading(true);
    const { data } = await supabase
      .from("employees")
      .select("*")
      .eq("branch_id", branchId)
      .eq("is_active", true) // stopped employees only under «الموقوفين» in the company employees page (owner 2026-12-03)
      .order("created_at", { ascending: false });
    setRows(data ?? []);
    setLoading(false);
  };
  useEffect(() => { load(); }, [branchId]);

  // owner 2026-12-13: ONE employees page — five cards, two tabs, and an «السلف» column
  const today = cairoTodayDay();
  const [facts, setFacts] = useState<{ todayAtt: any[]; absentMonth: number; requests: any[]; owed: Record<string, number>; paid: any[] }>({ todayAtt: [], absentMonth: 0, requests: [], owed: {}, paid: [] });
  const loadFacts = async () => {
    if (!branchId) return;
    const month = today.slice(0, 7);
    const [{ data: t }, { data: m }, { data: r }, { data: emps }] = await Promise.all([
      supabase.from("attendance").select("employee_id,status").eq("branch_id", branchId).eq("date", today),
      supabase.from("attendance").select("id").eq("branch_id", branchId).eq("status", "absent").gte("date", `${month}-01`).lte("date", today),
      supabase.from("advance_requests").select("id,employee_id,amount,status").eq("branch_id", branchId).in("status", ["pending_admin", "approved_pending_funds"]),
      supabase.from("employees").select("id").eq("branch_id", branchId).eq("is_active", true),
    ]);
    const ids = (emps ?? []).map((e: any) => e.id);
    let owed: Record<string, number> = {}, paid: any[] = [];
    if (ids.length) {
      const [{ data: a }, { data: sal }] = await Promise.all([
        supabase.from("advances").select("employee_id,remaining,status").in("employee_id", ids).gt("remaining", 0),
        (supabase.from("salaries") as any).select("employee_id,net_salary").eq("month", month).eq("status", "active").in("employee_id", ids),
      ]);
      for (const x of (a ?? []) as any[]) if (x.status !== "cancelled") owed[x.employee_id] = (owed[x.employee_id] ?? 0) + (Number(x.remaining) || 0);
      paid = sal ?? [];
    }
    setFacts({ todayAtt: t ?? [], absentMonth: (m ?? []).length, requests: r ?? [], owed, paid });
  };
  useEffect(() => { loadFacts(); }, [branchId]); // eslint-disable-line react-hooks/exhaustive-deps
  useRealtimeRefresh(["employees", "advances", "advance_requests", "salaries"], () => { load(); loadFacts(); });
  useRealtimeRefresh(["attendance"], loadFacts);

  const [params, setParams] = useSearchParams();
  const tab: EmpTab = employeesTabOf(params.get("tab"), (() => { try { return localStorage.getItem(EMP_TAB_KEY); } catch { return null; } })());
  const setTab = (t: string) => {
    try { localStorage.setItem(EMP_TAB_KEY, t); } catch { /* private mode */ }
    const n = new URLSearchParams(params); n.set("tab", t); setParams(n, { replace: true });
  };
  const go = (t: EmpTab, id?: string) => {
    setTab(t);
    if (id) setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
  };
  const canManage = useCanManageAttendance(branchId);
  const canPay = isAdmin || canInBranch("salaries.create", branchId);
  const monthly = rows.filter((r) => payTypeOf(r) !== "daily");
  const presentToday = facts.todayAtt.filter((a) => ["present", "late", "half_day", "hourly"].includes(a.status)).length;
  const reqByEmp = useMemo(() => { const m: Record<string, any[]> = {}; for (const r of facts.requests) (m[r.employee_id] ??= []).push(r); return m; }, [facts.requests]);
  const paidTotal = facts.paid.reduce((t, x) => t + (Number(x.net_salary) || 0), 0);
  const hasDaily = rows.some((r) => payTypeOf(r) === "daily");

  const submit = async () => {
    if (!form.name || !form.job_title || !form.phone) {
      return toast.error("الاسم والتليفون والوظيفة مطلوبة");
    }
    const payErr = payTypeProblem(payEdit.payType, payEdit.dailyWage);
    if (payErr) return toast.error(payErr);
    if (!isSimpleRole) {
      if (!form.email) return toast.error("البريد الإلكتروني مطلوب");
      if (!form.login_password || form.login_password.length < 8 || !/[A-Za-z]/.test(form.login_password) || !/[0-9]/.test(form.login_password)) {
        return toast.error("كلمة المرور يجب أن تكون 8 أحرف على الأقل وتحتوي على حرف ورقم");
      }
    }

    const { data, error } = await supabase.functions.invoke("admin-create-employee", {
      body: {
        name: form.name.trim(),
        job_title: form.job_title,
        phone: form.phone.trim(),
        national_id: form.national_id.trim() || null,
        base_salary: Number(form.base_salary) || 0,
        hire_date: form.hire_date,
        branch_id: branchId,
        allowed_branch_ids: branchId ? [branchId] : [],
        role: form.role,
        is_active: true,
        has_system_access: !isSimpleRole,
        email: isSimpleRole ? null : form.email.trim().toLowerCase(),
        password: isSimpleRole ? null : form.login_password,
        work_start: shift.work_start,
        work_end: shift.work_end,
        work_days: shift.work_days,
        late_grace_minutes: shift.late_grace_minutes,
      },
    });
    if (error || (data as any)?.error) {
      return toast.error((await edgeErrorMessage(error, data)) ?? "فشل إضافة الموظف");
    }
    const newId = (data as any)?.employee_id;
    if (newId) {
      const { error: ptErr } = await supabase.from("employees").update(payTypePatch(payEdit.payType, payEdit.dailyWage) as any).eq("id", newId);
      if (ptErr) toast.error(`تمت إضافة الموظف، لكن نوع القبض لم يُحفظ: ${ptErr.message}`);
    }
    setPayEdit({ payType: "monthly", dailyWage: "" });
    toast.success(isSimpleRole ? "تمت الإضافة" : "تمت إضافة الموظف — يستطيع الآن تسجيل الدخول");


    setOpen(false);
    setForm({
      name: "", job_title: "", email: "", phone: "", national_id: "", address: "",
      base_salary: "", login_password: "", role: "cashier",
      hire_date: cairoTodayDay(),
    });
    setShift(emptyShift());
    load();
  };

  const onPositionChange = (val: string) => {
    const pos = POSITIONS.find((p) => p.value === val);
    setForm({ ...form, job_title: val, role: pos?.role ?? form.role });
  };

  return (
    <BranchLayout>
      <PageHeader title="الموظفين" subtitle={`${rows.length} موظف`} />

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" data-testid="emp-cards">
        <StatCard label="الموظفين" value={rows.length} icon={<Users />} accent="primary" className="cursor-pointer" onClick={() => go("team", "emp-list")}
          hint={`${monthly.length} شهري · ${rows.length - monthly.length} يومية`}
          metricHint={{ meaning: "الموظفين النشطين في الفرع", source: "ملفات الموظفين", formula: "عدد الموظفين النشطين (لا يُحتسب الموقوفون)" }} />
        <StatCard label="الحاضرون اليوم" value={`${presentToday} من ${rows.length}`} icon={<UserCheck />} accent="success" className="cursor-pointer" onClick={() => go("attendance", "att-board")}
          hint={rows.length - facts.todayAtt.length > 0 ? `${rows.length - facts.todayAtt.length} غير مسجّل` : "الجميع مسجَّل"}
          metricHint={{ meaning: "من سُجّل حضورهم اليوم", source: "سجل الحضور", formula: "حضر + متأخر + نصف يوم + بالساعة" }} />
        <StatCard label="غياب الشهر" value={`${facts.absentMonth} يوم`} icon={<UserX />} accent="destructive" className="cursor-pointer" onClick={() => go("attendance", "att-sheet")}
          metricHint={{ meaning: "أيام الغياب المسجلة من أول الشهر", source: "سجل الحضور", formula: "عدد أيام «غاب» لكل الموظفين من أول الشهر حتى اليوم" }} />
        <StatCard label="طلبات سلف منتظرة" value={facts.requests.length} icon={<HandCoins />} accent="warning" className="cursor-pointer" onClick={() => go("team", "emp-adv")}
          hint={facts.requests.length ? formatEGP(facts.requests.reduce((t, r) => t + (Number(r.amount) || 0), 0)) : "لا توجد طلبات"}
          metricHint={{ meaning: "طلبات السلف التي تنتظر الموافقة أو الصرف", source: "طلبات السلف", formula: "عدد الطلبات «بانتظار المدير العام» + «معتمدة في انتظار الصرف»" }} />
        <StatCard label="مرتبات الشهر" value={formatEGP(paidTotal)} icon={<Banknote />} accent="primary" className="cursor-pointer" onClick={() => go("team", "emp-pay")}
          hint={`صُرف لـ ${facts.paid.length} من ${monthly.length}`}
          metricHint={{ meaning: "ما صُرف من مرتبات هذا الشهر", source: "المرتبات المصروفة", formula: "مجموع صافي المرتبات المصروفة (غير الملغاة) للشهر" }} />
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="team" className="gap-2"><Users className="w-4 h-4 shrink-0" /> الموظفين والسلف والمرتبات
            {facts.requests.length > 0 && <span className="rounded-full bg-destructive px-1.5 text-[11px] font-bold text-destructive-foreground" data-testid="emp-tab-badge">{facts.requests.length}</span>}</TabsTrigger>
          <TabsTrigger value="attendance" className="gap-2 whitespace-nowrap"><Clock className="w-4 h-4 shrink-0" /> الحضور والانصراف</TabsTrigger>
        </TabsList>

        <TabsContent value="team" className="mt-0">
          <JumpChips items={[{ id: "emp-list", label: "الموظفين" }, { id: "emp-adv", label: `طلبات السلف${facts.requests.length ? ` (${facts.requests.length})` : ""}` },
            { id: "emp-pay", label: payrollOn ? "مسير الشهر" : "مرتبات الشهر" }, ...(payrollOn && hasDaily ? [{ id: "emp-daily", label: "اليوميات المنتظرة" }] : [])]} />
          <section id="emp-list" className="scroll-mt-20">
          {autoButtons(<div className="flex gap-2 flex-wrap justify-end mb-3">
            <PermGate perm="employees.create" branch={branchId}><Button variant="outline" onClick={() => setImportOpen(true)}><FileSpreadsheet className="w-4 h-4 ml-1" /> استيراد Excel</Button></PermGate>
            {isAdmin && <Button variant="outline" onClick={() => setBulkOpen(true)}><KeyRound className="w-4 h-4 ml-1" /> إنشاء حسابات دخول جماعية</Button>}
            <PermGate perm="employees.create" branch={branchId}><Button onClick={() => setOpen(true)} className="gap-2"><Plus className="w-4 h-4" /> إضافة موظف</Button></PermGate>
          </div>)}
          <div className="flex justify-end mb-2">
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
            loading={loading}
            rows={shownRows}
            onRowClick={(r: any) => nav(`/admin/employees/${r.id}`)}
            empty="لا يوجد موظفين"
            columns={[
              { key: "name", header: "الاسم", align: "center", render: (r: any) => <EmployeeLink id={r.id} name={r.name} /> },
              { key: "job_title", header: "الوظيفة", align: "center" },
              { key: "email", header: "البريد الإلكتروني", align: "center", render: (r: any) => <span dir="ltr" className="text-xs">{r.email ?? "—"}</span> },
              { key: "phone", header: "التليفون", align: "center", render: (r: any) => <span dir="ltr">{r.phone ?? "—"}</span> },
              { key: "base_salary", header: "الراتب", align: "center", numeric: true, render: (r: any) => payTypeOf(r) === "daily" ? `${formatEGP(Number(r.daily_wage) || 0)} / يوم` : formatEGP(r.base_salary) },
              { key: "pay_type", header: "نوع القبض", align: "center", render: (r: any) => (
                <span className={`rounded px-2 py-0.5 text-xs font-bold ${payTypeOf(r) === "daily" ? "bg-info/15 text-info" : "bg-muted text-muted-foreground"}`}>{PAY_TYPE_LABEL[payTypeOf(r)]}</span>) },
              { key: "hire_date", header: "تاريخ التعيين", align: "center", render: (r: any) => formatDate(r.hire_date) },
              { key: "advances", header: "السلف", align: "center", width: "9rem", render: (r: any) => {
                  const t = advanceText(reqByEmp[r.id] ?? [], facts.owed[r.id] ?? 0, (n) => n.toLocaleString("en-US", { maximumFractionDigits: 2 }));
                  return t ? <div className="leading-tight" title={`${t.main}${t.sub ? ` — ${t.sub}` : ""} ج.م`} data-testid={`emp-adv-${r.id}`}><b className={t.tone === "warning" ? "text-warning" : "text-foreground"}>{t.main}</b>{t.sub && <div className="text-[11px] text-muted-foreground">{t.sub}</div>}</div>
                    : <span className="text-muted-foreground">—</span>; } },
              {
                key: "is_active", header: "الحالة", align: "center",
                render: (r: any) => <span className={r.is_active ? "text-success font-semibold" : "text-muted-foreground"}>{r.is_active ? "نشط" : "موقوف"}</span>,
              },
              {
                key: "actions", header: "إجراءات", align: "center", width: "6rem",
                render: (r: any) => (
                  <Button
                    size="icon" variant="ghost" className="h-8 w-8 mx-auto"
                    title="فتح ملف الموظف"
                    onClick={(e) => { e.stopPropagation(); nav(`/admin/employees/${r.id}`); }}
                  >
                    <ArrowRight className="w-4 h-4" />
                  </Button>
                ),
              },
            ]}
          />
          </section>
          <section id="emp-adv" className="scroll-mt-20 mt-6 card-elevated p-4">
            <div className="mb-3 text-lg font-extrabold">طلبات السلف</div>
            <AdvanceRequests embedded />
          </section>
          <section id="emp-pay" className="scroll-mt-20 mt-6">
            {payrollOn && branchId ? <div className="card-elevated p-4"><div className="mb-3 text-lg font-extrabold">مسير الشهر</div><PayrollRun branchId={branchId} /></div>
              : branchId && <AttendanceBoard branchId={branchId} section="pay" canEdit={(e) => canManage(e.role)} />}
          </section>
          {payrollOn && hasDaily && branchId && (
            <section id="emp-daily" className="scroll-mt-20 mt-6 card-elevated p-4" data-testid="daily-pending-card">
              <div className="font-extrabold mb-1">اليوميات المنتظرة</div>
              <div className="text-xs text-muted-foreground mb-3">يقبض الموظفون اليوميون أجرهم في نهاية كل يوم عن الأيام التي حضروها (لا تُحتسب الإجازة ولا يوم الإجازة الأسبوعية إلا إذا حدّدت «يُحتسب يوم عمل إضافي»). واليوم الذي لم يُسجَّل حضوره يبقى معلّقاً ولا يُصرف.</div>
              <DailyPendingList branchId={branchId} canPay={canPay} />
            </section>
          )}
        </TabsContent>

        <TabsContent value="attendance" className="mt-0">
          <JumpChips items={[{ id: "att-board", label: "حضور اليوم والتقويم" }, { id: "att-sheet", label: "كشف الحضور" }, { id: "att-log", label: "سجل الدخول والانصراف" }]} />
          {branchId && <>
            <section id="att-board" className="scroll-mt-20"><AttendanceBoard branchId={branchId} section="calendar" canEdit={(e) => canManage(e.role)} /></section>
            <section id="att-sheet" className="scroll-mt-20 mt-6"><AttendanceSheet branchId={branchId} /></section>
            <section id="att-log" className="scroll-mt-20 mt-6 card-elevated p-4">
              <div className="mb-3 text-lg font-extrabold">سجل الدخول والانصراف</div>
              <Attendance embedded clockOnly />
            </section>
          </>}
        </TabsContent>
      </Tabs>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>موظف جديد</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div>
              <FieldTitle required>الاسم</FieldTitle>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="mt-1.5" />
            </div>
            <div>
              <FieldTitle required>الوظيفة</FieldTitle>
              <Select value={form.job_title} onValueChange={onPositionChange}>
                <SelectTrigger><SelectValue placeholder="اختر الوظيفة" /></SelectTrigger>
                <SelectContent>
                  {POSITIONS.map((p) => (
                    <SelectItem key={p.value} value={p.value}>{p.value}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {!isSimpleRole && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <FieldTitle required>البريد الإلكتروني</FieldTitle>
                  <Input dir="ltr" type="email" name="employee-email" autoComplete="off" data-lpignore="true" data-form-type="other" className="text-right" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                </div>
                <div>
                  <FieldTitle required>التليفون</FieldTitle>
                  <Input dir="ltr" className="text-right" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                </div>
              </div>
            )}
            {isSimpleRole && (
              <div>
                <FieldTitle required>التليفون</FieldTitle>
                <Input dir="ltr" className="text-right" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </div>
            )}
            <div>
              <FieldTitle>رقم البطاقة</FieldTitle>
              <Input dir="ltr" className="text-right" value={form.national_id} onChange={(e) => setForm({ ...form, national_id: e.target.value })} />
            </div>
            {!isSimpleRole && (
              <div>
                <FieldTitle>العنوان</FieldTitle>
                <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="mt-1.5" />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldTitle>الراتب الأساسي</FieldTitle>
                <Input type="number" value={form.base_salary} onChange={(e) => setForm({ ...form, base_salary: e.target.value })} className="mt-1.5" />
              </div>
              <div>
                <FieldTitle>تاريخ التعيين</FieldTitle>
                <Input type="date" value={form.hire_date} onChange={(e) => setForm({ ...form, hire_date: e.target.value })} className="mt-1.5" />
              </div>
            </div>
            <PayTypeFields payType={payEdit.payType} dailyWage={payEdit.dailyWage} onChange={setPayEdit} />
            <ShiftEditor value={shift} onChange={setShift} />
            {!isSimpleRole && (
              <>
                <div>
                  <FieldTitle required>الصلاحية</FieldTitle>
                  <Select value={form.role} onValueChange={(v) => setForm({ ...form, role: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="cashier">كاشير</SelectItem>
                      {!limitedRoles && <SelectItem value="branch_manager">مدير فرع</SelectItem>}
                      <SelectItem value="warehouse">أمين مخزن</SelectItem>
                      {!limitedRoles && <SelectItem value="accountant">محاسب</SelectItem>}
                      <SelectItem value="supervisor">ملاحظ</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>كلمة مرور الدخول *</Label>
                  <div className="relative mt-1.5">
                    <Input
                      type={showPwd ? "text" : "password"}
                      name="employee-new-password"
                      autoComplete="new-password"
                      data-lpignore="true"
                      data-form-type="other"
                      value={form.login_password}
                      onChange={(e) => setForm({ ...form, login_password: e.target.value })}
                      className="pl-10"
                      placeholder="8 أحرف على الأقل، منها حرف ورقم"
                    />
                    <button type="button" onClick={() => setShowPwd((v) => !v)}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">
                      {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">سيستخدمها الموظف عند أول دخول مع بياناته</p>
                </div>
              </>
            )}
            {isSimpleRole && (
              <p className="text-xs text-info bg-info/10 p-2 rounded">
                {form.role === "worker" ? "العمال" : "السواقين"} لا يدخلون على النظام — يتابعهم المحاسب أو أمين المخزن.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>إلغاء</Button>
            <Button onClick={submit}>إضافة الموظف</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <BulkLoginsDialog open={bulkOpen} onOpenChange={setBulkOpen} branchId={branchId} onDone={load} />

      <ExcelImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        title="استيراد موظفين من Excel"
        templateName="employees-template"
        columns={[
          { key: "name", header: "الاسم", required: true },
          { key: "job_title", header: "الوظيفة", required: true },
          { key: "role", header: "الدور (cashier/branch_manager/warehouse/accountant)" },
          { key: "phone", header: "التليفون" },
          { key: "base_salary", header: "الراتب الأساسي", type: "number" },
          { key: "hire_date", header: "تاريخ التعيين", type: "date" },
        ]}
        sampleRow={{ name: "أحمد محمد", job_title: "كاشير", role: "cashier", phone: "01000000000", base_salary: 5000, hire_date: cairoTodayDay() }}
        onImport={async (importRows) => {
          let inserted = 0;
          for (const r of importRows) {
            const { error } = await supabase.from("employees").insert({
              branch_id: branchId!, tenant_id: tenant?.id ?? null,
              name: r.name, job_title: r.job_title,
              role: r.role || null, phone: r.phone || null,
              base_salary: r.base_salary ?? 0,
              hire_date: r.hire_date ?? cairoTodayDay(),
            });
            if (!error) inserted++;
          }
          load();
          return { inserted };
        }}
      />
    </BranchLayout>
  );
}
