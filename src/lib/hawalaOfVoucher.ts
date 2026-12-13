// A voucher that belongs to a «حوالة بين حسابين» (0333) is never cancelled alone (trigger a0_guard_contact_transfer_voucher):
// owner 2026-12-13 (choice أ): «إلغاء» on such a voucher opens «إلغاء الحوالة …» at once, with BOTH vouchers shown, and
// cancels the whole transfer through `cancel_contact_transfer` — instead of letting the person fill the voucher's cancel
// screen and refusing it at the end.
import { supabase } from "@/integrations/supabase/client";

export type HawalaOfVoucher = {
  id: string; number: string; amount: number; branchId: string;
  vouchers: { id: string; number: string; type: string; party: string | null }[];
};

/** the active transfer a voucher belongs to, or null (any read error = null: the ordinary voucher cancel goes on) */
export async function findHawalaOfVoucher(voucherId: string): Promise<HawalaOfVoucher | null> {
  const { data, error } = await (supabase.from("contact_transfers" as any) as any)
    .select("id, transfer_number, amount, branch_id, from_voucher_id, to_voucher_id")
    .eq("status", "active")
    .or(`from_voucher_id.eq.${voucherId},to_voucher_id.eq.${voucherId}`)
    .limit(1).maybeSingle();
  if (error || !data) return null;
  const ids = [data.from_voucher_id, data.to_voucher_id].filter(Boolean);
  const { data: vs } = await (supabase.from("vouchers" as any) as any).select("id, voucher_number, type, party_name").in("id", ids);
  return hawalaShape(data, vs ?? []);
}

/** pure: the transfer row + its vouchers → what the dialog shows (receipt first, like the till lists them) */
export function hawalaShape(t: { id: string; transfer_number: string; amount: number | string; branch_id: string; from_voucher_id?: string | null; to_voucher_id?: string | null },
  vs: { id: string; voucher_number: string | null; type: string; party_name?: string | null }[]): HawalaOfVoucher {
  const order = [t.from_voucher_id, t.to_voucher_id];
  const vouchers = vs
    .map((v) => ({ id: v.id, number: v.voucher_number ?? "—", type: v.type, party: v.party_name ?? null }))
    .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  return { id: t.id, number: t.transfer_number, amount: Number(t.amount ?? 0), branchId: t.branch_id, vouchers };
}

/** «سند قبض RV-8042 — جارى» */
export function hawalaVoucherLine(v: HawalaOfVoucher["vouchers"][number]) {
  return `${v.type === "receipt" ? "سند قبض" : "سند صرف"} ${v.number}${v.party ? ` — ${v.party}` : ""}`;
}
