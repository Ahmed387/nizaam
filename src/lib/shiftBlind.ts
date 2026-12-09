import { supabase } from "@/integrations/supabase/client";

/**
 * 0345 (owner «طبق» 2026-12-09):
 * - «إخفاء المتوقع عن الكاشير»: a company switch + a per-branch override. A blind cashier types what he counted; the server
 *   answers only «مطابق / غير مطابق». A mismatch asks him to count again; the SAME number typed twice goes through, and the
 *   screen then says «المفترض في الدرج X — تم إرسال إشعار إلى المسؤول».
 * - «مدة الطلبات»: hours per request kind; an empty box = the request waits until someone answers.
 */
export type CountKind = "open" | "takeover" | "close";
export type BlindMode = "inherit" | "hidden" | "shown";
export type BlindState = { company: boolean; can_edit: boolean; branches: { branch_id: string; name: string; mode: BlindMode; hidden: boolean }[] };

/** what the screen does after the server compared the count */
export type BlindDecision = { go: true } | { go: false; first: number; message: string };

/**
 * @param counted what he typed now
 * @param match the server's answer for this number
 * @param previous the number he typed last time that did NOT match (null on the first try)
 */
export function blindStep(counted: number, match: boolean, previous: number | null): BlindDecision {
  if (match) return { go: true };
  if (previous !== null && Math.abs(previous - counted) < 0.005) return { go: true };
  return { go: false, first: counted, message: "المبلغ غير مطابق — عدّ الدرج مرة أخرى واكتبه" };
}

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** the line the cashier reads after confirming a different number twice */
export function blindResultText(expected: number | null | undefined, counted: number): string | null {
  if (expected == null || Math.abs(Number(expected) - counted) < 0.005) return null;
  return `المفترض في الدرج ${money(Number(expected))} — تم إرسال إشعار إلى المسؤول`;
}

export const BLIND_MODE_LABEL: Record<BlindMode, string> = { inherit: "مثل الشركة", hidden: "مُخفي", shown: "ظاهر" };

export async function fetchShiftCountView(branchId: string): Promise<{ blind: boolean }> {
  const { data, error } = await (supabase.rpc as any)("shift_count_view", { p_branch: branchId });
  if (error) throw error;
  return { blind: !!(data as any)?.blind };
}
export async function shiftCountCheck(kind: CountKind, branchId: string, shiftId: string | null, counted: number): Promise<boolean> {
  const { data, error } = await (supabase.rpc as any)("shift_count_check", { p_kind: kind, p_branch: branchId, p_shift: shiftId, p_counted: counted });
  if (error) throw error;
  return !!(data as any)?.match;
}
export async function fetchBlindState(): Promise<BlindState> {
  const { data, error } = await (supabase.rpc as any)("shift_blind_state");
  if (error) throw error;
  return data as BlindState;
}
export async function setBlindMode(branchId: string | null, mode: BlindMode): Promise<BlindState> {
  const { data, error } = await (supabase.rpc as any)("set_shift_blind_count", { p_branch: branchId, p_mode: mode });
  if (error) throw error;
  return data as BlindState;
}
export async function cancelShiftDiff(shiftId: string, moment: "opening" | "closing", reason?: string | null) {
  const { error } = await (supabase.rpc as any)("cancel_shift_diff", { p_shift: shiftId, p_moment: moment, p_reason: reason ?? null });
  if (error) throw error;
}

// ── «مدة الطلبات» ──
export type ExpiryKind = "doc_edit" | "discount" | "below_cost" | "advance" | "branch_request" | "contact_transfer" | "stock_transfer" | "treasury_transfer" | "shift_diff";
export const EXPIRY_KINDS: { kind: ExpiryKind; label: string; effect: string; moves?: boolean }[] = [
  { kind: "doc_edit", label: "تعديل أو إلغاء مستند", effect: "يُلغى الطلب ويبقى المستند كما هو." },
  { kind: "discount", label: "طلب خصم", effect: "يُلغى الطلب ولا يُطبق الخصم." },
  { kind: "below_cost", label: "بيع تحت التكلفة", effect: "يُلغى الطلب ولا يُسمح بالبيع تحت التكلفة." },
  { kind: "advance", label: "طلب سلفة", effect: "يُلغى الطلب ولا يُصرف شيء." },
  { kind: "branch_request", label: "طلب أموال أو بضاعة من فرع", effect: "يُلغى الطلب ولا يتحرك شيء." },
  { kind: "contact_transfer", label: "حوالة مع فرع آخر تنتظر الموافقة", effect: "تُلغى الحوالة ولا يتحرك أي مبلغ." },
  { kind: "shift_diff", label: "فرق عهدة وردية", effect: "يُلغى الفرق بلا أي حركة، ولا يدخل ملف الموظف." },
  { kind: "stock_transfer", label: "استلام بضاعة من فرع", effect: "البضاعة ترجع لمخزن الفرع الذي أرسلها.", moves: true },
  { kind: "treasury_transfer", label: "استلام تحويل أموال من فرع", effect: "المبلغ يرجع لخزينة الفرع الذي أرسله.", moves: true },
];
export type ExpiryUnit = "hours" | "days";
/** the box value → hours sent to the server; empty / 0 = never expires */
export function toHours(value: string, unit: ExpiryUnit): number | null {
  const n = Number(String(value).trim());
  if (!String(value).trim() || !Number.isFinite(n) || n <= 0) return null;
  return Math.round((unit === "days" ? n * 24 : n) * 100) / 100;
}
/** hours from the server → what the box shows (whole days shown as days) */
export function fromHours(hours: number | null | undefined): { value: string; unit: ExpiryUnit } {
  if (!hours) return { value: "", unit: "hours" };
  return hours % 24 === 0 ? { value: String(hours / 24), unit: "days" } : { value: String(hours), unit: "hours" };
}
export function expiryProblem(value: string, unit: ExpiryUnit): string | null {
  if (!String(value).trim()) return null;
  const h = toHours(value, unit);
  if (h === null) return "اكتب رقماً أكبر من صفر أو اترك الخانة فارغة";
  if (h > 24 * 90) return "أقصى مدة 90 يوماً";
  return null;
}
export async function fetchRequestExpiry(): Promise<{ can_edit: boolean; rows: { kind: ExpiryKind; hours: number }[]; last: any }> {
  const { data, error } = await (supabase.rpc as any)("request_expiry_get");
  if (error) throw error;
  return data as any;
}
export async function saveRequestExpiry(rows: { kind: ExpiryKind; hours: number | null }[]) {
  const { data, error } = await (supabase.rpc as any)("set_request_expiry", { p_rows: rows });
  if (error) throw error;
  return data as any;
}

export type ClosedRequest = { kind: string; kind_label: string; ref_id: string; branch_name: string | null; title: string | null; requested_by: string | null;
  created_at: string; decided_at: string | null; outcome: string; reason: string | null };
export async function fetchClosedRequests(days = 90): Promise<ClosedRequest[]> {
  const { data, error } = await (supabase.rpc as any)("inbox_closed_requests", { p_days: days });
  if (error) throw error;
  return (data ?? []) as ClosedRequest[];
}
