/** «مين بيفتح وردية» (0381, owner 2026-12-13): per branch, who opens a shift (default) and who works without one. */
import { supabase } from "@/integrations/supabase/client";

export type ShiftPerson = { user_id: string; name: string; job: string; role: string | null; opens: boolean };
export const ROLE_AR: Record<string, string> = { branch_manager: "مدير فرع", cashier: "كاشير", warehouse: "أمين مخزن", employee: "موظف", worker: "عامل" };
export const personRole = (p: ShiftPerson) => p.job || (p.role ? ROLE_AR[p.role] ?? p.role : "—");
export const personRule = (opens: boolean) => opens
  ? "يفتح وردية ويعدّ الدرج قبل أي صفحة — النقدي الذي يسجّله يدخل درجه"
  : "يعمل بدون وردية — إذا كانت وردية غيره مفتوحة يُسأل «من الدرج؟» في كل حركة نقدية";

export async function fetchShiftPeople(branchId: string): Promise<ShiftPerson[]> {
  const { data, error } = await (supabase.rpc as any)("shift_people", { p_branch: branchId });
  if (error) throw error;
  return ((data ?? []) as any[]).map((x) => ({ user_id: x.user_id, name: x.name ?? "—", job: x.job ?? "", role: x.role ?? null, opens: x.opens !== false }));
}
export async function setShiftRequired(branchId: string, userId: string, required: boolean) {
  const { error } = await (supabase.rpc as any)("set_shift_required", { p_branch: branchId, p_user: userId, p_required: required });
  if (error) throw error;
}
