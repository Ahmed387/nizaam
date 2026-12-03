// The one sign-in field (owner 2026-11-29): an email or an Egyptian mobile number. Pure — tested in loginInput.test.ts.
// The browser only checks the shape; turning a number into the account's email happens on the server (guarded-login).

const AR = "٠١٢٣٤٥٦٧٨٩", FA = "۰۱۲۳۴۵۶۷۸۹";

/** Arabic / Persian digits → 0-9, then only digits; 0020… / 20… / 1… → 01… (same rule as `normalize_eg_phone`). */
export function normalizeEgPhone(text: string): string {
  const d = (text ?? "")
    .replace(/[٠-٩]/g, (c) => String(AR.indexOf(c)))
    .replace(/[۰-۹]/g, (c) => String(FA.indexOf(c)))
    .replace(/\D/g, "");
  if (/^0020/.test(d) && d.length === 14) return "0" + d.slice(4);
  if (/^20/.test(d) && d.length === 12) return "0" + d.slice(2);
  if (/^1/.test(d) && d.length === 10) return "0" + d;
  return d;
}

export type LoginKind = "email" | "phone" | "empty" | "bad";

/** What was typed: an email (has «@»), a mobile number (01XXXXXXXXX after normalising), or neither. */
export function loginKind(text: string): LoginKind {
  const t = (text ?? "").trim();
  if (!t) return "empty";
  if (t.includes("@")) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? "email" : "bad";
  return /^01[0-9]{9}$/.test(normalizeEgPhone(t)) ? "phone" : "bad";
}

/** What is sent: a lower-case email, or the normalised number. */
export function loginToSend(text: string): string {
  const k = loginKind(text);
  if (k === "email") return text.trim().toLowerCase();
  if (k === "phone") return normalizeEgPhone(text);
  return text.trim();
}

/** The one reply of «نسيت كلمة السر» — the same whether the email exists or not. */
export const FORGOT_REPLY = "لو هذا البريد الإلكتروني مسجل لدينا سيصلك رابط تغيير كلمة السر خلال دقايق — بص على البريد والـ Spam.";
