import { supabase } from "@/integrations/supabase/client";
import { REVERSAL_CATEGORIES } from "@/lib/treasuryReversals";

/** «الحركات النشطة / الملغاة» on the till page (owner 2026-12-09): one switch above the tabs, like the documents page.
 *  النشطة = what really happened; الملغاة = every reversal row and the row it cancelled. Balances and cards keep every row. */
export type TreasuryView = "active" | "cancelled";

/** ?view=cancelled — and the old «الحركات العكسية والإلغاءات» tab (?tab=reversals) opens «الملغاة» */
export const treasuryViewOf = (view: string | null, tab: string | null): TreasuryView =>
  view === "cancelled" || tab === "reversals" ? "cancelled" : "active";

/** Narrows a treasury query to the view. `originals` = ids of the rows a reversal cancelled; `reversalIn` = the
 *  reversal categories as a PostgREST list «("a","b")». */
export function applyTreasuryView(q: any, view: TreasuryView, originals: string[], reversalIn: string) {
  const ids = originals.length ? `(${originals.join(",")})` : "";
  if (view === "active") {
    let tq = q.not("category", "in", reversalIn);
    if (ids) tq = tq.not("id", "in", ids);
    return tq;
  }
  return q.or([`category.in.${reversalIn}`, ...(ids ? [`id.in.${ids}`] : [])].join(","));
}

/** a transfer between branches that was refused / rejected / cancelled belongs to «الملغاة» */
const DEAD_TRANSFER = new Set(["rejected", "refused", "cancelled"]);
export const transferInView = (state: string, view: TreasuryView) => DEAD_TRANSFER.has(state) === (view === "cancelled");
export const vesselTransferInView = (status: string, view: TreasuryView) => (status === "cancelled") === (view === "cancelled");
/** «تسويات الأوعية» (owner 2026-12-10 «الشكل العام واحد»): a cancelled or refused count lives in «الملغاة», pending / done in «النشطة» */
export const vesselCountInView = (status: string, view: TreasuryView) => (status === "cancelled" || status === "rejected") === (view === "cancelled");

/** ids of this branch's till rows that a reversal cancelled: the row of every cancelled voucher, and a row that shares
 *  its document (reference_id) with a reversal that cancels a whole document (a cancelled return, money back on a cancelled invoice).
 *  Reasons come from the voucher (cancel_reason), keyed by the original row id AND by the voucher id. */
export async function loadCancelledOriginals(branchId: string): Promise<{ ids: string[]; reasons: Record<string, string> }> {
  const reasons: Record<string, string> = {};
  const ids = new Set<string>();
  const { data: vs } = await supabase.from("vouchers").select("id,treasury_id,cancel_reason")
    .eq("branch_id", branchId).eq("status", "cancelled").not("treasury_id", "is", null).limit(5000);
  for (const v of (vs ?? []) as any[]) {
    ids.add(v.treasury_id);
    if (v.cancel_reason) { reasons[v.treasury_id] = v.cancel_reason; reasons[v.id] = v.cancel_reason; }
  }
  // only kinds that cancel the WHOLE document (a voided payment leaves the invoice's other payments standing)
  const others = ["return_cancel", "purchase_return_cancel", "sales_refund"];
  const { data: rev } = await supabase.from("treasury").select("reference_id")
    .eq("branch_id", branchId).in("category", others).not("reference_id", "is", null).limit(5000);
  const refs = [...new Set(((rev ?? []) as any[]).map((r) => r.reference_id as string))];
  for (let i = 0; i < refs.length; i += 150) {
    const { data: orig } = await supabase.from("treasury").select("id,category")
      .eq("branch_id", branchId).in("reference_id", refs.slice(i, i + 150)).limit(5000);
    for (const o of (orig ?? []) as any[]) if (!REVERSAL_CATEGORIES.includes(o.category)) ids.add(o.id);
  }
  return { ids: [...ids], reasons };
}
