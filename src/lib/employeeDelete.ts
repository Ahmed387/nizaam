/**
 * Deleting an employee (owner 2026-12-03 «لو الحذف فشل لأي سبب تطلعلي رسالة واضحة»): both screens (the employees
 * list and the employee page) call `admin-delete-employee` through here. A failure always shows WHY in Arabic —
 * the reason is read from the body of a non-2xx answer (supabase-js only says «non-2xx status code») — and success
 * is reported only after reading the employee back and finding him gone.
 */
import { supabase } from "@/integrations/supabase/client";
import { edgeErrorMessage } from "@/lib/edgeError";

const ARABIC = /[؀-ۿ]/;

export function deleteErrorText(raw: string | null | undefined): string {
  const m = String(raw ?? "").trim();
  let why: string;
  if (ARABIC.test(m)) why = m;
  else if (/unauthori[sz]ed|jwt|session/i.test(m)) why = "انتهت الجلسة — سجّل الدخول مرة أخرى ثم أعد المحاولة";
  else if (/forbidden/i.test(m)) why = "حذف الموظفين للمالك أو المدير فقط";
  else if (/failed to send|fetch|network|load failed/i.test(m)) why = "تعذر الاتصال بالخادم — تأكد من الإنترنت وأعد المحاولة";
  else if (/foreign key|violates/i.test(m)) why = "الموظف مرتبط بسجلات في النظام (رواتب / سلف / حركات) — أوقفه بدلاً من حذفه";
  else if (/non-2xx|status code/i.test(m)) why = "رفض الخادم الطلب — أعد المحاولة، وإن تكررت الرسالة أبلغ الدعم";
  else why = m ? `خطأ غير متوقع (${m.slice(0, 120)})` : "خطأ غير متوقع";
  return `لم يتم الحذف: ${why}`;
}

export async function deleteEmployee(employeeId: string): Promise<{ ok: true; warning?: string } | { ok: false; error: string }> {
  let reason: string | null = null;
  let warning: string | undefined;
  try {
    const { data, error } = await supabase.functions.invoke("admin-delete-employee", { body: { employee_id: employeeId } });
    reason = await edgeErrorMessage(error, data);
    warning = (data as any)?.warning || undefined;
  } catch (e) {
    reason = (e as Error)?.message ?? "network";
  }
  // never «تم الحذف» while he is still there
  const { data: still } = await supabase.from("employees").select("id").eq("id", employeeId).maybeSingle();
  if (still) return { ok: false, error: deleteErrorText(reason ?? "الموظف ما زال موجوداً في النظام — أعد المحاولة") };
  if (reason) return { ok: false, error: deleteErrorText(reason) };
  return warning ? { ok: true, warning } : { ok: true };
}
