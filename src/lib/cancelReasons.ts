/** «سبب الإلغاء» (owner 2026-12-09): every cancel asks for a reason, with one-click common reasons. Standard Arabic. */
export const CANCEL_REASONS = [
  "خطأ في المبلغ", "تسجيل مكرر", "حساب خطأ", "صنف خطأ", "تاريخ خطأ", "طريقة دفع خطأ", "تراجع العميل", "إدخال تجريبي",
] as const;

/** clicking a reason: an empty box takes it; a box that starts with a reason swaps that reason; else it is put first */
export function pickReason(current: string, reason: string, list: readonly string[] = CANCEL_REASONS): string {
  const v = current.trim();
  if (!v) return reason;
  const lead = list.find((r) => v === r || v.startsWith(`${r} — `));
  if (lead) return v === lead ? reason : `${reason}${v.slice(lead.length)}`;
  return `${reason} — ${v}`;
}

/** «سبب الرفض» of a request from another branch (owner 2026-12-09, hawala between branches) */
export const REJECT_REASONS = ["الحساب غير صحيح", "المبلغ غير صحيح", "لم تصل الفلوس", "طلب مكرر", "بيانات ناقصة"] as const;
