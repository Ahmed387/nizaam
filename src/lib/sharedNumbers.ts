/**
 * Shared / dedicated vessel numbers (migration 0339, owner «نفذ» 2026-12-08).
 * A number is «مشترك لكل الفروع» (one wallet: every branch sees its whole balance, its in / out of the period in every
 * branch and its last movement live) or «مخصص لفرع» (only that branch sees / uses it — its branch share is all of it).
 * Nothing here moves money: every movement stays in its own branch's till and books.
 */
import { supabase } from "@/integrations/supabase/client";
import type { AccountUsage } from "@/lib/vesselAccounts";
import type { AvailableBasis } from "@/lib/vesselAvailable";

/** one number's row of `vessel_account_last_moves` */
export interface NumberMove {
  id: string;
  scope_branch_id: string | null;
  scope_branch_name: string | null;
  last_branch_id: string | null;
  last_branch_name: string | null;
  last_date: string | null;
  last_at: string | null;
  last_amount: number | null;
  last_user: string | null;
  period_in: number;
  period_out: number;
  period_fee: number;
  fee_count: number;
}

export const isShared = (m?: Pick<NumberMove, "scope_branch_id"> | null) => !m?.scope_branch_id;

/** «مشترك» or «مخصص لشلبى» (the branch's name without «مكتب ومخزن» / «معرض» noise is the caller's choice) */
export function scopeLabel(m?: Pick<NumberMove, "scope_branch_id" | "scope_branch_name"> | null): string {
  return isShared(m) ? "مشترك" : `مخصص لـ ${(m?.scope_branch_name ?? "فرع").trim()}`;
}

/**
 * «المتاح للإرسال» of a number in a branch:
 *  - the company setting says «الحد فقط» → the limit only, whatever the number is;
 *  - a SHARED number → the lower of the limit and the WHOLE number (every branch) — owner: «نصيب الفرع» has no meaning on
 *    one wallet, so it counts as the whole number;
 *  - a dedicated number → the setting as before (the branch share = the number, since only that branch uses it).
 */
export function numberUsage(u: AccountUsage | undefined, basis: AvailableBasis, branchBalance: number, shared: boolean): AccountUsage | undefined {
  if (!u) return undefined;
  if (basis === "limit") return { ...u, balance: null };
  if (shared) return { ...u, balance_scope: "company" };
  if (basis === "branch") return { ...u, balance: branchBalance, balance_scope: "branch" };
  return { ...u, balance_scope: "company" };
}

const CAIRO = "Africa/Cairo";
/** «08/12/2026» in Cairo */
export function moveDate(m?: Pick<NumberMove, "last_at" | "last_date"> | null): string {
  if (!m) return "—";
  if (m.last_at) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: CAIRO, day: "2-digit", month: "2-digit", year: "numeric" })
      .formatToParts(new Date(m.last_at)).map((x) => [x.type, x.value]));
    return `${p.day}/${p.month}/${p.year}`;
  }
  if (m.last_date) { const [y, mo, d] = m.last_date.split("-"); return `${d}/${mo}/${y}`; }
  return "—";
}
/** «7:41 م» in Cairo */
export function moveTime(m?: Pick<NumberMove, "last_at"> | null): string {
  if (!m?.last_at) return "—";
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: CAIRO, hour: "numeric", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(m.last_at)).map((x) => [x.type, x.value]));
  const h = Number(p.hour) % 24;
  return `${h % 12 === 0 ? 12 : h % 12}:${p.minute} ${h < 12 ? "ص" : "م"}`;
}

/** the number's period: in every branch for a shared number, else the branch's own rows (what the card already has) */
export function numberPeriod<T extends { income: number; expense: number; fee: number; feeCount: number }>(
  m: NumberMove | undefined, shared: boolean, own: T,
): { income: number; expense: number; fee: number; feeCount: number } {
  if (!shared || !m) return own;
  return { income: Number(m.period_in) || 0, expense: Number(m.period_out) || 0, fee: Number(m.period_fee) || 0, feeCount: Number(m.fee_count) || 0 };
}

/** reads `vessel_account_last_moves`; an older database (no 0339) answers nothing → every number counts as shared */
export async function loadNumberMoves(from?: string, to?: string): Promise<NumberMove[]> {
  const { data, error } = await (supabase.rpc as any)("vessel_account_last_moves", { p_ids: null, p_from: from || null, p_to: to || null });
  if (error) return [];
  return (data ?? []) as NumberMove[];
}
