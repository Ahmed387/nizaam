// «شريك جديد» in four cases (owner 2026-11-29). Pure — tested in partnerWizard.test.ts.
//  existing_employee — an employee already with us becomes «موظف وشريك» (his own login, if any, opens the portal too).
//  new_employee      — a new employee (with an account) is made first, then he becomes «موظف وشريك».
//  with_account      — a partner who is not an employee, with his own sign-in (portal only).
//  no_account        — a partner with money only; no sign-in at all.
// One account form everywhere: email required (lower-case), password 8+ with a letter and a digit, mobile optional.
import { loginKind, normalizeEgPhone } from "@/lib/loginInput";

export type WizardCase = "existing_employee" | "new_employee" | "with_account" | "no_account";

export const WIZARD_CASES: { key: WizardCase; title: string; hint: string }[] = [
  { key: "existing_employee", title: "موظف موجود", hint: "شغال عندنا بالفعل وعايز تخليه شريك" },
  { key: "new_employee", title: "موظف جديد + شريك", hint: "جاي يشتغل ويشارك — يتعمله موظف وحساب وشريك مرة واحدة" },
  { key: "with_account", title: "شريك بحساب", hint: "مش موظف، بس هيدخل يتابع بوابة الشريك" },
  { key: "no_account", title: "شريك من غير حساب", hint: "شريك بفلوسه بس ومش هيدخل السيستم" },
];

export interface AccountInput { email: string; password: string; phone: string }

/** The one account form's check — null when it is fine. */
export function accountProblem(a: AccountInput): string | null {
  if (loginKind(a.email) !== "email") return "اكتب إيميل صحيح (إجباري)";
  if (a.password.length < 8 || !/[A-Za-z]/.test(a.password) || !/[0-9]/.test(a.password)) return "كلمة السر لازم 8 حروف على الأقل وفيها حرف ورقم";
  if (a.phone.trim() && loginKind(a.phone) !== "phone") return "رقم الدخول لازم يبقى موبايل 11 رقم بيبدأ بـ 01 (أو سيبه فاضي)";
  return null;
}

/** What the account form sends: lower-case email, normalised number or nothing. */
export function accountToSend(a: AccountInput): AccountInput {
  return { email: a.email.trim().toLowerCase(), password: a.password, phone: a.phone.trim() ? normalizeEgPhone(a.phone) : "" };
}

export interface WizardInput {
  kind: WizardCase;
  name: string;
  employee_id: string | null;
  job_title: string;
  branch_id: string;
  role: string;
  account: AccountInput;
}

/** The wizard's check for its case — null when it can be saved. */
export function wizardProblem(w: WizardInput): string | null {
  if (w.kind === "existing_employee") return w.employee_id ? null : "اختار الموظف";
  if (!w.name.trim()) return "اكتب الاسم";
  if (w.kind === "new_employee") {
    if (!w.job_title.trim()) return "اكتب الوظيفة";
    if (!w.branch_id) return "اختار الفرع";
    if (!w.role) return "اختار دوره في السيستم";
    return accountProblem(w.account);
  }
  if (w.kind === "with_account") return accountProblem(w.account);
  return null;
}

/** The ready roles a new employee-partner may get here (never owner / admin / platform roles). */
export const WIZARD_ROLES = ["branch_manager", "accountant", "cashier", "warehouse", "supervisor", "viewer"] as const;
