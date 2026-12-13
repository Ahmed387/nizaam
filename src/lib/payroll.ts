/**
 * المرتبات على القانون المصري (migration 0378, owner «نفذ» 2026-12-12). The server computes every amount that is paid
 * (`payroll_pay` → `pay_employee_salary`); these helpers only shape the screen: the overtime while hours are typed (the
 * same formula as `_payroll_parts`), the net shown before paying, the leave balance and the printed payslip.
 */
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { rpcErrorText } from "@/lib/rpcError";

export type PayrollSettings = {
  ins_employee_pct: number; ins_company_pct: number; ins_min_wage: number; ins_max_wage: number;
  ot_day_pct: number; ot_night_pct: number; month_days: number; day_hours: number;
  leave_first: number; leave_second: number; leave_long: number; leave_disabled: number;
  saved?: boolean;
};
export const DEFAULT_PAYROLL: PayrollSettings = {
  ins_employee_pct: 11, ins_company_pct: 18.75, ins_min_wage: 2700, ins_max_wage: 16700,
  ot_day_pct: 35, ot_night_pct: 70, month_days: 30, day_hours: 8,
  leave_first: 15, leave_second: 21, leave_long: 30, leave_disabled: 45,
};

export type RunRow = {
  employee_id: string; name: string; job_title?: string | null; hire_date?: string | null; national_id?: string | null; user_id?: string | null;
  base: number; work_days: number; paid_days: number; daily_rate: number;
  counts: { present: number; absent: number; leave: number; half_day: number; hourly: number; not_recorded: number; day_off_worked?: number };
  attendance_deduction: number; attendance_amount: number; extra_days?: number; extra_amount?: number;
  advance_due: number; advance_remaining: number;
  adjustments?: { bonus: number; penalty: number };
  allowances: number; insured: boolean; insurable_wage?: number | null; insured_wage: number | null;
  insurance_employee: number; insurance_company: number;
  leave_used: number;
  paid: PaidSalary | null;
  /** 0386: a day-wage employee in the run — his unpaid attended days of the month × his day wage */
  pay_type?: "monthly" | "daily";
  daily_wage?: number; days_count?: number; units?: number;
  days?: { day: string; units: number; amount: number; status: string | null }[];
  paid_month?: { days: number; net: number };
};
export const isDailyRow = (r: Pick<RunRow, "pay_type">) => r.pay_type === "daily";
/** «5 أيام × 140» / «4.5 يوم × 140» (half days count ½) */
export function dailyDaysText(r: Pick<RunRow, "units" | "days_count" | "daily_wage">): string {
  const u = num(r.units ?? r.days_count);
  const w = num(r.daily_wage).toLocaleString("en-US", { maximumFractionDigits: 2 });
  const d = Number.isInteger(u) ? (u === 1 ? "يوم" : u === 2 ? "يومان" : u <= 10 ? `${u} أيام` : `${u} يوم`) : `${u} يوم`;
  return `${d} × ${w}`;
}
export type PaidSalary = {
  id: string; month: string; base_salary: number; bonuses: number; deductions: number; attendance_deduction: number;
  attendance_amount: number; advance_deduct: number; net_salary: number; created_at?: string;
  allowances?: number; overtime_day_hours?: number; overtime_night_hours?: number; overtime_amount?: number;
  insured_wage?: number | null; insurance_employee?: number; insurance_company?: number;
};
export type Run = { month: string; branch: string; settings: PayrollSettings; rows: RunRow[] };

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
export const r2 = (v: number) => Math.round(v * 100) / 100;
const rpc = (name: string, args?: Record<string, unknown>) => (supabase.rpc as any)(name, args);

/** the server side is there (0378 applied)? the new tabs show only then */
let availableP: Promise<boolean> | null = null;
export function payrollAvailable(): Promise<boolean> {
  availableP ??= Promise.resolve(rpc("payroll_settings_get")).then((r: any) => !r.error, () => false)
    .then((ok) => { if (!ok) availableP = null; return ok; });
  return availableP;
}

export function usePayrollAvailable(enabled = true): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => { let on = true; if (enabled) payrollAvailable().then((v) => { if (on) setOk(v); }); return () => { on = false; }; }, [enabled]);
  return enabled && ok;
}

export function normSettings(raw: unknown): PayrollSettings {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_PAYROLL } as PayrollSettings;
  for (const k of Object.keys(DEFAULT_PAYROLL) as (keyof PayrollSettings)[]) if (v[k] !== undefined && v[k] !== null) (out as any)[k] = num(v[k]);
  out.saved = v.saved === true;
  return out;
}
export async function fetchPayrollSettings(): Promise<PayrollSettings> {
  const { data, error } = await rpc("payroll_settings_get");
  if (error) throw new Error(rpcErrorText(error));
  return normSettings(data);
}
/** a problem with the typed rates, in words — or null */
export function settingsProblem(s: PayrollSettings): string | null {
  const pct = (v: number) => v >= 0 && v <= 100;
  if (!pct(s.ins_employee_pct) || !pct(s.ins_company_pct)) return "نسب التأمينات بين 0 و 100";
  if (s.ins_min_wage < 0 || s.ins_max_wage < 0) return "أجر الاشتراك لا يكون بالسالب";
  if (s.ins_min_wage > s.ins_max_wage) return "الحد الأدنى لأجر الاشتراك أكبر من الحد الأقصى";
  if (s.ot_day_pct < 0 || s.ot_night_pct < 0 || s.ot_day_pct > 500 || s.ot_night_pct > 500) return "نسبة الإضافي بين 0 و 500";
  if (!Number.isInteger(s.month_days) || s.month_days < 1 || s.month_days > 31) return "أيام الشهر بين 1 و 31";
  if (s.day_hours < 1 || s.day_hours > 24) return "ساعات اليوم بين 1 و 24";
  for (const k of ["leave_first", "leave_second", "leave_long", "leave_disabled"] as const)
    if (!Number.isInteger(s[k]) || s[k] < 0 || s[k] > 90) return "أيام الإجازة أعداد صحيحة بين 0 و 90";
  return null;
}
export async function savePayrollSettings(s: PayrollSettings): Promise<PayrollSettings> {
  const why = settingsProblem(s);
  if (why) throw new Error(why);
  const { saved: _s, ...body } = s;
  const { data, error } = await rpc("payroll_settings_save", { p: body });
  if (error) throw new Error(rpcErrorText(error));
  return normSettings(data);
}

/** overtime: the hour = base ÷ days of the month ÷ hours of the day, + the day / night percentage (= `_payroll_parts`) */
export function overtimeAmount(base: number, dayHours: number, nightHours: number, s: PayrollSettings): number {
  const hour = num(base) / s.month_days / s.day_hours;
  return r2(hour * (num(dayHours) * (1 + s.ot_day_pct / 100) + num(nightHours) * (1 + s.ot_night_pct / 100)));
}
/** the insurable wage of an insured employee: his own (or his base) kept between the minimum and the maximum */
export function insuredWage(base: number, own: number | null | undefined, s: PayrollSettings): number {
  return Math.min(Math.max(num(own) > 0 ? num(own) : num(base), s.ins_min_wage), s.ins_max_wage);
}
export function insuranceOf(base: number, own: number | null | undefined, insured: boolean, s: PayrollSettings) {
  if (!insured) return { wage: null as number | null, employee: 0, company: 0 };
  const wage = insuredWage(base, own, s);
  return { wage, employee: r2(wage * s.ins_employee_pct / 100), company: r2(wage * s.ins_company_pct / 100) };
}

export type RowInput = { otDay: number; otNight: number; bonus: number; deduction: number };
export const emptyInput = (): RowInput => ({ otDay: 0, otNight: 0, bonus: 0, deduction: 0 });

/** what the run shows for one employee before paying (the server repeats it when paying) */
export function rowFigures(r: RunRow, inp: RowInput, s: PayrollSettings) {
  const overtime = overtimeAmount(r.base, inp.otDay, inp.otNight, s);
  const adjBonus = num(r.adjustments?.bonus), adjPenalty = num(r.adjustments?.penalty);
  const bonus = r2(adjBonus + num(inp.bonus)), penalty = r2(adjPenalty + num(inp.deduction));
  const earnings = r2(num(r.attendance_amount) + num(r.allowances) + overtime + bonus);
  const insurance = num(r.insurance_employee);
  const beforeAdvance = r2(earnings - penalty - insurance);
  const advance = r2(Math.max(0, Math.min(num(r.advance_due), beforeAdvance)));
  const net = r2(beforeAdvance - advance);
  return { allowances: num(r.allowances), overtime, bonus, penalty, earnings, insurance, advance, net, absence: num(r.attendance_deduction) };
}

/** the figures of a salary already paid, split back into its parts */
export function paidFigures(p: PaidSalary) {
  const allowances = num(p.allowances), overtime = num(p.overtime_amount), insurance = num(p.insurance_employee);
  const bonus = r2(num(p.bonuses) - allowances - overtime);
  const penalty = r2(num(p.deductions) - insurance);
  const earnings = r2(num(p.attendance_amount) + allowances + overtime + bonus);
  return { allowances, overtime, insurance, bonus, penalty, earnings, advance: num(p.advance_deduct), net: num(p.net_salary),
    absence: num(p.attendance_deduction), company: num(p.insurance_company) };
}

export type Figures = { allowances: number; overtime: number; bonus: number; penalty: number; earnings: number; insurance: number; advance: number; net: number; absence: number };
export function runTotals(rows: { f: Figures; company: number }[]) {
  const t = { earnings: 0, deductions: 0, net: 0, company: 0 };
  for (const { f, company } of rows) {
    t.earnings += f.earnings; t.deductions += f.penalty + f.insurance + f.advance; t.net += f.net; t.company += company;
  }
  return { earnings: r2(t.earnings), deductions: r2(t.deductions), net: r2(t.net), company: r2(t.company) };
}

/** age from the Egyptian national id: digit 1 = century (2 → 19xx, 3 → 20xx), then YYMMDD */
export function ageFromNationalId(nid: string | null | undefined, asOf: string): number | null {
  const v = String(nid ?? "").trim();
  if (!/^[23]\d{13}$/.test(v)) return null;
  const y = (v[0] === "2" ? 1900 : 2000) + Number(v.slice(1, 3)), m = Number(v.slice(3, 5)), d = Number(v.slice(5, 7));
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const [ay, am, ad] = asOf.split("-").map(Number);
  return ay - y - (am < m || (am === m && ad < d) ? 1 : 0);
}
function monthsBetween(from: string, to: string): number {
  const [fy, fm, fd] = from.split("-").map(Number), [ty, tm, td] = to.split("-").map(Number);
  return (ty - fy) * 12 + (tm - fm) - (td < fd ? 1 : 0);
}
/** the yearly leave he is entitled to (labour law 14/2025): 0 before 6 months, the first year, from the second year,
 *  after 10 years or above 50 years of age (from the national id) */
export function leaveEntitlement(hireDate: string | null | undefined, nationalId: string | null | undefined, asOf: string, s: PayrollSettings) {
  const age = ageFromNationalId(nationalId, asOf);
  if (!hireDate) return { days: age !== null && age >= 50 ? s.leave_long : s.leave_second, rule: "بدون تاريخ تعيين" };
  const months = monthsBetween(hireDate, asOf);
  if (months >= 120) return { days: s.leave_long, rule: "بعد 10 سنوات" };
  if (age !== null && age >= 50) return { days: s.leave_long, rule: "فوق 50 سنة" };
  if (months >= 12) return { days: s.leave_second, rule: "من السنة الثانية" };
  if (months >= 6) return { days: s.leave_first, rule: "السنة الأولى" };
  return { days: 0, rule: "قبل 6 أشهر" };
}

const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
export const monthLabel = (m: string) => { const [y, mm] = m.split("-").map(Number); return `${MONTHS[(mm || 1) - 1]} ${y}`; };

export type SlipLine = { label: string; amount: number };
export type Slip = { earnings: SlipLine[]; deductions: SlipLine[]; totalEarnings: number; totalDeductions: number; net: number; company: number };

/** the payslip lines — from the paid salary when there is one, else from the run's figures */
export function slipOf(r: RunRow, inp: RowInput, s: PayrollSettings): Slip {
  const fmtH = (h: number) => (Number.isInteger(h) ? String(h) : h.toFixed(1));
  if (r.paid) {
    const p = paidFigures(r.paid);
    const dayH = num(r.paid.overtime_day_hours), nightH = num(r.paid.overtime_night_hours);
    const earnings = [
      { label: "المرتب الأساسي", amount: num(r.paid.base_salary) },
      ...(p.allowances ? [{ label: "البدلات", amount: p.allowances }] : []),
      ...(p.overtime ? [{ label: `إضافي${dayH ? ` ${fmtH(dayH)} ساعة نهارًا` : ""}${nightH ? ` ${fmtH(nightH)} ساعة ليلًا` : ""}`, amount: p.overtime }] : []),
      ...(p.bonus > 0 ? [{ label: "بونص", amount: p.bonus }] : []),
    ];
    const deductions = [
      ...(p.insurance ? [{ label: `تأمينات — حصة الموظف ${s.ins_employee_pct}% من ${num(r.paid.insured_wage).toLocaleString("en-US")}`, amount: p.insurance }] : []),
      ...(p.absence ? [{ label: "خصم الغياب", amount: p.absence }] : []),
      ...(p.penalty > 0 ? [{ label: "جزاءات وخصومات", amount: p.penalty }] : []),
      ...(p.advance ? [{ label: "قسط سلفة", amount: p.advance }] : []),
    ];
    const te = r2(earnings.reduce((a, x) => a + x.amount, 0)), td = r2(deductions.reduce((a, x) => a + x.amount, 0));
    return { earnings, deductions, totalEarnings: te, totalDeductions: td, net: p.net, company: p.company };
  }
  const f = rowFigures(r, inp, s);
  const earnings = [
    { label: "المرتب الأساسي", amount: num(r.base) },
    ...(num(r.allowances) ? [{ label: "البدلات", amount: num(r.allowances) }] : []),
    ...(f.overtime ? [{ label: `إضافي${inp.otDay ? ` ${fmtH(inp.otDay)} ساعة نهارًا` : ""}${inp.otNight ? ` ${fmtH(inp.otNight)} ساعة ليلًا` : ""}`, amount: f.overtime }] : []),
    ...(num(r.extra_amount) ? [{ label: `أيام إجازة اشتغلها (${num(r.extra_days)})`, amount: num(r.extra_amount) }] : []),
    ...(f.bonus ? [{ label: "بونص", amount: f.bonus }] : []),
  ];
  const deductions = [
    ...(f.insurance ? [{ label: `تأمينات — حصة الموظف ${s.ins_employee_pct}% من ${num(r.insured_wage).toLocaleString("en-US")}`, amount: f.insurance }] : []),
    ...(f.absence ? [{ label: "خصم الغياب", amount: f.absence }] : []),
    ...(f.penalty ? [{ label: "جزاءات وخصومات", amount: f.penalty }] : []),
    ...(f.advance ? [{ label: "قسط سلفة", amount: f.advance }] : []),
  ];
  const te = r2(earnings.reduce((a, x) => a + x.amount, 0)), td = r2(deductions.reduce((a, x) => a + x.amount, 0));
  return { earnings, deductions, totalEarnings: te, totalDeductions: td, net: r2(te - td), company: num(r.insurance_company) };
}

const esc = (t: unknown) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** one A4 payslip (several go one per page) */
export function payslipHtml(p: { company: string; branch: string; month: string; r: RunRow; slip: Slip; leave: { days: number; used: number } }): string {
  const rows = (xs: SlipLine[]) => xs.map((x) => `<tr><td>${esc(x.label)}</td><td class="n">${money(x.amount)}</td></tr>`).join("");
  return `<section class="slip">
    <header><div><h1>قسيمة راتب — ${esc(monthLabel(p.month))}</h1><div class="muted">${[p.company, p.branch].filter(Boolean).map(esc).join(" · ")}</div></div>
      <div class="who"><b>${esc(p.r.name)}</b>${p.r.job_title ? ` — ${esc(p.r.job_title)}` : ""}<div class="muted">${p.r.hire_date ? `تاريخ التعيين ${esc(p.r.hire_date)} · ` : ""}أيام العمل ${p.r.paid_days} من ${p.r.work_days}</div></div></header>
    <div class="cols">
      <table><thead><tr><th colspan="2" class="ok">الاستحقاقات</th></tr></thead><tbody>${rows(p.slip.earnings)}<tr class="t"><td>إجمالي الاستحقاقات</td><td class="n">${money(p.slip.totalEarnings)}</td></tr></tbody></table>
      <table><thead><tr><th colspan="2" class="bad">الخصومات</th></tr></thead><tbody>${rows(p.slip.deductions) || `<tr><td colspan="2" class="muted">لا يوجد</td></tr>`}<tr class="t"><td>إجمالي الخصومات</td><td class="n">${money(p.slip.totalDeductions)}</td></tr></tbody></table>
    </div>
    <div class="net"><span>صافي المرتب المستحق</span><b>${money(p.slip.net)} ج.م</b></div>
    <div class="facts"><div>رصيد الإجازات<b>${Math.max(0, p.leave.days - p.leave.used)} يومًا من ${p.leave.days}</b></div>
      <div>حصة الشركة في التأمينات<b>${money(p.slip.company)}</b></div><div>الحالة<b>${p.r.paid ? "مدفوع" : "لم يُصرف بعد"}</b></div></div>
    <div class="sign"><span>توقيع الموظف: ..................</span><span>توقيع المسؤول: ..................</span></div>
  </section>`;
}
export const PAYSLIP_CSS = `@media screen{body{padding-top:52px}}.slip{page-break-after:always;font-size:13px}.slip:last-child{page-break-after:auto}
.slip header{display:flex;justify-content:space-between;gap:16px;border-bottom:2px solid #000;padding-bottom:8px;margin-bottom:12px}
.slip h1{font-size:18px;margin:0}.slip .muted{color:#555;font-size:12px}.slip .who{text-align:left;line-height:1.8}
.slip .cols{display:grid;grid-template-columns:1fr 1fr;gap:18px}.slip table{width:100%;border-collapse:collapse}
.slip td,.slip th{padding:6px 4px;border-bottom:1px dashed #bbb;text-align:right}.slip td.n{text-align:left;white-space:nowrap;font-variant-numeric:tabular-nums}
.slip th.ok{color:#15803d}.slip th.bad{color:#b91c1c}.slip tr.t td{font-weight:800;border-bottom:1px solid #000}
.slip .net{margin-top:14px;padding:10px 14px;border:1.5px solid #000;border-radius:8px;display:flex;justify-content:space-between;font-size:16px}
.slip .net b{font-size:20px}.slip .facts{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:10px;text-align:center;font-size:12px}
.slip .facts div{border:1px solid #ccc;border-radius:8px;padding:6px}.slip .facts b{display:block;margin-top:2px}
.slip .sign{display:flex;justify-content:space-between;margin-top:26px;color:#555}`;
