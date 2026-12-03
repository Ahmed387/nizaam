/**
 * Cancelling a voucher = as if it never happened (owner 2026-12-03, migration 0313):
 * - `cancelEffectLines`: what the confirmation shows from `voucher_cancel_preview` (the number's balance, what was
 *   sent today / this month against the limits) — before → after;
 * - `dropCancelledPairs`: the till's «دخل / خرج» cards leave out a cancelled movement AND its reversal («إلغاء سند»).
 *   The reversal points at the voucher (or at the till row when there is none); a pair is dropped only when both
 *   rows are in the list, so the net stays right whatever the period.
 */
import { formatEGP } from "@/lib/format";

export const CANCEL_CATEGORY = "إلغاء سند";

export type CancelPreview = {
  voucher_number: string | null;
  type: string;
  amount: number | string;
  payment_method: string | null;
  account: null | {
    holder: string | null; number: string | null; balance_before: number | string; balance_after: number | string; is_send: boolean;
    daily_limit?: number | string | null; monthly_limit?: number | string | null;
    sent_today_before: number | string; sent_today_after: number | string; sent_month_before: number | string; sent_month_after: number | string;
  };
  fee?: null | { voucher_number: string | null; amount: number | string };
  kind?: string;
  blocked?: string | null;
};

export type EffectLine = { label: string; before: number; after: number };

const n = (x: unknown) => Number(x ?? 0) || 0;
const limit = (x: unknown) => formatEGP(n(x)).replace(/\s*ج\.م\s*/g, "").trim();

export function cancelEffectLines(p: CancelPreview): EffectLine[] {
  const a = p.account;
  if (!a) return [];
  const out: EffectLine[] = [{ label: `رصيد الرقم ${a.holder ?? ""} (${a.number ?? ""})`.replace(/\s+\(/, " ("), before: n(a.balance_before), after: n(a.balance_after) }];
  if (a.is_send) {
    out.push({ label: `المُرسل اليوم${a.daily_limit != null ? ` (الحد اليومي ${limit(a.daily_limit)})` : ""}`, before: n(a.sent_today_before), after: n(a.sent_today_after) });
    out.push({ label: `المُرسل هذا الشهر${a.monthly_limit != null ? ` (الحد الشهري ${limit(a.monthly_limit)})` : ""}`, before: n(a.sent_month_before), after: n(a.sent_month_after) });
  }
  return out;
}

export function dropCancelledPairs<T extends { id: string; category?: string | null; reference_id?: string | null }>(
  rows: T[], voucherTill: Record<string, string>,
): T[] {
  const ids = new Set(rows.map((r) => r.id));
  const drop = new Set<string>();
  for (const r of rows) {
    if (r.category !== CANCEL_CATEGORY || !r.reference_id) continue;
    const orig = voucherTill[r.reference_id] ?? r.reference_id;
    if (ids.has(orig) && !drop.has(orig)) { drop.add(orig); drop.add(r.id); }
  }
  return drop.size ? rows.filter((r) => !drop.has(r.id)) : rows;
}
