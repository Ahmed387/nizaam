/**
 * «كشف الحضور والساعات» (owner «نفذ» 2026-12-13): one employee's month, a day per row, and his figures.
 * Owner answers: the percentages are over the work days UP TO TODAY (his weekly day off and the branch's closed days are
 * not work days); the hours are the real ones from check-in to check-out; price of an hour = monthly salary ÷ month days
 * ÷ day hours («إعدادات المرتبات», 30 × 8 by default), a daily worker's wage ÷ day hours.
 * A day counts as attended: حضر / متأخر = 1, نص يوم = ½, بالساعة = 1 (he came). إجازة is neither attended nor absent.
 * A past work day with nothing recorded is «مش متسجل» — never counted as absence here.
 * Display only: salaries are still decided by the server (employee_salary_preview / payroll_run).
 */
import { workedMinutes } from "@/lib/attendanceHours";
import { isWorkDay } from "@/components/ShiftEditor";

export type SheetKind = "present" | "late" | "absent" | "leave" | "half_day" | "hourly" | "missing" | "off" | "future";

export type SheetEmployee = {
  id: string; name: string; job_title?: string | null; base_salary?: number | string | null; pay_type?: string | null;
  daily_wage?: number | string | null; work_start?: string | null; work_days?: number[] | null; late_grace_minutes?: number | null;
};
export type SheetAttendance = { employee_id: string; date: string; status: string | null; hours?: number | string | null; check_in?: string | null; check_out?: string | null };
export type SheetAdjustment = { employee_id: string; entry_date: string; kind: string; amount: number | string; reason?: string | null; status?: string | null };

export type SheetDay = {
  date: string; kind: SheetKind; workDay: boolean; offReason: string | null;
  checkIn: string | null; checkOut: string | null; minutes: number | null; lateMinutes: number;
  value: number | null; bonus: number; penalty: number; notes: string[];
};
export type SheetTotals = {
  workDays: number; attended: number; absent: number; leave: number; missing: number;
  minutes: number; lateMinutes: number; value: number; bonus: number; penalty: number;
  hourRate: number; attendPct: number | null; absentPct: number | null;
};

const pad = (n: number) => String(n).padStart(2, "0");
const r2 = (n: number) => Math.round(n * 100) / 100;
export const monthDays = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(y, m, 0).getDate(); };
export const monthDates = (ym: string) => Array.from({ length: monthDays(ym) }, (_, i) => `${ym}-${pad(i + 1)}`);

/** price of one hour of this employee */
export function hourRateOf(e: SheetEmployee, s: { month_days: number; day_hours: number } = { month_days: 30, day_hours: 8 }): number {
  const hours = s.day_hours > 0 ? s.day_hours : 8;
  if (e.pay_type === "daily") return r2((Number(e.daily_wage) || 0) / hours);
  const days = s.month_days > 0 ? s.month_days : 30;
  return r2((Number(e.base_salary) || 0) / days / hours);
}

/** minutes late after the start of his shift (0 when on time or inside his grace) */
export function lateMinutesOf(checkIn: string | null | undefined, e: Pick<SheetEmployee, "work_start" | "late_grace_minutes">): number {
  if (!checkIn || !e.work_start) return 0;
  const ci = new Date(checkIn);
  if (isNaN(ci.getTime())) return 0;
  const [h, m] = String(e.work_start).split(":").map(Number);
  const start = new Date(ci); start.setHours(h, m || 0, 0, 0);
  const late = Math.floor((ci.getTime() - start.getTime()) / 60000);
  return late > (e.late_grace_minutes ?? 0) ? late : 0;
}

const KIND_OF: Record<string, SheetKind> = { present: "present", late: "late", absent: "absent", leave: "leave", half_day: "half_day", hourly: "hourly" };
export const attendedUnits = (k: SheetKind) => (k === "present" || k === "late" || k === "hourly" ? 1 : k === "half_day" ? 0.5 : 0);

export function employeeSheet(e: SheetEmployee, ym: string, att: SheetAttendance[], adj: SheetAdjustment[], opts: {
  today: string; branchOff?: (date: string) => string | null; settings?: { month_days: number; day_hours: number };
}): { days: SheetDay[]; totals: SheetTotals } {
  const rate = hourRateOf(e, opts.settings);
  const mine = new Map(att.filter((a) => a.employee_id === e.id).map((a) => [a.date, a]));
  const adjOf = new Map<string, SheetAdjustment[]>();
  for (const a of adj) if (a.employee_id === e.id && (a.status ?? "active") === "active") (adjOf.get(a.entry_date) ?? adjOf.set(a.entry_date, []).get(a.entry_date)!).push(a);
  const t: SheetTotals = { workDays: 0, attended: 0, absent: 0, leave: 0, missing: 0, minutes: 0, lateMinutes: 0, value: 0, bonus: 0, penalty: 0, hourRate: rate, attendPct: null, absentPct: null };
  const days: SheetDay[] = monthDates(ym).map((date) => {
    const branchOff = opts.branchOff?.(date) ?? null;
    const own = isWorkDay(date, e.work_days ?? null);
    const offReason = branchOff ?? (own ? null : "إجازته الأسبوعية");
    const workDay = !offReason;
    const a = mine.get(date);
    const past = date <= opts.today;
    let kind: SheetKind = a?.status && KIND_OF[a.status] ? KIND_OF[a.status] : !past ? "future" : workDay ? "missing" : "off";
    if (!a && !past) kind = "future";
    let minutes = a ? workedMinutes(a.check_in, a.check_out) : null;
    if (minutes == null && kind === "hourly" && Number(a?.hours) > 0) minutes = Math.round(Number(a!.hours) * 60);
    const late = a ? lateMinutesOf(a.check_in, e) : 0;
    const value = minutes != null ? r2((minutes / 60) * rate) : null;
    const list = adjOf.get(date) ?? [];
    const bonus = list.filter((x) => x.kind === "bonus").reduce((s, x) => s + (Number(x.amount) || 0), 0);
    const penalty = list.filter((x) => x.kind !== "bonus").reduce((s, x) => s + (Number(x.amount) || 0), 0);
    if (past) {
      if (workDay) {
        t.workDays++;
        t.attended += attendedUnits(kind);
        if (kind === "absent") t.absent++;
        if (kind === "leave") t.leave++;
        if (kind === "missing") t.missing++;
      }
      t.minutes += minutes ?? 0; t.lateMinutes += late; t.value += value ?? 0;
    }
    t.bonus += bonus; t.penalty += penalty;
    return { date, kind, workDay, offReason, checkIn: a?.check_in ?? null, checkOut: a?.check_out ?? null, minutes, lateMinutes: late,
      value, bonus, penalty, notes: list.map((x) => `${x.kind === "bonus" ? "+" : "−"}${Number(x.amount) || 0}${x.reason ? ` ${x.reason}` : ""}`) };
  });
  t.value = r2(t.value); t.bonus = r2(t.bonus); t.penalty = r2(t.penalty);
  if (t.workDays > 0) { t.attendPct = Math.round((t.attended / t.workDays) * 100); t.absentPct = Math.round((t.absent / t.workDays) * 100); }
  return { days, totals: t };
}

/** «الالتزام» of the check-in log on the same rule as the sheet: attended work days ÷ work days, month start → `to` */
export function complianceOf(e: SheetEmployee, monthAtt: SheetAttendance[], to: string, branchOff?: (date: string) => string | null) {
  const ym = to.slice(0, 7);
  const { totals } = employeeSheet(e, ym, monthAtt, [], { today: to, branchOff });
  return { attended: totals.attended, workDays: totals.workDays, pct: totals.attendPct };
}

/** 76:16 */
export const hoursText = (minutes: number | null | undefined) => (minutes == null ? "—" : `${Math.floor(minutes / 60)}:${pad(minutes % 60)}`);
/** «35 د» / «1:05 س» */
export const lateText = (m: number) => (m <= 0 ? "—" : m < 60 ? `${m} د` : `${Math.floor(m / 60)}:${pad(m % 60)} س`);
/** 9.5 → «9.5», 9 → «9» */
export const unitsText = (n: number) => String(Math.round(n * 100) / 100);
