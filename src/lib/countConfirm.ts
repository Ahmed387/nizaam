/**
 * «تأكيد بعد الحركة» (migration 0411, owner «نفذ» 2026-12-18). An item counted, then sold / bought / returned / transferred
 * after its count, is counted again BLIND before approval. The server turns the new count back to the time of the first
 * count (count − moves since then) and compares: two counts that agree close it; round 1 disagreeing → recount (round 2);
 * round 2 disagreeing → the owner picks a figure or a third count; round 3 → the owner picks.
 */
import { supabase } from "@/integrations/supabase/client";

export type ConfirmResult = "pending" | "matched" | "recount" | "owner" | "decided" | "cancelled";

export interface ConfirmMove { kind: string; doc_number: string | null; doc_at: string; effect: number }

/** a counted line with moves after its count (or with a confirmation already) — `count_confirm_candidates` */
export interface ConfirmCandidate {
  item_id: string; product_code: string | null; product_name: string; unit: string | null;
  counted_at: string; recorded: boolean; first_count: number;
  moves: ConfirmMove[]; moved: number; moves_count: number;
  state: ConfirmResult | null; round: number | null;
}

/** the counter's list: names only — `count_confirm_pending` */
export interface ConfirmPendingItem {
  id: string; item_id: string; product_code: string | null; product_name: string; unit: string | null;
  brand?: string | null; model?: string | null; color?: string | null; product_type?: string | null; capacity?: string | null; size?: string | null;
  round: number;
}

/** one round with its figures — `count_confirm_results` */
export interface ConfirmRound {
  id: string; item_id: string; product_code: string | null; product_name: string; unit: string | null;
  round: number; since: string; first_count: number; reason: string | null;
  requested_by_name: string | null; requested_at: string;
  confirm_count: number | null; counted_by_name: string | null; counted_at: string | null;
  moves: number | null; moves_detail: ConfirmMove[] | null; as_of_first: number | null; expected: number | null;
  result: ConfirmResult; decided_qty: number | null; decided_note: string | null; line_now: number | null;
}

const rpc = (name: string, args: Record<string, unknown>) => (supabase.rpc as any)(name, args);
const num = (v: unknown) => (v == null ? null : Number(v));

export async function fetchConfirmCandidates(session: string): Promise<ConfirmCandidate[]> {
  const { data, error } = await rpc("count_confirm_candidates", { p_session: session });
  if (error) throw error;
  return ((data ?? []) as any[]).map((r) => ({ ...r, first_count: Number(r.first_count), moved: Number(r.moved), moves_count: Number(r.moves_count),
    moves: (r.moves ?? []).map((m: any) => ({ ...m, effect: Number(m.effect) })) }));
}
export async function requestConfirm(session: string, items: string[], reason: string) {
  const { data, error } = await rpc("count_confirm_request", { p_session: session, p_items: items, p_reason: reason || null });
  if (error) throw error;
  return data as { requested: number; skipped: number };
}
export async function fetchConfirmPending(session: string): Promise<{ status: string; items: ConfirmPendingItem[]; blocked: number }> {
  const { data, error } = await rpc("count_confirm_pending", { p_session: session });
  if (error) throw error;
  return { status: (data as any)?.status ?? "", items: ((data as any)?.items ?? []) as ConfirmPendingItem[], blocked: Number((data as any)?.blocked ?? 0) };
}
export async function submitConfirm(confirmation: string, qty: number) {
  const { error } = await rpc("count_confirm_submit", { p_confirmation: confirmation, p_qty: qty });
  if (error) throw error;
}
export async function fetchConfirmResults(session: string): Promise<ConfirmRound[]> {
  const { data, error } = await rpc("count_confirm_results", { p_session: session });
  if (error) throw error;
  return ((data ?? []) as any[]).map((r) => ({ ...r, first_count: Number(r.first_count), confirm_count: num(r.confirm_count), moves: num(r.moves),
    as_of_first: num(r.as_of_first), expected: num(r.expected), decided_qty: num(r.decided_qty), line_now: num(r.line_now),
    moves_detail: (r.moves_detail ?? null)?.map((m: any) => ({ ...m, effect: Number(m.effect) })) ?? null }));
}
export async function decideConfirm(confirmation: string, choice: { qty: number } | { recount: true }, note: string) {
  const args = "recount" in choice
    ? { p_confirmation: confirmation, p_qty: null, p_recount: true, p_note: note || null }
    : { p_confirmation: confirmation, p_qty: choice.qty, p_recount: false, p_note: note || null };
  const { error } = await rpc("count_confirm_decide", args);
  if (error) throw error;
}
export async function saveFirstCounterConfirms(v: boolean) {
  const { error } = await rpc("set_stock_count_settings", { p_first_counter_confirms: v });
  if (error) throw error;
}

/** words of an item's latest state (the badge on the line) */
export function confirmStateLabel(state: ConfirmResult | null | undefined, round?: number | null): string {
  switch (state) {
    case "pending": return round && round > 1 ? `رجع للعدّ (مرة ${round})` : "في انتظار التأكيد";
    case "owner": return "في انتظار قرار المالك";
    case "matched": return "تأكد ✓";
    case "decided": return "قرّر المالك ✓";
    case "recount": return "رجع للعدّ";
    default: return "";
  }
}
export const confirmIsOpen = (state: ConfirmResult | null | undefined) => state === "pending" || state === "owner";
export const confirmIsDone = (state: ConfirmResult | null | undefined) => state === "matched" || state === "decided";

/** what one round found, in words */
export function roundResultText(r: Pick<ConfirmRound, "result" | "round" | "decided_qty">): string {
  switch (r.result) {
    case "pending": return "لم يُعَدّ بعد";
    case "matched": return "مطابق";
    case "recount": return r.round >= 2 ? "غير مطابق — المالك طلب عدًّا آخر" : "غير مطابق — رجع للعدّ";
    case "owner": return "غير مطابق — في انتظار قرار المالك";
    case "decided": return `قرّر المالك: ${r.decided_qty ?? "—"}`;
    default: return "ملغى";
  }
}

/** the move kinds as the review page names them */
export const MOVE_KIND_LABEL: Record<string, string> = {
  sale: "بيع", purchase: "شراء", sale_return: "مرتجع بيع", purchase_return: "مرتجع شراء", transfer_out: "تحويل لفرع", transfer_in: "تحويل من فرع",
};

/** the figures the owner may pick for an item: the first count, then each round turned back to the first count's time */
export function ownerChoices(rounds: ConfirmRound[], itemId: string): { qty: number; label: string }[] {
  const mine = rounds.filter((r) => r.item_id === itemId && r.result !== "cancelled").sort((a, b) => a.round - b.round);
  if (!mine.length) return [];
  const out: { qty: number; label: string }[] = [{ qty: mine[0].first_count, label: `العدّ الأول: ${mine[0].first_count}` }];
  for (const r of mine) {
    if (r.as_of_first == null || r.confirm_count == null || r.as_of_first < 0) continue;
    const moved = r.moves ?? 0;
    const label = moved === 0
      ? `عدّ التأكيد ${r.round}: ${r.confirm_count}`
      : `عدّ التأكيد ${r.round}: ${r.confirm_count} على الرف — يساوي ${r.as_of_first} وقت العدّ الأول`;
    const same = out.find((o) => o.qty === r.as_of_first);
    if (same) same.label += ` — ويتفق معه عدّ التأكيد ${r.round}`;
    else out.push({ qty: r.as_of_first, label });
  }
  return out;
}
