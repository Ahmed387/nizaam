/**
 * «توظيف الشريك» (owner 2026-11-30; server `hire_partner`, migration 0304): a partner who is only a partner becomes
 * «موظف وشريك» — either linked to an employee who already exists, or as a new employee (job title, branch, role, salary,
 * hire date). When he already has a partner login, the new employee uses that SAME login (no new account).
 * Example: «الحاج ناصر» (شريك بس، عنده دخول شريك) → وظيفة «مشرف» في شلبى بمرتب 5,000 → employee with his login.
 */
import { supabase } from "@/integrations/supabase/client";

export const HIRE_ROLES = [
  { value: "supervisor", label: "مشرف" },
  { value: "cashier", label: "كاشير" },
  { value: "warehouse", label: "مخزن" },
  { value: "worker", label: "عامل" },
  { value: "driver", label: "سائق" },
] as const;

export type HireMode = "existing" | "new";
export interface HireForm {
  mode: HireMode;
  employee_id: string;
  job_title: string;
  branch_id: string;
  role: string;
  salary: string;
  hire_date: string;
}

export const emptyHireForm = (today: string): HireForm => ({
  mode: "new", employee_id: "", job_title: "", branch_id: "", role: "worker", salary: "", hire_date: today,
});

export function hireProblem(f: HireForm): string | null {
  const s = f.salary.trim() === "" ? 0 : Number(f.salary);
  if (!Number.isFinite(s) || s < 0) return "المرتب لازم يكون رقم موجب";
  if (f.mode === "existing") return f.employee_id ? null : "اختار الموظف";
  if (!f.job_title.trim()) return "اكتب المسمى الوظيفي";
  if (!f.branch_id) return "اختار الفرع";
  if (!HIRE_ROLES.some((r) => r.value === f.role)) return "اختار الدور";
  if (!f.hire_date) return "اختار تاريخ التعيين";
  return null;
}

export function hirePayload(f: HireForm): Record<string, unknown> {
  const salary = f.salary.trim() === "" ? 0 : Number(f.salary);
  return f.mode === "existing"
    ? { employee_id: f.employee_id, salary }
    : { job_title: f.job_title.trim(), branch_id: f.branch_id, role: f.role, salary, hire_date: f.hire_date };
}

export async function hirePartner(partnerId: string, f: HireForm): Promise<{ error: string | null }> {
  const { error } = await (supabase.rpc as any)("hire_partner", { p_partner: partnerId, p: hirePayload(f) });
  return { error: error ? error.message : null };
}
