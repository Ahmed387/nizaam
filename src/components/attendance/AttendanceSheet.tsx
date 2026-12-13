/**
 * «كشف الحضور والساعات» (owner «نفذ» 2026-12-13): the employees chosen from a drop-down list (all by default, the first
 * one open), each with nine figures and his month a day per row — status, in, out, hours, late, the day's value and the
 * bonus / penalty of that day. Figures: src/lib/attendanceSheet.ts (display only; the salary is decided by the server).
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Clock, Coins, Gift, Percent, Printer, FileSpreadsheet, TimerOff, UserCheck, UserX, Users, Gavel } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PermTable } from "@/components/PermTable";
import { StatCard } from "@/components/StatCard";
import { EmployeeLink } from "@/components/employees/EmployeeLink";
import { cairoTodayDay } from "@/lib/cairoDate";
import { formatEGP } from "@/lib/format";
import { fetchClosures, fetchSchedules, offDayReason, type BranchClosure, type BranchSchedule } from "@/lib/branchSchedule";
import { fetchPayrollSettings } from "@/lib/payroll";
import { payTypeOf } from "@/lib/payType";
import { exportToExcel, printHtml } from "@/lib/export";
import { attendanceSheetHtml } from "@/lib/attendanceSheetPrint";
import { employeeSheet, hoursText, lateText, unitsText, type SheetDay, type SheetKind, type SheetTotals } from "@/lib/attendanceSheet";

const WD = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const KIND: Record<SheetKind, { short: string; label: string; cls: string }> = {
  present: { short: "ح", label: "حضر", cls: "bg-success/15 text-success" },
  late: { short: "ح", label: "حضر متأخر", cls: "bg-success/15 text-success" },
  absent: { short: "غ", label: "غاب", cls: "bg-destructive/15 text-destructive" },
  leave: { short: "إ", label: "إجازة", cls: "bg-warning/15 text-warning" },
  half_day: { short: "ن", label: "نصف يوم", cls: "bg-orange-500/15 text-orange-600" },
  hourly: { short: "س", label: "بالساعة", cls: "bg-primary/15 text-primary" },
  missing: { short: "؟", label: "غير مسجّل", cls: "bg-yellow-400/20 text-yellow-700 outline outline-1 outline-dashed outline-yellow-500" },
  off: { short: "—", label: "إجازة", cls: "text-muted-foreground" },
  future: { short: "", label: "", cls: "" },
};
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("ar-EG", { hour: "numeric", minute: "2-digit" }) : "—");
const dayNum = (d: string) => Number(d.slice(8));
const wd = (d: string) => WD[new Date(`${d}T00:00:00`).getDay()];

type Emp = { id: string; name: string; job_title?: string | null; base_salary?: number | null; pay_type?: string | null; daily_wage?: number | null;
  work_start?: string | null; work_days?: number[] | null; late_grace_minutes?: number | null };

export function AttendanceSheet({ branchId }: { branchId: string }) {
  const today = cairoTodayDay();
  const [ym, setYm] = useState(today.slice(0, 7));
  const [toToday, setToToday] = useState(true);
  const [emps, setEmps] = useState<Emp[]>([]);
  const [att, setAtt] = useState<any[]>([]);
  const [adj, setAdj] = useState<any[]>([]);
  const [sched, setSched] = useState<{ s?: BranchSchedule; c: BranchClosure[] }>({ c: [] });
  const [settings, setSettings] = useState({ month_days: 30, day_hours: 8 });
  const [chosen, setChosen] = useState<Set<string> | null>(null);   // null = everyone (default)
  const [open, setOpen] = useState<Set<string> | null>(null);       // null = the first one open (default)
  const [loaded, setLoaded] = useState(false);

  useEffect(() => { fetchPayrollSettings().then((s) => setSettings({ month_days: s.month_days, day_hours: s.day_hours }), () => {}); }, []);
  useEffect(() => { Promise.all([fetchSchedules(), fetchClosures(branchId)]).then(([s, c]) => setSched({ s: s[branchId], c })); }, [branchId]);
  const load = useCallback(async () => {
    const last = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate();
    const start = `${ym}-01`, end = `${ym}-${String(last).padStart(2, "0")}`;
    const [{ data: e }, { data: a }, { data: j }] = await Promise.all([
      supabase.from("employees").select("id,name,job_title,base_salary,pay_type,daily_wage,work_start,work_days,late_grace_minutes").eq("branch_id", branchId).eq("is_active", true).order("name"),
      supabase.from("attendance").select("employee_id,date,status,hours,check_in,check_out").eq("branch_id", branchId).gte("date", start).lte("date", end),
      (supabase.from("employee_adjustments" as any) as any).select("employee_id,entry_date,kind,amount,reason,status").eq("branch_id", branchId).eq("status", "active").gte("entry_date", start).lte("entry_date", end),
    ]);
    setEmps((e ?? []) as unknown as Emp[]); setAtt(a ?? []); setAdj(j ?? []); setLoaded(true);
  }, [branchId, ym]);
  useEffect(() => { load(); }, [load]);
  useRealtimeRefresh(["attendance", "employees", "employee_adjustments"], load);

  const branchOff = useCallback((d: string) => offDayReason(sched.s, sched.c, d), [sched]);
  const current = ym === today.slice(0, 7);
  const sheets = useMemo(() => emps.map((e) => ({ e, ...employeeSheet(e as any, ym, att, adj, { today, branchOff, settings }) })), [emps, ym, att, adj, today, branchOff, settings]);
  const shown = sheets.filter((s) => !chosen || chosen.has(s.e.id));
  const isOpen = (id: string) => (open ? open.has(id) : shown[0]?.e.id === id);
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o ?? (shown[0] ? [shown[0].e.id] : [])); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const daysOf = (days: SheetDay[]) => (toToday && current ? days.filter((d) => d.date <= today) : days);
  const workTo = current ? today : null;
  const label = new Date(`${ym}-01T00:00:00`).toLocaleDateString("ar-EG", { month: "long", year: "numeric" });

  const excel = () => exportToExcel(`كشف الحضور ${ym}`, shown.map(({ e, days, totals }) => ({
    name: e.name.slice(0, 28),
    rows: [...daysOf(days).map((d) => ({ "اليوم": d.date, "": wd(d.date), "الحالة": d.offReason && !["present", "late", "half_day", "hourly"].includes(d.kind) ? d.offReason : KIND[d.kind].label,
      "دخول": time(d.checkIn), "خروج": time(d.checkOut), "الساعات": d.suspect ? `${hoursText(d.rawMinutes)} — الانصراف غير مضبوط` : d.noTimes ? "يوم كامل" : hoursText(d.minutes), "إضافي": d.extraMinutes ? hoursText(d.extraMinutes) : "", "تأخير (دقيقة)": d.lateMinutes || "", "قيمة اليوم": d.value ?? "", "بونص / جزاء": d.notes.join(" · ") })),
      { "اليوم": "الإجمالي", "": "", "الحالة": `حضور ${unitsText(totals.attended)} من ${totals.workDays} — غياب ${totals.absent} — إجازة ${totals.leave} — غير مسجّل ${totals.missing}`,
        "دخول": "", "خروج": "", "الساعات": hoursText(totals.minutes), "إضافي": totals.extraMinutes ? hoursText(totals.extraMinutes) : "", "تأخير (دقيقة)": totals.lateMinutes, "قيمة اليوم": totals.value,
        "بونص / جزاء": `+${totals.bonus} / −${totals.penalty} — سعر الساعة ${totals.hourRate} — حضور ${totals.attendPct ?? "—"}% غياب ${totals.absentPct ?? "—"}%` }],
  })));
  const print = () => printHtml(`كشف الحضور ${label}`, attendanceSheetHtml(label, shown.map(({ e, days, totals }) => ({ name: e.name, days: daysOf(days), totals })), {
    day: (d) => `${dayNum(d.date)} ${wd(d.date)}`,
    status: (d) => (d.kind === "off" || (d.offReason && d.kind === "future") ? d.offReason ?? "" : KIND[d.kind].label),
    time,
  }));

  return (
    <div className="card-elevated p-4" data-testid="sheet">
      <div className="mb-3">
        <div className="text-lg font-extrabold">كشف الحضور والساعات — {label}</div>
        <div className="text-xs text-muted-foreground">
          {current ? `حتى اليوم (${dayNum(today)}/${Number(today.slice(5, 7))})` : "الشهر كله"} · النسب من أيام العمل فقط (دون الإجازة الأسبوعية وأيام إغلاق الفرع) · الساعات من الحضور حتى الانصراف ·
          سعر الساعة = المرتب ÷ {settings.month_days} ÷ {settings.day_hours} (اليومية ÷ {settings.day_hours})
        </div>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" className="min-w-[240px] justify-between" data-testid="sheet-pick">
              <span className="truncate">الموظفين: {!chosen || chosen.size === emps.length ? `الكل (${emps.length})` : emps.filter((e) => chosen.has(e.id)).map((e) => e.name).join("، ") || "لا أحد"}</span>
              <ChevronDown className="h-4 w-4 opacity-60" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72 p-2" data-testid="sheet-pick-list">
            <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm font-bold hover:bg-muted">
              <Checkbox checked={!chosen || chosen.size === emps.length ? true : chosen.size ? "indeterminate" : false}
                onCheckedChange={(v) => setChosen(v ? null : new Set())} data-testid="sheet-pick-all" /> الكل ({emps.length})
            </label>
            {emps.map((e) => (
              <label key={e.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                <Checkbox checked={!chosen || chosen.has(e.id)} data-testid={`sheet-pick-${e.id}`}
                  onCheckedChange={(v) => setChosen((c) => { const n = new Set(c ?? emps.map((x) => x.id)); if (v) n.add(e.id); else n.delete(e.id); return n.size === emps.length ? null : n; })} />
                <span className="flex-1">{e.name}</span><span className="text-[11px] text-muted-foreground">{e.job_title ?? ""}</span>
              </label>
            ))}
          </PopoverContent>
        </Popover>
        <Input type="month" value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} className="w-44" data-testid="sheet-month" />
        {current && <>
          <Button size="sm" variant={toToday ? "default" : "outline"} onClick={() => setToToday(true)} data-testid="sheet-to-today">حتى اليوم</Button>
          <Button size="sm" variant={toToday ? "outline" : "default"} onClick={() => setToToday(false)} data-testid="sheet-whole">الشهر كله</Button>
        </>}
        <Button size="sm" variant="outline" className="gap-1" onClick={excel} disabled={!shown.length}><FileSpreadsheet className="h-4 w-4" /> Excel</Button>
        <Button size="sm" variant="outline" className="gap-1" onClick={print} disabled={!shown.length}><Printer className="h-4 w-4" /> طباعة</Button>
      </div>

      {loaded && !shown.length && <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">اختر موظفًا أو أكثر من «الموظفين».</div>}
      <div className="space-y-3">
        {shown.map(({ e, days, totals }) => (
          <EmployeeBlock key={e.id} e={e} days={daysOf(days)} totals={totals} open={isOpen(e.id)} onToggle={() => toggle(e.id)} workTo={workTo} />
        ))}
      </div>
    </div>
  );
}

function EmployeeBlock({ e, days, totals: t, open, onToggle, workTo }: { e: Emp; days: SheetDay[]; totals: SheetTotals; open: boolean; onToggle: () => void; workTo: string | null }) {
  const pay = payTypeOf(e) === "daily" ? `يومية ${formatEGP(Number(e.daily_wage) || 0)}` : `شهري ${formatEGP(Number(e.base_salary) || 0)}`;
  const pct = (n: number | null) => (n == null ? "—" : `${n}%`);
  const hint = (meaning: string, formula: string) => ({ meaning, source: "سجل الحضور وبونص وجزاءات الموظف في الشهر", formula });
  return (
    <div className="rounded-xl border" data-testid={`sheet-emp-${e.id}`}>
      <div className="flex flex-wrap items-center gap-2 p-3">
        <div className="min-w-0 flex-1">
          <span className="font-extrabold"><EmployeeLink id={e.id} name={e.name} /></span>
          <span className="mr-2 text-xs text-muted-foreground">{e.job_title ? `${e.job_title} · ` : ""}{pay}</span>
          {t.suspectDays > 0 && <div className="mt-1 inline-flex items-center gap-1 rounded-md bg-destructive/10 px-2 py-0.5 text-xs font-bold text-destructive" data-testid={`sheet-suspect-count-${e.id}`}>
            ⚠️ {t.suspectDays === 1 ? "يوم واحد" : t.suspectDays === 2 ? "يومان" : `${t.suspectDays} أيام`} الانصراف غير مضبوط — صحّح الوقت من «حضور اليوم» أو «سجل الدخول والانصراف»</div>}
          {!open && <div className="mt-0.5 text-xs text-muted-foreground" data-testid={`sheet-sum-${e.id}`}>
            حضور {unitsText(t.attended)} من {t.workDays} ({pct(t.attendPct)}) · غياب {t.absent} ({pct(t.absentPct)}) · {hoursText(t.minutes)} ساعة · سعر الساعة {t.hourRate.toFixed(2)}
            {t.bonus ? ` · بونص ${t.bonus}` : ""}{t.penalty ? ` · جزاء ${t.penalty}` : ""}{t.missing ? ` · غير مسجّل ${t.missing}` : ""}
          </div>}
        </div>
        <Button size="sm" variant="outline" className="gap-1" onClick={onToggle} data-testid={`sheet-toggle-${e.id}`}>
          {open ? <><ChevronUp className="h-4 w-4" /> طيّ</> : <><ChevronDown className="h-4 w-4" /> فتح</>}
        </Button>
      </div>
      {open && <div className="border-t p-3">
        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 2xl:grid-cols-9" data-testid={`sheet-cards-${e.id}`}>
          <StatCard label="أيام الحضور" value={`${unitsText(t.attended)} من ${t.workDays}`} icon={<UserCheck />} accent="success"
            metricHint={hint("الأيام التي حضرها من أيام عمله حتى اليوم", "حضر أو متأخر = 1 · نصف يوم = ½ · بالساعة = 1")} />
          <StatCard label="الغياب" value={`${t.absent} يوم`} icon={<UserX />} accent="destructive" hint={t.missing ? `غير مسجّل ${t.missing}` : undefined}
            metricHint={hint("أيام العمل المسجّل فيها «غاب»", "عدد أيام «غاب» — اليوم غير المسجّل لا يُحسب غيابًا")} />
          <StatCard label="الساعات" value={hoursText(t.minutes)} icon={<Clock />} accent="primary" hint={t.extraMinutes ? `منها إضافي ${hoursText(t.extraMinutes)}` : undefined}
            metricHint={hint("الساعات التي عملها فعلًا", "مجموع (الانصراف − الحضور) لكل يوم — اليوم الذي تجاوز 16 ساعة يُحسب يومًا عاديًا · الإضافي = ما بعد ساعات اليوم، للعلم ويُكتب في «مسير الشهر»")} />
          <StatCard label="سعر الساعة" value={formatEGP(t.hourRate)} icon={<Coins />} accent="secondary"
            metricHint={hint("سعر ساعة الموظف", "الشهري: المرتب ÷ أيام الشهر ÷ ساعات اليوم · اليومي: اليومية ÷ ساعات اليوم")} />
          <StatCard label="تأخير" value={lateText(t.lateMinutes)} icon={<TimerOff />} accent="warning"
            metricHint={hint("دقائق التأخير بعد بداية دوامه", "الحضور − بداية الدوام، إذا زادت على مدة السماح")} />
          <StatCard label="بونص" value={formatEGP(t.bonus)} icon={<Gift />} accent="success"
            metricHint={hint("البونص المسجّل في الشهر", "مجموع «بونص» السارية")} />
          <StatCard label="جزاء" value={formatEGP(t.penalty)} icon={<Gavel />} accent="destructive"
            metricHint={hint("الجزاءات المسجّلة في الشهر", "مجموع «جزاء» السارية")} />
          <StatCard label="نسبة الحضور" value={pct(t.attendPct)} icon={<Percent />} accent="success"
            metricHint={hint("نسبة حضوره من أيام العمل", "أيام الحضور ÷ أيام العمل حتى اليوم")} />
          <StatCard label="نسبة الغياب" value={pct(t.absentPct)} icon={<Users />} accent="destructive"
            metricHint={hint("نسبة غيابه من أيام العمل", "الغياب ÷ أيام العمل حتى اليوم")} />
        </div>
        <div className="overflow-x-auto rounded-lg border">
          <PermTable noFilter permTable={`sheet_${e.id}`} className="w-full text-sm">
            <thead className="bg-surface-2 text-xs">
              <tr>{["اليوم", "الحالة", "دخول", "خروج", "الساعات", "إضافي", "تأخير", "قيمة اليوم (ج.م)", "بونص / جزاء"].map((h, i) => <th key={h} className={`px-2 py-2.5 font-extrabold ${i ? "text-center" : "text-right pr-3"}`}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {days.map((d) => {
                const k = KIND[d.kind];
                const offRow = !!d.offReason && (d.kind === "off" || d.kind === "future");
                return (
                  <tr key={d.date} data-testid={`sheet-day-${e.id}-${d.date}`}
                    className={`border-t border-border/60 text-center ${offRow ? "bg-muted/40 text-muted-foreground" : d.date === workTo ? "bg-primary/5" : ""}`}>
                    <td className="px-2 py-1.5 pr-3 text-right whitespace-nowrap"><b className="inline-block w-6 tabular-nums">{dayNum(d.date)}</b><span className="text-[11px] text-muted-foreground">{wd(d.date)}{d.date === workTo ? " · اليوم" : ""}</span></td>
                    {offRow ? <td colSpan={8} className="py-1.5 text-xs">{d.offReason}</td> : <>
                      <td className="px-2 py-1.5">{k.short && <span title={`${k.label}${d.offReason ? ` — ${d.offReason}` : ""}`} className={`inline-flex min-w-6 items-center justify-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-bold ${k.cls}`}>
                        {k.label}{d.kind === "hourly" || d.kind === "half_day" ? <span className="text-[10px] font-normal">{hoursText(d.minutes)}</span> : null}</span>}</td>
                      <td className="px-2 py-1.5 tabular-nums">{time(d.checkIn)}</td>
                      <td className="px-2 py-1.5 tabular-nums">{d.checkIn && !d.checkOut && d.date === workTo ? "لم ينصرف بعد" : time(d.checkOut)}</td>
                      <td className="px-2 py-1.5 font-bold tabular-nums">{d.suspect
                        ? <span className="text-destructive" title="الانصراف بعد أكثر من 16 ساعة من الحضور — غالبًا نسي تسجيل الانصراف. يُحسب يومًا عاديًا حتى تصحّح الوقت." data-testid={`sheet-suspect-${e.id}-${d.date}`}>⚠️ {hoursText(d.rawMinutes)}<span className="block text-[10px] font-normal">الانصراف غير مضبوط — راجعه</span></span>
                        : d.noTimes ? <span className="text-muted-foreground font-normal" title="«حضر» بدون وقت حضور وانصراف — يُحسب يومًا كاملًا">— <span className="text-[10px]">(يوم كامل)</span></span>
                        : hoursText(d.minutes)}</td>
                      <td className={`px-2 py-1.5 tabular-nums ${d.extraMinutes ? "text-primary font-semibold" : "text-muted-foreground"}`}>{d.extraMinutes ? hoursText(d.extraMinutes) : "—"}</td>
                      <td className={`px-2 py-1.5 tabular-nums ${d.lateMinutes ? "text-destructive" : ""}`}>{lateText(d.lateMinutes)}</td>
                      <td className="px-2 py-1.5 tabular-nums">{d.value == null ? "—" : formatEGP(d.value).replace(/\s*ج\.م$/, "")}</td>
                      <td className="px-2 py-1.5 text-xs font-bold">{d.notes.length ? d.notes.map((n, i) => <span key={i} className={`block ${n.startsWith("+") ? "text-success" : "text-destructive"}`}>{n}</span>) : "—"}</td>
                    </>}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-border bg-surface-2 text-center font-extrabold" data-testid={`sheet-total-${e.id}`}>
                <td className="px-2 py-2 pr-3 text-right">الإجمالي</td>
                <td className="px-2 py-2 tabular-nums">{unitsText(t.attended)} يوم</td><td /><td />
                <td className="px-2 py-2 tabular-nums">{hoursText(t.minutes)}</td>
                <td className="px-2 py-2 tabular-nums text-primary">{t.extraMinutes ? hoursText(t.extraMinutes) : "—"}</td>
                <td className="px-2 py-2 tabular-nums text-destructive">{lateText(t.lateMinutes)}</td>
                <td className="px-2 py-2 tabular-nums">{formatEGP(t.value).replace(/\s*ج\.م$/, "")}</td>
                <td className="px-2 py-2 tabular-nums"><span className="text-success">+{t.bonus}</span> / <span className="text-destructive">{t.penalty}</span></td>
              </tr>
            </tfoot>
          </PermTable>
        </div>
      </div>}
    </div>
  );
}
