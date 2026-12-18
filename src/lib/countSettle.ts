/**
 * «تسوية جماعية» (migration 0412, owner «نفذ» 2026-12-19): the approval of a count from «تقرير فروقات الجرد», with every
 * item that moved after the count shown first («كانت وقت الجرد … وحصل … وأصبحت …») and «راجع قبل التنفيذ» in detail.
 * The quantity after the settlement = what was counted + what moved after the item was counted (س2). Pure helpers here.
 */
import { supabase } from "@/integrations/supabase/client";

export interface SettleMove { kind: string; doc_number: string | null; doc_at: string; effect: number }
export interface SettleItem {
  item_id: string; product_id: string; product_code: string | null; product_name: string; unit: string | null;
  system: number; actual: number; counted_at: string; recorded: boolean;
  /** documents between the system figures and the item's count (recorded count time only): moves, not a variance */
  before: SettleMove[]; before_sum: number;
  /** documents after the item was counted */
  after: SettleMove[]; after_sum: number;
  current: number; delta: number; unit_cost: number; now_cost: number;
}
export interface SettlePreview { status: string; snapshot_at: string; blocked: string[]; items: SettleItem[] }

const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const moves = (v: unknown): SettleMove[] => ((v ?? []) as any[]).map((m) => ({ ...m, effect: n(m.effect) }));

export async function fetchSettlePreview(session: string): Promise<SettlePreview> {
  const { data, error } = await (supabase.rpc as any)("count_settle_preview", { p_session: session });
  if (error) throw error;
  const d = (data ?? {}) as any;
  return {
    status: d.status ?? "", snapshot_at: d.snapshot_at ?? "", blocked: (d.blocked ?? []) as string[],
    items: ((d.items ?? []) as any[]).map((r) => ({
      ...r, system: n(r.system), actual: n(r.actual), before: moves(r.before), before_sum: n(r.before_sum), after: moves(r.after),
      after_sum: n(r.after_sum), current: n(r.current), delta: n(r.delta), unit_cost: n(r.unit_cost), now_cost: n(r.now_cost),
    })),
  };
}

export async function settleAll(session: string) {
  const { error } = await (supabase.rpc as any)("approve_inventory_session", { p_session_id: session });
  if (error) throw error;
}

/** the items with an operation after the count — the only ones on «اتحرك بعد الجرد» */
export const movedItems = (items: SettleItem[]) => items.filter((i) => i.before.length > 0 || i.after.length > 0);

export const MOVE_WORD: Record<string, string> = {
  sale: "بيع", purchase: "شراء", sale_return: "مرتجع بيع", purchase_return: "مرتجع شراء", transfer_out: "تحويل لفرع", transfer_in: "تحويل من فرع",
};

/** «بيع IN48483 (−1)» */
export const moveText = (m: SettleMove) =>
  `${MOVE_WORD[m.kind] ?? m.kind}${m.doc_number ? ` ${m.doc_number}` : ""} (${m.effect > 0 ? "+" : ""}${m.effect})`;

/** where a variance goes, by «من يتحمل الفرق» (the report's key: year / prior / employee:… / partner:…; "" = this year) */
export type BearerOfCode = (code: string) => { key: string; label: string };

export interface SettleTotals {
  up: number; upQty: number; upValue: number;
  down: number; downQty: number; downValue: number;
  net: number;
  /** what changes this year's profit, what goes to past years, what a person carries */
  yearProfit: number; prior: number; people: { label: string; value: number }[];
  moved: number; beforeOnly: number;
}

export function settleTotals(items: SettleItem[], bearerOf: BearerOfCode): SettleTotals {
  const t: SettleTotals = { up: 0, upQty: 0, upValue: 0, down: 0, downQty: 0, downValue: 0, net: 0, yearProfit: 0, prior: 0, people: [], moved: 0, beforeOnly: 0 };
  const people = new Map<string, { label: string; value: number }>();
  for (const i of items) {
    if (i.before.length || i.after.length) t.moved++;
    if (i.before.length && i.actual === i.system) t.beforeOnly++;
    if (!i.delta) continue;
    const value = Math.round(i.delta * i.unit_cost * 100) / 100;
    const b = bearerOf(i.product_code ?? "");
    const key = b.key || "year";
    if (i.delta > 0) { t.up++; t.upQty += i.delta; t.upValue += value; } else { t.down++; t.downQty += -i.delta; t.downValue += -value; }
    if (key === "prior") t.prior += value;
    else if (i.delta < 0 && (key.startsWith("employee") || key.startsWith("partner"))) {
      const p = people.get(key) ?? { label: b.label, value: 0 };
      p.value += value; people.set(key, p);
    } else t.yearProfit += value;
  }
  t.net = t.upValue - t.downValue;
  t.people = [...people.values()];
  return t;
}
