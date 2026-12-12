import { PayrollRun } from "@/components/payroll/PayrollRun";
import { usePayrollAvailable } from "@/lib/payroll";
import { FieldTitle } from "@/components/forms/Field";
import { useEffect, useMemo, useState } from "react";
import { PermGate } from "@/components/ProtectedRoute";
import { autoButtons } from "@/contexts/PermCustomize";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { useNavigate, useParams } from "react-router-dom";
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
import { Plus, ArrowRight, Eye, EyeOff, FileSpreadsheet, Users, Clock, HandCoins, KeyRound, Banknote } from "lucide-react";
import { BulkLoginsDialog } from "@/components/BulkLoginsDialog";
import { ExcelImportDialog } from "@/components/ExcelImportDialog";
import { ShiftEditor, ShiftValue, emptyShift } from "@/components/ShiftEditor";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import Attendance from "./Attendance";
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
  useRealtimeRefresh(["employees", "advances", "advance_requests", "salaries"], load);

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

      <Tabs defaultValue="list">
        <TabsList>
          <TabsTrigger value="list" className="gap-2"><Users className="w-4 h-4 shrink-0" /> قائمة الموظفين</TabsTrigger>
          <TabsTrigger value="attendance" className="gap-2 whitespace-nowrap" title="الحضور والانصراف"><Clock className="w-4 h-4 shrink-0" /> الحضور والانصراف</TabsTrigger>
          <TabsTrigger value="advances" className="gap-2"><HandCoins className="w-4 h-4 shrink-0" /> طلبات السلف</TabsTrigger>
          {payrollOn && <TabsTrigger value="payroll" className="gap-2"><Banknote className="w-4 h-4 shrink-0" /> مسير الشهر</TabsTrigger>}
        </TabsList>

        <TabsContent value="list" className="mt-4">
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
        </TabsContent>

        <TabsContent value="attendance" className="mt-4">
          <Attendance embedded />
        </TabsContent>

        <TabsContent value="advances" className="mt-4">
          <AdvanceRequests embedded />
        </TabsContent>
        {payrollOn && branchId && (
          <TabsContent value="payroll" className="mt-4">
            <PayrollRun branchId={branchId} />
          </TabsContent>
        )}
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
