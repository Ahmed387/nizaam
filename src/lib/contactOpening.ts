/**
 * «الرصيد الافتتاحي» of ONE account from the account form (migration 0307, owner 2026-11-30 «(ب)»).
 * Who: whoever has `contact_opening.update` — the company owner always, an employee only when the owner opened it for him.
 * The server (`set_contact_opening_balance`) posts only the DIFFERENCE from the current opening balance on 2026-01-01.
 * Sign kept by the server: + = مدين (لنا عنده), − = دائن (علينا له).
 * Example: «وجيه» 9,500 مدين → 10,000 مدين ⇒ only 500 is posted.
 */
import { supabase } from "@/integrations/supabase/client";

export const CONTACT_OPENING_KEY = "contact_opening.update";
export const OPENING_DATE_TEXT = "1/1/2026";

export type OpeningSide = "debit" | "credit";
export interface OpeningForm { amount: string; side: OpeningSide }

const num = (s: string) => Number(String(s ?? "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/,/g, "").trim());

/** the form for a stored opening balance (signed) */
export function openingFormOf(balance: number | null | undefined): OpeningForm {
  const b = Number(balance ?? 0) || 0;
  return { amount: b === 0 ? "" : String(Math.abs(b)), side: b < 0 ? "credit" : "debit" };
}

/** the signed value the form means (empty = 0) */
export function openingValueOf(form: OpeningForm): number {
  const a = form.amount.trim() === "" ? 0 : num(form.amount);
  const v = Math.round(a * 100) / 100;
  return v === 0 ? 0 : form.side === "credit" ? -v : v;
}

export function openingProblem(form: OpeningForm): string | null {
  if (form.amount.trim() === "") return null;
  const a = num(form.amount);
  if (!Number.isFinite(a)) return "الرصيد الافتتاحي يجب أن يكون رقم";
  if (a < 0) return "اكتب المبلغ دون إشارة سالب، واختر مدين أو دائن";
  return null;
}

export function openingChanged(form: OpeningForm, current: number | null | undefined): boolean {
  return openingValueOf(form) !== Math.round((Number(current ?? 0) || 0) * 100) / 100;
}

const sideText = (v: number, fmt: (n: number) => string) =>
  v === 0 ? "صفر" : `${fmt(Math.abs(v))} ${v > 0 ? "مدين (لنا لديه)" : "دائن (علينا له)"}`;

/** one line under the field: what will be posted */
export function openingEffect(form: OpeningForm, current: number | null | undefined, fmt: (n: number) => string): string | null {
  if (openingProblem(form) || !openingChanged(form, current)) return null;
  const now = Number(current ?? 0) || 0;
  const next = openingValueOf(form);
  return `${sideText(now, fmt)} ← ${sideText(next, fmt)} — سيتم تسجيل الفرق فقط: ${fmt(Math.abs(next - now))}`;
}

export async function saveContactOpening(contactId: string, form: OpeningForm): Promise<{ error: string | null }> {
  const v = openingValueOf(form);
  const { error } = await (supabase.rpc as any)("set_contact_opening_balance", {
    p_contact: contactId, p_amount: Math.abs(v), p_side: v < 0 ? "credit" : "debit",
  });
  return { error: error ? error.message : null };
}

export async function fetchContactOpening(contactId: string): Promise<number> {
  const { data } = await supabase.from("contacts").select("opening_balance").eq("id", contactId).maybeSingle();
  return Number((data as any)?.opening_balance ?? 0) || 0;
}
