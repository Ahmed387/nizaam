import { useEffect, useMemo, useState } from "react";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { useNavigate, useParams } from "react-router-dom";
import { BranchLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { DataTable } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { formatDate } from "@/lib/format";
import { toast } from "sonner";
import { Plus, LogIn, LogOut, ArrowRight, Zap, CalendarOff } from "lucide-react";
import { fetchSchedules, fetchClosures, offDayReason, countWorkingDays } from "@/lib/branchSchedule";

import { computeLate, isWorkDay } from "@/components/ShiftEditor";
import { workedMinutes, formatHours, sumWorkedMinutes } from "@/lib/attendanceHours";
import { cairoTodayDay } from "@/lib/cairoDate";
import { AttendanceBoard } from "@/components/attendance/AttendanceBoard";
import { complianceOf } from "@/lib/attendanceSheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmployeeLink } from "@/components/employees/EmployeeLink";
import { FormShell, ShellField } from "@/components/forms/FormShell";
import { ClipboardEdit } from "lucide-react";
import { amPm, defaultTimes, hhmm, isoToHhmm, spanText, timedPatch, timesToIso, type TimedKind } from "@/lib/attendanceTimes";
import { lateMinutesOf } from "@/lib/attendanceSheet";

const STATUS = {
  present: "حاضر",
  late: "متأخر",
  absent: "غائب",
  leave: "إجازة",
  half_day: "نص يوم",
  hourly: "بالساعة",
};

/** `clockOnly` (owner 2026-12-13): only «سجل الدخول والانصراف» — the employees page shows the calendar and the sheet itself. */
/** Who may mark whom — the same rule as the server (`can_manage_attendance_for`), AND «الحضور ← يضيف / يعدل» in this
 *  branch (0264: the switch decides; the server checks both). Shared with the employees page (2026-12-13). */
export function useCanManageAttendance(branchId: string | undefined) {
  const { roles, isAdmin, canInBranch } = useAuth();
  const attSwitch = canInBranch("attendance.create", branchId) || canInBranch("attendance.update", branchId);
  return (targetRole: string | null) => {
    if (!attSwitch) return false;
    if (isAdmin || roles.includes("super_admin") || roles.includes("owner") || roles.includes("supervisor")) return true;
    if (!targetRole || ["worker", "driver"].includes(targetRole)) {
      return roles.includes("accountant") || roles.includes("warehouse") || roles.includes("branch_manager");
    }
    if (targetRole === "cashier") return roles.includes("branch_manager");
    return false;
  };
}

export default function Attendance({ embedded = false, clockOnly = false }: { embedded?: boolean; clockOnly?: boolean } = {}) {
  const { id: branchId } = useParams<{ id: string }>();
  const { tenant, user, roles, isAdmin, canInBranch } = useAuth();
  // owner 2026-12-13: one employees page — «الحضور» of the menu opens its «الحضور والانصراف» tab for whoever may see that page
  const nav = useNavigate();
  const toEmployees = !embedded && !clockOnly && !!branchId && canInBranch("employees.view", branchId);
  useEffect(() => { if (toEmployees) nav(`/branch/${branchId}/employees?tab=attendance`, { replace: true }); }, [toEmployees, branchId, nav]);

  const canManageRole = useCanManageAttendance(branchId);
  const [date, setDate] = useState(cairoTodayDay());
  const [employees, setEmployees] = useState<any[]>([]);
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ employee_id: "", status: "present", notes: "", from: "", to: "" });

  const [presence, setPresence] = useState<Record<string, { last_login_at: string | null; last_seen_at: string }>>({});
  const [branchOff, setBranchOff] = useState<string | null>(null);
  const [monthWorkingDays, setMonthWorkingDays] = useState(0);
  const [monthAtt, setMonthAtt] = useState<any[]>([]);
  const [sched, setSched] = useState<{ s?: any; c: any[] } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!branchId) return;
      const [schedules, closures] = await Promise.all([fetchSchedules(), fetchClosures(branchId)]);
      if (cancelled) return;
      setBranchOff(offDayReason(schedules[branchId], closures, date));
      setSched({ s: schedules[branchId], c: closures });
      // Compliance is measured over actual working days of the selected month only
      const monthStart = date.slice(0, 8) + "01";
      const monthEnd = date;
      setMonthWorkingDays(countWorkingDays(schedules[branchId], closures, monthStart, monthEnd));
      const { data: mAtt } = await supabase
        .from("attendance").select("employee_id,status,date,hours,check_in,check_out")
        .eq("branch_id", branchId).gte("date", monthStart).lte("date", monthEnd);
      if (!cancelled) setMonthAtt(mAtt ?? []);
    })();
    return () => { cancelled = true; };
  }, [branchId, date]);



  const load = async () => {
    setLoading(true);
    const [{ data: emps }, { data: att }] = await Promise.all([
      supabase.from("employees").select("id,name,job_title,role,user_id,has_system_access,work_start,work_end,work_days,late_grace_minutes").eq("branch_id", branchId).eq("is_active", true).order("name"),
      supabase.from("attendance").select("*").eq("branch_id", branchId).eq("date", date).order("created_at"),
    ]);
    setEmployees(emps ?? []);
    setRows(att ?? []);
    const uids = (emps ?? []).map((e: any) => e.user_id).filter(Boolean);
    if (uids.length) {
      const { data: pres } = await supabase
        .from("user_presence" as any)
        .select("user_id, last_login_at, last_seen_at")
        .in("user_id", uids);
      const m: Record<string, any> = {};
      (pres ?? []).forEach((p: any) => { m[p.user_id] = p; });
      setPresence(m);
    } else setPresence({});
    setLoading(false);
  };
  useEffect(() => { load(); }, [branchId, date]);
  useRealtimeRefresh(["attendance", "employees", "user_presence"], load);

  const fmtTime = (iso?: string | null) => iso ? new Date(iso).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" }) : "—";
  const isToday = (iso?: string | null) => iso ? new Date(iso).toISOString().slice(0, 10) === date : false;

  const byEmployee = useMemo(() => {
    const m = new Map<string, any>();
    rows.forEach((r) => m.set(r.employee_id, r));
    return m;
  }, [rows]);

  // «الالتزام» on the same rule as «كشف الحضور» (owner 2026-12-13): the employee's own work days (his weekly day off and the
  // branch's closed days left out), month start → the chosen day; حضر / متأخر / بالساعة = 1, نص يوم = ½
  const complianceByEmployee = useMemo(() => {
    const m: Record<string, ReturnType<typeof complianceOf>> = {};
    const off = (d: string) => offDayReason(sched?.s, sched?.c ?? [], d);
    for (const e of employees) m[e.id] = complianceOf(e, monthAtt, date, off);
    return m;
  }, [monthAtt, employees, date, sched]);

  // the month's hours = the same count as «كشف الحضور» (worked days only; a day over 16 h = a forgotten check-out = a normal day)
  const monthMinutesByEmployee = useMemo(() => {
    const m: Record<string, number> = {};
    for (const e of employees) m[e.id] = complianceByEmployee[e.id]?.minutes ?? 0;
    return m;
  }, [employees, complianceByEmployee]);


  const upsert = async (employeeId: string, patch: any) => {
    const emp = employees.find((e) => e.id === employeeId);
    if (!emp) return;
    const existing = byEmployee.get(employeeId);
    if (existing) {
      const { error } = await supabase.from("attendance").update(patch).eq("id", existing.id);
      if (error) return toast.error(error.message);
    } else {
      const { error } = await supabase.from("attendance").insert({
        branch_id: branchId!,
        tenant_id: tenant?.id ?? null,
        employee_id: employeeId,
        employee_name: emp.name,
        date,
        created_by: user?.id ?? null,
        ...patch,
      });
      if (error) return toast.error(error.message);
    }
    load();
  };

  const checkIn = (employeeId: string) => {
    const emp = employees.find((e) => e.id === employeeId);
    const now = new Date().toISOString();
    const status = computeLate(now, emp) ?? "present";
    return upsert(employeeId, { check_in: now, status });
  };
  const checkOut = (employeeId: string) => upsert(employeeId, { check_out: new Date().toISOString() });

  // owner 2026-12-13: «تسجيل حالة يدوي» carries «من … إلى …» like «حضور اليوم» — from his schedule, late by itself
  const timed = form.status === "present" || form.status === "half_day" || form.status === "hourly";
  const pickManual = (employee_id: string, status: string) => {
    const emp = employees.find((e) => e.id === employee_id);
    const ex = byEmployee.get(employee_id);
    if (!emp || !["present", "half_day", "hourly"].includes(status)) { setForm((f) => ({ ...f, employee_id, status, from: "", to: "" })); return; }
    const t = defaultTimes(emp, status as TimedKind, isoToHhmm(ex?.check_in), status === "present" ? isoToHhmm(ex?.check_out) : null, Number(ex?.hours) || 4);
    setForm((f) => ({ ...f, employee_id, status, from: t.from, to: t.to }));
  };
  const manualEmp = employees.find((e) => e.id === form.employee_id);
  const manualLate = timed && manualEmp && hhmm(form.from) ? lateMinutesOf(timesToIso(date, form.from, form.from).check_in, manualEmp) : 0;
  const manualProblem = !form.employee_id ? "اختر الموظف"
    : timed && !hhmm(form.from) ? "اكتب وقت الحضور"
    : form.status === "hourly" && !hhmm(form.to) ? "اكتب وقت الانصراف"
    : date > cairoTodayDay() ? "لا يمكن تسجيل حضور ليوم لم يأتِ بعد" : null;
  const submitManual = async () => {
    if (manualProblem || !manualEmp) return toast.error(manualProblem ?? "اختر الموظف");
    let patch: any;
    if (timed) {
      patch = hhmm(form.to) ? timedPatch(manualEmp, date, form.status as TimedKind, form.from, form.to)
        : { ...timedPatch(manualEmp, date, form.status as TimedKind, form.from, form.from), check_out: null, hours: null };
    } else patch = { status: form.status, hours: null, check_in: null, check_out: null };
    await upsert(form.employee_id, { ...patch, notes: form.notes || null });
    toast.success(patch.status === "late" ? `تم التسجيل — حضر متأخر ${manualLate} دقيقة` : "تم تسجيل الحالة");
    setOpen(false);
    setForm({ employee_id: "", status: "present", notes: "", from: "", to: "" });
  };

  const controls = (
    <div className="flex gap-2 items-center">
      <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-40" />
      <Button onClick={() => { setForm({ employee_id: "", status: "present", notes: "", from: "", to: "" }); setOpen(true); }} className="gap-1" data-testid="manual-att-open"><Plus className="w-4 h-4" /> تسجيل يدوي</Button>
    </div>
  );

  const clockBody = (
    <>
      {embedded && <div className="flex justify-end mb-3">{controls}</div>}

      {branchOff && (
        <div className="mb-3 rounded-lg border border-warning/40 bg-warning/10 p-3 flex items-start gap-2">
          <CalendarOff className="w-5 h-5 text-warning shrink-0 mt-0.5" />
          <div className="text-sm">
            <div className="font-bold">الفرع مغلق في هذا اليوم</div>
            <div className="text-muted-foreground">{branchOff} — الغياب في هذا اليوم غير محسوب على الموظفين، وهذا اليوم مستبعد من أيام العمل.</div>
          </div>
        </div>
      )}




      <div className="mb-3 text-xs text-muted-foreground">
        أيام العمل الفعلية من بداية الشهر حتى {formatDate(date)}: <b className="text-foreground">{monthWorkingDays}</b> يوم
        (بعد استبعاد الإجازة الأسبوعية للفرع والإغلاق الاستثنائي) — «الالتزام» يُحسب لكل موظف على أيام عمله هو (دون يوم إجازته)، مثل «كشف الحضور».
      </div>

      <DataTable
        loading={loading}
        rows={employees}
        empty="لا يوجد موظفين"
        columns={[
          { key: "name", header: "الموظف", render: (e: any) => <EmployeeLink id={e.id} name={e.name} /> },
          { key: "job_title", header: "الوظيفة" },
          {
            key: "shift", header: "الشيفت",
            render: (e: any) => {
              if (!e.work_start) return <span className="text-xs text-muted-foreground">—</span>;
              const off = !isWorkDay(date, e.work_days);
              return (
                <div className="text-xs">
                  <span dir="ltr">{e.work_start?.slice(0,5)} - {e.work_end?.slice(0,5) ?? "?"}</span>
                  {off && <span className="ms-1 text-warning">(إجازة)</span>}
                </div>
              );
            },
          },
          {
            key: "status", header: "الحالة",
            render: (e: any) => {
              const a = byEmployee.get(e.id);
              if (!a && branchOff) return <span className="text-info">عطلة الفرع</span>;
              // 2026-12-13 check: no record is «غير مسجّل» (as in «كشف الحضور»), never «غائب»
              if (!a) return isWorkDay(date, e.work_days) ? <span className="text-warning">غير مسجّل</span> : <span className="text-muted-foreground">إجازته الأسبوعية</span>;
              const status = a.status ?? "absent";
              const color = status === "present" ? "text-success" : status === "late" ? "text-warning" : status === "leave" ? "text-info" : "text-muted-foreground";
              return <span className={color}>{STATUS[status as keyof typeof STATUS] ?? status}</span>;
            },
          },
          {
            key: "check_in", header: "وقت الحضور",
            render: (e: any) => {
              const a = byEmployee.get(e.id);
              return a?.check_in ? <span dir="ltr" className="text-xs">{new Date(a.check_in).toLocaleTimeString("ar-EG")}</span> : "—";
            },
          },
          {
            key: "check_out", header: "وقت الانصراف",
            render: (e: any) => {
              const a = byEmployee.get(e.id);
              return a?.check_out ? <span dir="ltr" className="text-xs">{new Date(a.check_out).toLocaleTimeString("ar-EG")}</span> : "—";
            },
          },
          {
            key: "hours", header: "ساعات اليوم / الشهر",
            render: (e: any) => {
              const a = byEmployee.get(e.id);
              const day = workedMinutes(a?.check_in, a?.check_out);
              const month = monthMinutesByEmployee[e.id] ?? 0;
              return (
                <div className="text-xs leading-tight" dir="ltr">
                  <div className="font-bold">{formatHours(day)}</div>
                  <div className="text-muted-foreground">{formatHours(month)}</div>
                </div>
              );
            },
          },
          {
            key: "presence", header: "تواجد على النظام (اليوم)",
            render: (e: any) => {
              if (!e.user_id) return <span className="text-xs text-muted-foreground">بدون دخول</span>;
              const p = presence[e.user_id];
              if (!p) return <span className="text-xs text-muted-foreground">—</span>;
              const loginToday = isToday(p.last_login_at);
              const seenToday = isToday(p.last_seen_at);
              return (
                <div className="text-xs leading-tight">
                  <div className={loginToday ? "text-success" : "text-muted-foreground"}>دخول: {loginToday ? fmtTime(p.last_login_at) : "لم يدخل"}</div>
                  <div className={seenToday ? "text-info" : "text-muted-foreground"}>آخر ظهور: {seenToday ? fmtTime(p.last_seen_at) : "—"}</div>
                </div>
              );
            },
          },
          {
            key: "compliance", header: "الالتزام (أيام العمل)",
            render: (e: any) => {
              const c = complianceByEmployee[e.id];
              if (!c || !c.workDays || c.pct == null) return <span className="text-xs text-muted-foreground">—</span>;
              const done = c.attended, monthWorkingDays = c.workDays, pct = Math.min(100, c.pct);
              const color = pct >= 90 ? "text-success" : pct >= 70 ? "text-warning" : "text-destructive";
              return (
                <div className="text-xs leading-tight">
                  <span className={`font-bold ${color}`}>{pct}%</span>
                  <span className="text-muted-foreground"> ({done}/{monthWorkingDays})</span>
                </div>
              );
            },
          },
          {
            key: "actions", header: "إجراءات", align: "center", width: "11rem",
            render: (e: any) => {
              const a = byEmployee.get(e.id);
              const allowed = canManageRole(e.role);
              if (!allowed) return <span className="text-xs text-muted-foreground">—</span>;
              const p = e.user_id ? presence[e.user_id] : null;
              const canUsePresence = !!(p && isToday(p.last_login_at) && !a?.check_in);
              const completed = !!a?.check_in && !!a?.check_out;
              if (completed) {
                return (
                  <div className="flex justify-center">
                    <ArrowRight className="w-6 h-6 text-muted-foreground" aria-label="مكتمل" />
                  </div>
                );
              }
              return (
                <div className="flex gap-2 items-center justify-center flex-nowrap">
                  <Button
                    size="icon" variant="ghost"
                    className="h-10 w-10 text-success hover:bg-success/10 disabled:opacity-40"
                    title="تسجيل حضور"
                    onClick={() => checkIn(e.id)}
                    disabled={!!a?.check_in}
                  >
                    <LogIn className="w-6 h-6" />
                  </Button>
                  {canUsePresence && (
                    <Button
                      size="icon" variant="ghost"
                      className="h-10 w-10 text-info hover:bg-info/10"
                      title="استخدم وقت أول دخول للنظام"
                      onClick={() => upsert(e.id, { check_in: p!.last_login_at, status: computeLate(p!.last_login_at!, e) ?? "present" })}
                    >
                      <Zap className="w-6 h-6" />
                    </Button>
                  )}
                  <Button
                    size="icon" variant="ghost"
                    className="h-10 w-10 text-destructive hover:bg-destructive/10 disabled:opacity-40"
                    title="تسجيل انصراف"
                    onClick={() => checkOut(e.id)}
                    disabled={!a?.check_in || !!a?.check_out}
                  >
                    <LogOut className="w-6 h-6" />
                  </Button>
                </div>
              );
            },
          },
        ]}
      />

      <FormShell open={open} onOpenChange={setOpen} icon={<ClipboardEdit className="h-5 w-5" />} testId="manual-att"
        title="تسجيل حالة يدوي" subtitle={formatDate(date)}
        description="اختر الموظف والحالة، واكتب من الساعة كم إلى الساعة كم — تُكتب من دوامه ويمكنك تغييرها. الدخول بعد ميعاده يُسجَّل «حضر متأخر» تلقائيًا."
        primaryLabel="حفظ" onPrimary={submitManual} problem={manualProblem} backLabel="إلغاء" primaryTestId="manual-att-save">
        <div className="grid gap-3 sm:grid-cols-2">
          <ShellField label="الموظف" required>
            <Select value={form.employee_id} onValueChange={(v) => pickManual(v, form.status)}>
              <SelectTrigger data-testid="manual-att-emp"><SelectValue placeholder="اختر" /></SelectTrigger>
              <SelectContent>
                {employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {manualEmp && hhmm(manualEmp.work_start) && hhmm(manualEmp.work_end) &&
              <div className="mt-1 text-[11px] text-muted-foreground">دوامه {amPm(hhmm(manualEmp.work_start)!)} – {amPm(hhmm(manualEmp.work_end)!)}</div>}
          </ShellField>
          <ShellField label="الحالة" required>
            <Select value={form.status} onValueChange={(v) => pickManual(form.employee_id, v)}>
              <SelectTrigger data-testid="manual-att-status"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(STATUS).filter(([k]) => k !== "late").map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
              </SelectContent>
            </Select>
          </ShellField>
          {timed && <>
            <ShellField label="من (الحضور)" required>
              <Input type="time" dir="ltr" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })}
                className={`text-center tabular-nums ${manualLate > 0 ? "border-warning bg-warning/10" : ""}`} data-testid="manual-att-from" />
            </ShellField>
            <ShellField label="إلى (الانصراف)" required={form.status === "hourly"} hint={form.status === "hourly" ? undefined : "اتركه فارغًا إذا لم ينصرف بعد"}>
              <Input type="time" dir="ltr" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} className="text-center tabular-nums" data-testid="manual-att-to" />
            </ShellField>
            <div className="sm:col-span-2 flex flex-wrap items-center gap-3 rounded-lg bg-muted/40 px-3 py-2 text-sm" data-testid="manual-att-effect">
              {hhmm(form.from) && hhmm(form.to) ? <b>= {spanText(form.from, form.to)}</b> : <span className="text-muted-foreground">لم ينصرف بعد</span>}
              {manualLate > 0 ? <b className="text-warning">⏰ متأخر {manualLate} دقيقة — تُسجَّل «حضر متأخر»</b>
                : form.status === "present" && hhmm(form.from) ? <span className="text-success font-semibold">في ميعاده</span> : null}
            </div>
          </>}
          <ShellField label="ملاحظات" className="sm:col-span-2">
            <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} data-testid="manual-att-notes" />
          </ShellField>
        </div>
      </FormShell>
    </>
  );

  const body = (
    <Tabs defaultValue="board">
      <TabsList className="mb-4">
        <TabsTrigger value="board">التقويم والمرتبات</TabsTrigger>
        <TabsTrigger value="clock">تسجيل الدخول والانصراف</TabsTrigger>
      </TabsList>
      <TabsContent value="board">{branchId && <AttendanceBoard branchId={branchId} canEdit={(e) => canManageRole(e.role)} />}</TabsContent>
      <TabsContent value="clock">
        {!embedded && <div className="flex justify-end mb-3">{controls}</div>}
        {clockBody}
      </TabsContent>
    </Tabs>
  );

  if (clockOnly) return <div>{clockBody}</div>;
  if (embedded) return body;
  return (
    <BranchLayout>
      <PageHeader title="الحضور والمرتبات" subtitle="سجّل حضور كل يوم من التقويم، والمرتب يتم احتسابه تلقائياً" />
      {body}
    </BranchLayout>
  );
}
