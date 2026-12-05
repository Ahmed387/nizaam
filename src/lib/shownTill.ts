import { supabase } from "@/integrations/supabase/client";
import { loadAllPaymentMethods } from "@/lib/paymentMethods";
import { disabledVesselKeys, totalWithoutDisabled } from "@/lib/disabledVessels";

/**
 * A branch's till total as the screens show it: `get_branch_wallet_balances.total_balance` without the vessels switched
 * off (owner 2026-12-05, answer «(أ)»: a vessel switched off leaves the screens with its balance; reports keep it).
 * With no vessel off it is the total itself, and no extra read is made.
 */
export async function shownTillTotal(branchId: string, total: number): Promise<number> {
  const off = disabledVesselKeys(await loadAllPaymentMethods().catch(() => []));
  if (!off.length) return Number(total) || 0;
  const { data } = await (supabase.rpc as any)("vessel_account_balances", { p_branch: branchId });
  const rows = ((data ?? []) as { payment_method: string; balance: number | string }[]);
  return totalWithoutDisabled(total, off, (m) => rows.filter((r) => r.payment_method === m).reduce((t, r) => t + (Number(r.balance) || 0), 0));
}
