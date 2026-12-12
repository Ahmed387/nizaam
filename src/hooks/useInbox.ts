import { fetchProvisionalCounts } from "@/lib/countProvisional";
import { useCallback, useEffect, useMemo, useState } from "react";
import { SHIFT_DIFFS_OR } from "@/lib/shiftClosingDiff";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { inboxVisible, inboxTotal, type InboxCat, type InboxWho } from "@/lib/inbox";

const TABLES = ["approval_requests", "discount_approval_requests", "advance_requests", "below_cost_requests",
  "stock_transfers", "treasury_transfers", "cashier_shifts", "branch_requests"];

/** 0321: «طلبات من الفروع» he answers — goods asked of a branch where he sends goods, money where he sends money */
export function branchRequestsFilter(goods: string[], money: string[]): string | null {
  const parts = [
    goods.length ? `and(kind.eq.goods,from_branch_id.in.(${goods.join(",")}))` : "",
    money.length ? `and(kind.eq.money,from_branch_id.in.(${money.join(",")}))` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(",") : null;
}

/**
 * «صندوق الوارد»: what this person decides and how many of each are waiting.
 * In a branch (branchId) only that branch's items; on the company pages every branch he works in.
 */
export function useInbox(branchId?: string | null) {
  const { user, tenantId, isOwner, isAdmin, hasRole, can, canInBranch } = useAuth();
  const [allBranches, setAllBranches] = useState<{ id: string; name: string }[]>([]);
  const [counts, setCounts] = useState<Partial<Record<InboxCat, number>>>({});

  useEffect(() => {
    if (!tenantId) return;
    supabase.from("branches").select("id, name").eq("tenant_id", tenantId).eq("is_active", true).eq("is_system", false)
      .then(({ data }) => setAllBranches((data ?? []) as any));
  }, [tenantId]);

  const scope = useMemo(() => (branchId ? allBranches.filter((b) => b.id === branchId) : allBranches), [allBranches, branchId]);
  const who: InboxWho = useMemo(() => ({
    isOwner, isAdmin, isBranchManager: hasRole("branch_manager"), can,
    stockBranches: scope.filter((b) => canInBranch("transfers.update", b.id)).map((b) => b.id),
    moneyBranches: scope.filter((b) => canInBranch("money_transfers.update", b.id)).map((b) => b.id),
    sendGoodsBranches: scope.filter((b) => canInBranch("transfers.create", b.id)).map((b) => b.id),
    sendMoneyBranches: scope.filter((b) => canInBranch("money_transfers.create", b.id)).map((b) => b.id),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [isOwner, isAdmin, hasRole, scope, user?.id]);
  const visible = useMemo(() => inboxVisible(who), [who]);
  const branchOf = useCallback((q: any) => (branchId ? q.eq("branch_id", branchId) : q), [branchId]);

  const load = useCallback(async () => {
    if (!tenantId || !user) return;
    const head = { count: "exact" as const, head: true };
    const none = Promise.resolve({ count: 0 } as any);
    const brOr = branchRequestsFilter(who.sendGoodsBranches ?? [], who.sendMoneyBranches ?? []);
    const [docs, voids, disc, adv, below, stock, money, shifts, breq, eta, prov] = await Promise.all([
      visible.docs ? branchOf(supabase.from("approval_requests").select("id", head).eq("tenant_id", tenantId).eq("status", "pending").neq("entity_type", "payment_void")) : none,
      visible.voids ? branchOf(supabase.from("approval_requests").select("id", head).eq("tenant_id", tenantId).eq("status", "pending").eq("entity_type", "payment_void")) : none,
      visible.discounts ? branchOf(supabase.from("discount_approval_requests").select("id", head).eq("tenant_id", tenantId).eq("status", "pending")) : none,
      visible.advances ? branchOf(supabase.from("advance_requests").select("id", head).eq("tenant_id", tenantId).in("status", ["pending_admin", "approved_pending_funds"] as any)) : none,
      visible.below_cost ? branchOf((supabase.from("below_cost_requests" as any) as any).select("id", head).eq("tenant_id", tenantId).eq("status", "pending")) : none,
      visible.stock_in ? supabase.from("stock_transfers").select("id", head).eq("status", "pending").in("to_branch_id", who.stockBranches) : none,
      visible.money_in ? supabase.from("treasury_transfers").select("id", head).in("to_branch_id", who.moneyBranches)
        .is("acknowledged_at", null).is("rejected_at", null).is("cancelled_at", null).or("approval_status.is.null,approval_status.not.in.(waiting,refused)") : none,
      visible.shift_diffs ? branchOf((supabase.from("cashier_shifts" as any) as any).select("id", head).or(SHIFT_DIFFS_OR)) : none,
      visible.branch_requests && brOr ? (supabase.from("branch_requests" as any) as any).select("id", head).eq("status", "pending").or(brOr) : none,
      // 0326: eta_outbox is read only through its RPC (no table grants); count = documents waiting for the owner
      visible.eta ? (supabase.rpc as any)("eta_outbox_list", { p_group: "ask", p_branch: null, p_limit: 1, p_offset: 0 })
        .then((r: any) => ({ count: r.error ? 0 : Number(r.data?.counts?.waiting_owner ?? 0) })) : none,
      visible.count_provisional ? fetchProvisionalCounts().then((r) => ({ count: r.length })) : none,
    ]);
    setCounts({ docs: docs.count ?? 0, voids: voids.count ?? 0, discounts: disc.count ?? 0, advances: adv.count ?? 0, below_cost: below.count ?? 0,
      stock_in: stock.count ?? 0, money_in: money.count ?? 0, shift_diffs: shifts.count ?? 0, branch_requests: breq.count ?? 0, eta: eta.count ?? 0, count_provisional: prov.count ?? 0 });
  }, [tenantId, user, visible, who, branchOf]);

  useEffect(() => { load(); }, [load]);
  useRealtimeRefresh(TABLES, load);

  /** `names`: every branch, to name the other side of a transfer / request */
  return { who, visible, counts, total: inboxTotal(visible, counts), reload: load, scope, names: allBranches };
}
