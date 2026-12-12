import { supabase } from "@/integrations/supabase/client";

/**
 * «تسوية الوعاء» (migration 0294): someone counts the money really in a vessel; the difference with the system is booked
 * in that vessel on the count's day so the system equals the money in hand. The owner chooses how each time.
 */
export type VesselCountMode = "owner" | "approval";
export type Treatment = "loss" | "employee" | "prior_years" | "gain";
export type VesselCountStatus = "pending" | "applied" | "rejected" | "cancelled";

export interface BoardVessel { method: string; label: string; balance: number }
export interface VesselCountRow {
  id: string; number: string; method: string; label: string; date: string;
  system: number; actual: number; difference: number; status: VesselCountStatus; treatment: Treatment | null;
  employee: string | null; note: string | null; reason: string | null; cancel_reason: string | null;
  counted_by: string | null; counted_at: string; decided_by: string | null; voucher: string | null;
  /** 0327: «بدل VC…» / «عُدّلت إلى VC…» */
  replaces?: string | null; replaced_by?: string | null;
  /** 0328: the counting moment (date + time) and what moved in the vessel before it since (≠ 0 → «راجع التسوية») */
  at?: string | null; drift?: number | null;
  /** 0347: the actual money spread on the vessel's numbers (set when the count is applied) */
  lines?: { id?: string; holder: string | null; number: string | null; target: number }[] | null;
  /** 0355: a count made by a shared-number count in another branch («VC… — الفرع») */
  parent?: string | null;
  /** 0357: a count on a SHARED wallet — shown in every branch; `home` = the counting branch when it is another one */
  shared?: boolean; home?: string | null;
  split_mode?: SplitMode | null; split_branch?: string | null; split_parts?: { branch_id: string; amount: number }[] | null;
  /** 0357: each other branch — its part moved to the counting branch and its share of the difference */
  shares?: { branch: string; branch_id: string; part: number; share: number; number: string }[] | null;
}
export type SplitMode = "equal" | "one" | "parts" | "own";
export interface VesselCountBoard { mode: VesselCountMode; is_owner: boolean; can_count: boolean; vessels: BoardVessel[]; counts: VesselCountRow[];
  /** 0357: the company's branches (the distribution screen) */
  branches?: { id: string; name: string }[] }

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** actual − system: negative = shortage (عجز), positive = surplus (زيادة). */
export function countDifference(system: number, actual: number): number {
  return round2(actual - system);
}

export interface TreatmentOption { value: Treatment; title: string; effect: string }

/** The choices for a difference: a shortage has 3, a surplus 2, an equal count none. */
export function treatmentOptions(diff: number): TreatmentOption[] {
  if (Math.abs(diff) < 0.01) return [];
  if (diff < 0) return [
    { value: "loss", title: "خسارة على الشركة", effect: "مصروف «عجز خزينة» — يقلّل ربح هذا الشهر" },
    { value: "employee", title: "على موظف", effect: "سلفة عليه — تُخصم من مرتبه ولا تؤثر على الربح" },
    { value: "prior_years", title: "على السنين التي فاتت", effect: "تسوية من غير ما تأثر على ربح هذه السنة (أرباح محتجزة)" },
  ];
  return [
    { value: "gain", title: "ربح", effect: "«إيرادات أخرى» — تزيد ربح هذا الشهر" },
    { value: "prior_years", title: "على السنين التي فاتت", effect: "تسوية من غير ما تأثر على ربح هذه السنة (أرباح محتجزة)" },
  ];
}

export const TREATMENT_LABEL: Record<Treatment, string> = {
  loss: "خسارة (عجز خزينة)", employee: "على موظف (سلفة)", prior_years: "على السنين التي فاتت", gain: "ربح (إيرادات أخرى)",
};
export const STATUS_LABEL: Record<VesselCountStatus, string> = {
  pending: "بانتظار موافقة المالك", applied: "تمت التسوية", rejected: "مرفوضة", cancelled: "ملغية",
};

/** The one line that says what the count does to the vessel. */
export function differenceText(diff: number, fmt: (n: number) => string): string {
  if (Math.abs(diff) < 0.01) return "مطابق — لا يوجد فرق";
  return diff < 0 ? `عجز ${fmt(Math.abs(diff))} — الوعاء سيقل بهذا المبلغ` : `زيادة ${fmt(diff)} — الوعاء سيزيد بهذا المبلغ`;
}

/** What blocks sending the count (null = ready). */
export function countProblem(o: {
  method: string; actual: string; isOwner: boolean; diff: number | null; treatment: Treatment | ""; employeeId: string; reason: string;
}): string | null {
  if (!o.method) return "اختر الوعاء";
  if (o.actual.trim() === "" || !(Number(o.actual) >= 0)) return "اكتب الأموال التي في الوعاء فعلاً (صفر أو أكثر)";
  if (!o.isOwner || o.diff === null || Math.abs(o.diff) < 0.01) return null;
  if (!o.treatment || !treatmentOptions(o.diff).some((t) => t.value === o.treatment)) return o.diff < 0 ? "اختر العجز سيتم تسجيله كيف" : "اختر الزيادة سيتم تسجيله كيف";
  if (o.treatment === "employee" && !o.employeeId) return "اختر الموظف الذي العجز عليه";
  if (!o.reason.trim()) return "اكتب سبب الفرق";
  return null;
}

const rpc = (fn: string, args: Record<string, unknown>) => (supabase.rpc as any)(fn, args);

export async function fetchVesselCountBoard(branchId: string): Promise<VesselCountBoard> {
  const { data, error } = await rpc("vessel_count_board", { p_branch: branchId });
  if (error) throw error;
  return data as VesselCountBoard;
}
export async function submitVesselCount(a: {
  branchId: string; method: string; actual: number; note?: string; date?: string | null; time?: string | null; treatment?: Treatment | null; employeeId?: string | null; reason?: string;
}) {
  const { data, error } = await rpc("submit_vessel_count", {
    p_branch: a.branchId, p_method: a.method, p_actual: a.actual, p_note: a.note?.trim() || null, p_date: a.date || null,
    p_treatment: a.treatment || null, p_employee: a.employeeId || null, p_reason: a.reason?.trim() || null,
    ...(a.time ? { p_time: a.time } : {}),
  });
  if (error) throw error;
  return data as { id: string; number: string; status: VesselCountStatus; difference: number; voucher?: string };
}
export async function decideVesselCount(a: { id: string; approve: boolean; treatment?: Treatment | null; employeeId?: string | null; reason: string }) {
  const { data, error } = await rpc("decide_vessel_count", {
    p_id: a.id, p_approve: a.approve, p_treatment: a.treatment || null, p_employee: a.employeeId || null, p_reason: a.reason.trim(),
  });
  if (error) throw error;
  return data as { number: string; status: VesselCountStatus; voucher?: string };
}
/** 0327/0328: what an edit compares with — the same vessel and moment → the count's own «في النظام»; another vessel / day /
 *  time → the vessel at that moment without the old count's own voucher */
export interface VesselCountEditPreview { system_now: number; system_before: number; actual: number; difference: number; status: VesselCountStatus;
  from_allocation: boolean; at?: string | null; new_at?: string | null; method?: string; label?: string; new_method?: string; new_label?: string }
export interface CountMove { date?: string | null; time?: string | null; method?: string | null }
export async function vesselCountEditPreview(id: string, move: CountMove = {}): Promise<VesselCountEditPreview> {
  const { data, error } = await rpc("vessel_count_edit_preview", { p_id: id,
    ...(move.date ? { p_date: move.date } : {}), ...(move.time ? { p_time: move.time } : {}), ...(move.method ? { p_method: move.method } : {}) });
  if (error) throw error;
  return { ...(data as any), system_now: Number((data as any).system_now), system_before: Number((data as any).system_before),
    actual: Number((data as any).actual), difference: Number((data as any).difference) };
}
/** 0327/0328: edit — waiting: in place; applied: the old one cancelled on its day and a new one (same or another vessel / day / time) */
export async function editVesselCount(a: { id: string; actual: number; reason: string; treatment?: Treatment | null; employeeId?: string | null; note?: string } & CountMove) {
  const { data, error } = await rpc("edit_vessel_count", {
    p_id: a.id, p_actual: a.actual, p_reason: a.reason.trim(), p_treatment: a.treatment || null, p_employee: a.employeeId || null, p_note: a.note?.trim() || null,
    ...(a.date ? { p_date: a.date } : {}), ...(a.time ? { p_time: a.time } : {}), ...(a.method ? { p_method: a.method } : {}),
  });
  if (error) throw error;
  return data as { number: string; status: VesselCountStatus; difference: number; voucher?: string; replaces?: string };
}

/** 0327: «قبل ← بعد» of an edit, line by line (only the lines that change) */
export function editDiffLines(o: { oldActual: number; oldDiff: number; oldTreatment: Treatment | null; newActual: number; systemNow: number;
  newTreatment: Treatment | "" }, fmt: (n: number) => string): { label: string; before: string; after: string }[] {
  const newDiff = countDifference(o.systemNow, o.newActual);
  const d = (x: number) => (Math.abs(x) < 0.01 ? "مطابق" : `${x < 0 ? "عجز" : "زيادة"} ${fmt(Math.abs(x))}`);
  const t = (x: Treatment | "" | null) => (x ? TREATMENT_LABEL[x] : "—");
  const lines = [
    { label: "الفعلي", before: fmt(o.oldActual), after: fmt(o.newActual) },
    { label: "الفرق", before: d(o.oldDiff), after: d(newDiff) },
    { label: "تم تسجيل كـ", before: t(o.oldTreatment), after: Math.abs(newDiff) < 0.01 ? "—" : t(o.newTreatment) },
  ];
  return lines.filter((l) => l.before !== l.after);
}

/** what blocks saving an edit (null = ready) */
export function editProblem(o: { status: VesselCountStatus; actual: string; diff: number | null; treatment: Treatment | ""; employeeId: string; reason: string;
  changed: boolean; fromAllocation: boolean }): string | null {
  if (o.fromAllocation) return "هذه التسوية جاءت من «توزيع على الأرقام» — ألغها وأعد التوزيع";
  if (o.actual.trim() === "" || !(Number(o.actual) >= 0)) return "اكتب الأموال التي في الوعاء فعلاً (صفر أو أكثر)";
  if (!o.changed) return "لم يتغير شيء";
  if (o.status === "pending") return null;
  if (o.diff !== null && Math.abs(o.diff) >= 0.01) {
    if (!o.treatment || !treatmentOptions(o.diff).some((t) => t.value === o.treatment)) return o.diff < 0 ? "اختر العجز سيتم تسجيله كيف" : "اختر الزيادة سيتم تسجيله كيف";
    if (o.treatment === "employee" && !o.employeeId) return "اختر الموظف الذي العجز عليه";
  }
  if (!o.reason.trim()) return "اكتب سبب التعديل";
  return null;
}
export async function cancelVesselCount(id: string, reason: string) {
  const { error } = await rpc("cancel_vessel_count", { p_id: id, p_reason: reason.trim() });
  if (error) throw error;
}
export async function fetchVesselCountMode(tenantId: string): Promise<VesselCountMode> {
  const { data } = await (supabase.from("settings") as any).select("value").eq("tenant_id", tenantId).eq("key", "vessel_count_mode").maybeSingle();
  return data?.value === "approval" ? "approval" : "owner";
}
export async function setVesselCountMode(mode: VesselCountMode) {
  const { error } = await rpc("set_vessel_count_mode", { p_mode: mode });
  if (error) throw error;
}

/** 0328: a vessel at a moment (the count / edit forms) */
export async function vesselBalancePreview(branchId: string, method: string, date?: string | null, time?: string | null): Promise<number> {
  const { data, error } = await rpc("vessel_balance_preview", { p_branch: branchId, p_method: method, p_date: date || null, p_time: time || null });
  if (error) throw error;
  return Number((data as any)?.balance ?? 0);
}

/** 0328: a moment as the Cairo day (YYYY-MM-DD) and time (HH:MM) */
export function cairoDayTime(iso: string | null | undefined): { day: string; time: string } {
  if (!iso) return { day: "", time: "" };
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
  const time = d.toLocaleTimeString("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false });
  return { day, time };
}

/** 0328: what the edit form changes in the count's place (null = nothing — the old «في النظام» stays) */
export function countMoveOf(old: { method: string; at?: string | null; date: string }, next: { method: string; day: string; time: string }): CountMove | null {
  const o = cairoDayTime(old.at);
  const oldDay = o.day || old.date;
  const sameMethod = next.method === old.method;
  const sameDay = next.day === oldDay;
  const sameTime = !next.time || next.time === o.time;
  if (sameMethod && sameDay && sameTime) return null;
  return { method: sameMethod ? null : next.method, date: next.day || null, time: next.time || null };
}

/** 0328: «قبل ← بعد» lines of the place (vessel / day / time) */
export function moveDiffLines(old: { label: string; at?: string | null; date: string }, next: { label: string; day: string; time: string },
  fmtDay: (d: string) => string): { label: string; before: string; after: string }[] {
  const o = cairoDayTime(old.at);
  const when = (day: string, time: string) => `${fmtDay(day)}${time ? ` — ${time}` : ""}`;
  return [
    { label: "الوعاء", before: old.label, after: next.label },
    { label: "وقت العدّ", before: when(o.day || old.date, o.time), after: when(next.day, next.time || o.time) },
  ].filter((l) => l.before !== l.after);
}

/** 0328: the count number of a vessel-count voucher (its reference is VC#####, its party «تسوية الوعاء»), else null */
export function countNumberOfVoucher(v: { reference_number?: string | null; party_name?: string | null; transferred_to?: string | null; transferred_from?: string | null } | null | undefined): string | null {
  const ref = (v?.reference_number ?? "").trim();
  if (!/^VC\d{5,}$/.test(ref)) return null;
  const marks = [v?.party_name, v?.transferred_to, v?.transferred_from].map((x) => (x ?? "").trim());
  return marks.includes("تسوية الوعاء") ? ref : null;
}
