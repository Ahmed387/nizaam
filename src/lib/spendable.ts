/**
 * 0363 (owner «طبق» 2026-12-10): what a branch may pay now from each vessel.
 * A vessel with a number set «مشترك لكل الفروع» in settings is ONE wallet for every branch: every branch pays from its
 * whole balance and receives on it. Cash and numbers «مخصص لفرع» stay the branch's own money.
 * The server's till guard (`check_treasury_balance`) uses the same rule, so the screen and the server say the same number.
 */
import { supabase } from "@/integrations/supabase/client";

export interface SpendRow { payment_method: string; shared: boolean; spendable: number | string; branch_part: number | string }
export interface Spend { shared: boolean; spendable: number; branchPart: number }
export type SpendMap = Record<string, Spend>;

export function spendMapOf(rows: SpendRow[] | null | undefined): SpendMap {
  const out: SpendMap = {};
  for (const r of rows ?? []) {
    out[r.payment_method] = { shared: !!r.shared, spendable: Number(r.spendable) || 0, branchPart: Number(r.branch_part) || 0 };
  }
  return out;
}

/** what can leave the branch through this method now (null while unknown) */
export function spendableOf(map: SpendMap | null | undefined, method: string): number | null {
  if (!map) return null;
  return map[method]?.spendable ?? 0;
}

/** plain numbers per method, the shape the sale / purchase screens keep (`wallets[method]`) */
export function spendNumbers(map: SpendMap): Record<string, number> {
  return Object.fromEntries(Object.entries(map).map(([k, v]) => [k, v.spendable]));
}

/** everything the branch may pay from now: its cash and dedicated vessels + every shared wallet */
export function spendTotal(map: SpendMap): number {
  return Math.round(Object.values(map).reduce((s, v) => s + v.spendable, 0) * 100) / 100;
}

/** «(محفظة مشتركة بين كل الفروع)» after the vessel name, nothing for the branch's own vessels */
export function sharedNote(map: SpendMap | null | undefined, method: string): string {
  return map?.[method]?.shared ? " (محفظة مشتركة بين كل الفروع)" : "";
}

/** the branch's own balances (`get_branch_wallet_balances` row) as a map — used when `branch_spendable` is not there yet */
export function spendMapFromWallets(row: Record<string, unknown> | null | undefined): SpendMap {
  const out: SpendMap = {};
  for (const [k, v] of Object.entries(row ?? {})) {
    if (!k.endsWith("_balance") || k === "total_balance") continue;
    const n = Number(v) || 0;
    out[k.slice(0, -8)] = { shared: false, spendable: n, branchPart: n };
  }
  return out;
}

export async function fetchSpendable(branchId: string): Promise<SpendMap> {
  const { data, error } = await (supabase.rpc as any)("branch_spendable", { p_branch: branchId });
  if (!error && Array.isArray(data) && data.length) return spendMapOf(data as SpendRow[]);
  // a database without 0363: the branch's own balances, as before
  const w = await (supabase.rpc as any)("get_branch_wallet_balances", { p_branch_id: branchId });
  if (w.error) throw w.error;
  return spendMapFromWallets(Array.isArray(w.data) ? w.data[0] : w.data);
}
