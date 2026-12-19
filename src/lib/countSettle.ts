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
  /** 0414: the part below zero at the opening the count wrote as 0 (≤ 0), the owner's choice and the three results */
  not_counted?: boolean; open_negative?: number; negative_mode?: NegativeMode | null;
  outcomes?: Record<NegativeMode, number> | null;
}
export type NegativeMode = "real" | "keep" | "zero";
export const NEGATIVE_MODES: NegativeMode[] = ["real", "keep", "zero"];
export const NEGATIVE_LABEL: Record<NegativeMode, string> = {
  real: "من رقمه الحقيقي", keep: "يبقى بالسالب", zero: "يُصفَّر",
};
export const NEGATIVE_HINT: Record<NegativeMode, string> = {
  real: "يُحسب من رصيده الحقيقي وقت فتح الجرد (بالسالب) + ما حصل بعده",
  keep: "يبقى السالب كبيع ينتظر فاتورة شرائه، ويُضاف ما اتعدّ",
  zero: "يصير رصيده صفرًا (الحساب القديم)",
};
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
      not_counted: !!r.not_counted, open_negative: n(r.open_negative), negative_mode: (r.negative_mode ?? null) as NegativeMode | null,
      outcomes: r.outcomes ? { real: n(r.outcomes.real), keep: n(r.outcomes.keep), zero: n(r.outcomes.zero) } : null,
    })),
  };
}

export async function settleAll(session: string) {
  const { error } = await (supabase.rpc as any)("approve_inventory_session", { p_session_id: session });
  if (error) throw error;
}

/** 0414: lines below zero at the opening — counted ones first */
export const negativeItems = (items: SettleItem[]) =>
  items.filter((i) => (i.open_negative ?? 0) < 0).sort((a, b) => Number(!!a.not_counted) - Number(!!b.not_counted));
/** counted lines below zero at the opening with no choice yet (the approval refuses them) */
export const negativesMissing = (items: SettleItem[]) => negativeItems(items).filter((i) => !i.not_counted && !i.negative_mode);
/** the stock the count found below zero at the opening: what the system had (0) + the hidden part */
export const openReal = (i: SettleItem) => i.system + (i.open_negative ?? 0);

export async function setNegativeMode(session: string, items: string[], mode: NegativeMode | null): Promise<void> {
  const { error } = await (supabase.rpc as any)("count_set_negative_mode", { p_session: session, p_items: items, p_mode: mode });
  if (error) throw error;
}

/** «راجع قبل التنفيذ»: the approval run on the server and rolled back — exactly what it would write (0414) */
export interface DryLine { code: string; account: string; debit: number; credit: number; description: string | null }
export interface DryEntry { number: string; date: string; description: string; lines: DryLine[] }
export interface DryItem { code: string; name: string; before: number; after: number; diff: number; unit_cost: number; value: number }
export interface DryBearer { bearer: string; code: string | null; mode: string | null; employee: string | null; partner: string | null; applied: any }
export interface DryRun { number: string | null; items: DryItem[]; entries: DryEntry[]; bearers: DryBearer[] }

export async function fetchDryRun(session: string): Promise<DryRun> {
  const { data, error } = await (supabase.rpc as any)("count_settle_dry_run", { p_session: session });
  if (error) throw error;
  const d = (data ?? {}) as any;
  return {
    number: d.number ?? null,
    items: ((d.items ?? []) as any[]).map((x) => ({ ...x, before: n(x.before), after: n(x.after), diff: n(x.diff), unit_cost: n(x.unit_cost), value: n(x.value) })),
    entries: ((d.entries ?? []) as any[]).map((e) => ({ ...e, lines: ((e.lines ?? []) as any[]).map((l) => ({ ...l, debit: n(l.debit), credit: n(l.credit) })) })),
    bearers: (d.bearers ?? []) as DryBearer[],
  };
}

/** what the dry run says in numbers: up / down, the stock value, and where the money lands in the books */
export interface DrySummary {
  up: number; upQty: number; upValue: number; down: number; downQty: number; downValue: number; net: number;
  /** this year's profit (4300 − 5600 after «من يتحمل الفرق») */
  yearProfit: number;
  /** retained earnings 3800 (past years) */
  prior: number;
  /** employee advances 1450, partner advances 1400, partners' current account 3850 (the shortage they carry) */
  people: number;
  /** 0415: the surplus that goes to them — employees' bonuses with the salary + what is added to partners' profit */
  toPeople: number;
  belowZero: DryItem[];
}
const net = (entries: DryEntry[], code: string, side: "credit" | "debit") =>
  entries.flatMap((e) => e.lines).filter((l) => l.code === code).reduce((s, l) => s + (side === "credit" ? l.credit - l.debit : l.debit - l.credit), 0);
const r2 = (x: number) => Math.round(x * 100) / 100;
export function drySummary(d: DryRun): DrySummary {
  const t: DrySummary = { up: 0, upQty: 0, upValue: 0, down: 0, downQty: 0, downValue: 0, net: 0, yearProfit: 0, prior: 0, people: 0, toPeople: 0, belowZero: [] };
  for (const i of d.items) {
    if (i.diff > 0) { t.up++; t.upQty += i.diff; t.upValue += i.value; }
    else if (i.diff < 0) { t.down++; t.downQty += -i.diff; t.downValue += -i.value; }
    if (i.after < 0) t.belowZero.push(i);
  }
  t.upValue = r2(t.upValue); t.downValue = r2(t.downValue); t.net = r2(t.upValue - t.downValue);
  t.yearProfit = r2(net(d.entries, "4300", "credit") - net(d.entries, "5600", "debit"));
  t.prior = r2(net(d.entries, "3800", "credit"));
  // one record can sit on several rows of «من يتحمل الفرق» (each item of the same person): count it once
  const once = (id: string, amount: string) => [...new Map(d.bearers.filter((r) => r.applied?.[id]).map((r) => [r.applied[id], Number(r.applied[amount] ?? 0)])).values()]
    .reduce((x, v) => x + v, 0);
  const credits = once("credit_tx_id", "credit_amount");
  const bonuses = once("bonus_id", "bonus_amount");
  t.people = r2(net(d.entries, "1450", "debit") + net(d.entries, "1400", "debit") - net(d.entries, "3850", "credit") + credits);
  t.toPeople = r2(credits + bonuses);
  return t;
}

/** one line per record «من يتحمل الفرق» makes: «سلفة بأقساط على محمد — 1,200 — قسط 200 — سند SJ-…» */
export function bearerLines(d: DryRun, money: (x: number) => string): string[] {
  const out: string[] = [];
  for (const b of d.bearers) {
    const a = b.applied ?? {};
    const who = b.employee ?? b.partner ?? "";
    const amount = Number(a.amount ?? 0);
    const items = Array.isArray(a.items) ? a.items.length : 0;
    const tail = `${items ? ` — ${items} صنف` : ""}${a.doc ? ` — سند ${a.doc}` : ""}`;
    if (a.advance_id) out.push(`سلفة بأقساط على ${who} — ${money(amount)}${a.monthly ? ` — قسط ${money(Number(a.monthly))}` : ""}${tail}`);
    if (a.adjustment_id) out.push(`جزاء على ${who} يُخصم من مرتب الشهر — ${money(amount)}${tail}`);
    if (a.partner_advance_id) out.push(`سلفة على الشريك ${who} تُخصم من أرباحه — ${money(amount)}${tail}`);
    if (a.partner_tx_id) out.push(`خصم مرة واحدة من أرباح الشريك ${who} — ${money(amount)}${tail}`);
    // 0415: the surplus of an employee / a partner
    const sTail = (n: unknown, doc: unknown) => `${Array.isArray(n) && n.length ? ` — ${n.length} صنف` : ""}${doc ? ` — سند ${doc}` : ""}`;
    if (a.bonus_id) out.push(`مكافأة زيادة جرد لـ${who} تُصرف مع مرتب الشهر — ${money(Number(a.bonus_amount ?? 0))}${sTail(a.bonus_items, a.bonus_doc)}`);
    if (a.credit_tx_id) out.push(`زيادة جرد تُضاف إلى أرباح الشريك ${who} — ${money(Number(a.credit_amount ?? 0))}${sTail(a.credit_items, a.credit_doc)}`);
    if (b.bearer === "prior" && (a.prior_short || a.prior_surplus)) {
      if (Number(a.prior_short)) out.push(`عجز على أرباح السنوات السابقة — ${money(Number(a.prior_short))} (لا يؤثر على ربح السنة)`);
      if (Number(a.prior_surplus)) out.push(`زيادة لأرباح السنوات السابقة — ${money(Number(a.prior_surplus))} (لا تؤثر على ربح السنة)`);
    }
  }
  return [...new Set(out)];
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
