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
}
export interface VesselCountBoard { mode: VesselCountMode; is_owner: boolean; can_count: boolean; vessels: BoardVessel[]; counts: VesselCountRow[] }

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
  pending: "مستنية موافقة المالك", applied: "تمت التسوية", rejected: "مرفوضة", cancelled: "ملغية",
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
  branchId: string; method: string; actual: number; note?: string; date?: string | null; treatment?: Treatment | null; employeeId?: string | null; reason?: string;
}) {
  const { data, error } = await rpc("submit_vessel_count", {
    p_branch: a.branchId, p_method: a.method, p_actual: a.actual, p_note: a.note?.trim() || null, p_date: a.date || null,
    p_treatment: a.treatment || null, p_employee: a.employeeId || null, p_reason: a.reason?.trim() || null,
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
/** 0327: what an edit compares with — the count's own «في النظام» (read when it was counted) */
export interface VesselCountEditPreview { system_now: number; system_before: number; actual: number; difference: number; status: VesselCountStatus; from_allocation: boolean }
export async function vesselCountEditPreview(id: string): Promise<VesselCountEditPreview> {
  const { data, error } = await rpc("vessel_count_edit_preview", { p_id: id });
  if (error) throw error;
  return { ...(data as any), system_now: Number((data as any).system_now), system_before: Number((data as any).system_before),
    actual: Number((data as any).actual), difference: Number((data as any).difference) };
}
/** 0327: edit — waiting: in place; applied: the old one cancelled on its day and a new one on the same day */
export async function editVesselCount(a: { id: string; actual: number; reason: string; treatment?: Treatment | null; employeeId?: string | null; note?: string }) {
  const { data, error } = await rpc("edit_vessel_count", {
    p_id: a.id, p_actual: a.actual, p_reason: a.reason.trim(), p_treatment: a.treatment || null, p_employee: a.employeeId || null, p_note: a.note?.trim() || null,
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
