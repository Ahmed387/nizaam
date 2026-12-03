// «شريك جديد» (owner 2026-11-29, agreed steps). Pure — tested in partnerWizard.test.ts.
// Step 1: «موظف وشريك» or «شريك بس». Step 2:
//  موظف وشريك → existing_employee (pick him from the list) | new_employee (fill the partner fields, make his employee
//               account on the employees page, come back here to finish — he is then an existing employee)
//  شريك بس    → with_account (sign-in details + the fields) | no_account (the fields only)
// Every case: the name shown on the partner screen, partnership start, «يتحاسب من إمتى» (the first day his share of the
// profit counts; empty = from the partnership start), notes.
import { loginKind, normalizeEgPhone } from "@/lib/loginInput";

export type WizardCase = "existing_employee" | "new_employee" | "with_account" | "no_account";
export type WizardGroup = "employee" | "partner_only";

export const WIZARD_GROUPS: { key: WizardGroup; title: string; hint: string }[] = [
  { key: "employee", title: "موظف وشريك", hint: "يعمل في الشركة وهو شريك أيضًا" },
  { key: "partner_only", title: "شريك فقط", hint: "غير موظف لدينا" },
];

export const WIZARD_CASES: { key: WizardCase; group: WizardGroup; title: string; hint: string }[] = [
  { key: "existing_employee", group: "employee", title: "موظف موجود بالفعل", hint: "تختاره من قائمة الموظفين" },
  { key: "new_employee", group: "employee", title: "موظف وشريك جديد", hint: "تكتب بياناته هنا، وبعدين تعمله حساب في صفحة الموظفين وترجع تكمّل" },
  { key: "with_account", group: "partner_only", title: "بحساب إلكتروني", hint: "يدخل يتابع بوابة الشريك" },
  { key: "no_account", group: "partner_only", title: "بدون حساب", hint: "شريك برأس المال فقط ولن يدخل النظام" },
];
export const casesOf = (g: WizardGroup) => WIZARD_CASES.filter((c) => c.group === g);

export interface AccountInput { email: string; password: string; phone: string }

/** The one account form's check — null when it is fine. */
export function accountProblem(a: AccountInput): string | null {
  if (loginKind(a.email) !== "email") return "اكتب بريد إلكتروني صحيح (إجباري)";
  if (a.password.length < 8 || !/[A-Za-z]/.test(a.password) || !/[0-9]/.test(a.password)) return "كلمة السر يجب 8 حروف على الأقل وفيها حرف ورقم";
  if (a.phone.trim() && loginKind(a.phone) !== "phone") return "رقم الدخول يجب أن يبقى موبايل 11 رقم يبدأ بـ 01 (أو اتركه فارغ)";
  return null;
}

/** What the account form sends: lower-case email, normalised number or nothing. */
export function accountToSend(a: AccountInput): AccountInput {
  return { email: a.email.trim().toLowerCase(), password: a.password, phone: a.phone.trim() ? normalizeEgPhone(a.phone) : "" };
}

export interface WizardInput {
  kind: WizardCase;
  /** the name shown on the partner screen */
  name: string;
  employee_id: string | null;
  start_date: string;
  /** «يتحاسب من إمتى»: empty = from the partnership start */
  accounting_from: string;
  account: AccountInput;
}

/** The wizard's check for its case — null when it can go on. */
export function wizardProblem(w: WizardInput): string | null {
  if (w.kind === "existing_employee" && !w.employee_id) return "اختر الموظف";
  if (!w.name.trim()) return "اكتب الاسم الذي يظهر بيه في شاشة الشريك";
  if (!w.start_date) return "اختر بداية الشراكة";
  if (w.accounting_from && w.accounting_from < w.start_date) return "لا يمكن أن يسبق «يُحاسَب من» بداية الشراكة";
  if (w.kind === "with_account") return accountProblem(w.account);
  return null;
}

/** «موظف وشريك جديد»: what is kept while the owner makes the employee on the employees page. */
export interface WizardDraft { name: string; start_date: string; accounting_from: string; notes: string }
export const DRAFT_KEY = "partner-wizard-draft";
export function saveDraft(d: WizardDraft, store: Pick<Storage, "setItem"> = sessionStorage) {
  try { store.setItem(DRAFT_KEY, JSON.stringify(d)); } catch { /* private mode */ }
}
export function takeDraft(store: Pick<Storage, "getItem" | "removeItem"> = sessionStorage): WizardDraft | null {
  try {
    const raw = store.getItem(DRAFT_KEY);
    store.removeItem(DRAFT_KEY);
    const d = raw ? JSON.parse(raw) : null;
    return d && typeof d.name === "string" ? { name: d.name, start_date: d.start_date ?? "", accounting_from: d.accounting_from ?? "", notes: d.notes ?? "" } : null;
  } catch { return null; }
}
/** the employees page, opened to make him (it comes back with ?partner_employee=<id>) */
export const newEmployeeUrl = (name: string) => `/admin/employees?new=1&for_partner=1&name=${encodeURIComponent(name.trim())}`;
export const backToPartnerUrl = (employeeId: string) => `/admin/financial-position?tab=partners&partner_employee=${encodeURIComponent(employeeId)}`;
