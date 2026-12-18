/**
 * «نقل بين الأصناف» inside a count (owner 2026-12-13, migration 0388): the counter counted the right goods under a
 * WRONG item (15 «غسالة فريش الشبح 10Kg هاف» written under «غسالة فريش 8 ك الشبح اليجانت»). The page suggests pairs
 * of the same branch — one item SHORT, one item OVER — whose names look alike (owner answer 3: same type, brand and
 * model words); the user can also pick any two items himself.
 */
export interface ItemLine {
  branch_id: string; session_id: string; code: string; name: string;
  system: number; actual: number; not_counted?: boolean;
}
export interface ItemPair {
  branch_id: string; session_id: string;
  /** `notCounted`: the counter skipped it («لم يُعد») — its whole system quantity is the shortage (0388) */
  from: { code: string; name: string; short: number; notCounted?: boolean };
  to: { code: string; name: string; over: number };
  qty: number; score: number;
}

const DIAC = /[ً-ْٰـ]/g;
/** size / unit words: they tell two models apart, they never make two names «alike» */
const UNIT = new Set(["ك", "كجم", "كيلو", "kg", "k", "بوصه", "بوصة", "انش", "inch", "لتر", "l", "قدم", "حصان", "وات", "w", "سم", "cm", "مم"]);

/** «غسالة فريش 8 ك الشبح» → ["غساله","فريش","8","ك","الشبح"]: Arabic spelling rules, digits apart from letters */
export function nameTokens(name: string): string[] {
  const s = (name ?? "").toLowerCase().replace(DIAC, "")
    .replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/(\d)([^\d\s.])/g, "$1 $2").replace(/([^\d\s.])(\d)/g, "$1 $2");
  return s.split(/[\s\-_/\\,.()«»"'+]+/).filter(Boolean);
}

/** the words that name the product (type, brand, model, colour) — no numbers, no units, no one-letter tokens */
export const keyWords = (name: string) => nameTokens(name).filter((t) => t.length > 1 && !/^\d+$/.test(t) && !UNIT.has(t));

/**
 * 0..1 — share of the shorter name's key words found in the other; 0 when the first key word (the product type:
 * غساله / مروحه / تلاجه) differs or fewer than two words are common.
 */
export function nameScore(a: string, b: string): number {
  const ka = keyWords(a), kb = keyWords(b);
  if (!ka.length || !kb.length || ka[0] !== kb[0]) return 0;
  const sb = new Set(kb);
  const common = new Set(ka.filter((t) => sb.has(t))).size;
  if (common < 2) return 0;
  return common / Math.min(new Set(ka).size, sb.size);
}

export const MIN_SCORE = 0.6;

/** what an item lacks: system − counted; an item the counter skipped («لم يُعد») lacks its whole system quantity */
export const shortOf = (l: ItemLine) => l.not_counted ? Math.max(Number(l.system), 0) : Number(l.system) - Number(l.actual);

/** suggested moves per branch: best-looking pairs first, each item's short / over used up once */
export function suggestItemMoves(lines: ItemLine[], minScore = MIN_SCORE): ItemPair[] {
  const out: ItemPair[] = [];
  const byBranch = new Map<string, ItemLine[]>();
  for (const l of lines) {
    if (!byBranch.has(l.branch_id)) byBranch.set(l.branch_id, []);
    byBranch.get(l.branch_id)!.push(l);
  }
  for (const [branch, ls] of byBranch) {
    const short = ls.filter((l) => shortOf(l) > 0).map((l) => ({ l, left: shortOf(l) }));
    const over = ls.filter((l) => !l.not_counted && Number(l.actual) - Number(l.system) > 0).map((l) => ({ l, left: Number(l.actual) - Number(l.system) }));
    const cand: { s: (typeof short)[number]; o: (typeof over)[number]; score: number }[] = [];
    for (const s of short) for (const o of over) {
      if (s.l.code === o.l.code) continue;
      const score = nameScore(s.l.name, o.l.name);
      if (score >= minScore) cand.push({ s, o, score });
    }
    cand.sort((x, y) => y.score - x.score || Math.min(y.s.left, y.o.left) - Math.min(x.s.left, x.o.left) || x.s.l.code.localeCompare(y.s.l.code));
    for (const c of cand) {
      const q = Math.min(c.s.left, c.o.left);
      if (q <= 0) continue;
      out.push({ branch_id: branch, session_id: c.s.l.session_id, qty: q, score: Math.round(c.score * 100) / 100,
        from: { code: c.s.l.code, name: c.s.l.name, short: shortOf(c.s.l), notCounted: !!c.s.l.not_counted },
        to: { code: c.o.l.code, name: c.o.l.name, over: Number(c.o.l.actual) - Number(c.o.l.system) } });
      c.s.left -= q; c.o.left -= q;
    }
  }
  return out;
}

export type CostMode = "batch" | "carry" | "own" | "custom";
/** «بسعر فاتورة شراء» (owner 2026-12-17 «الاتنين وأنا أختار كل مرة»): the price of a purchase line he picks, sent as «custom» */
export type UiCostMode = CostMode | "invoice";
export const serverCostMode = (m: UiCostMode): CostMode => (m === "invoice" ? "custom" : m);
export const COST_MODES: { key: UiCostMode; label: string; hint: string }[] = [
  // 0409 (spec §1.3 ب, owner س3: the default): the purchase cost of the batches the pieces leave from
  { key: "batch", label: "بتكلفة دفعاتها الحقيقية", hint: "تدخل القطع بسعر شراء الدفعات التي خرجت منها — إذا اختلف عن متوسط الصنف الخارج يُسجَّل الفرق في «فروقات الجرد»" },
  { key: "carry", label: "بتكلفة الصنف الخارج", hint: "تدخل القطع الصنف الصحيح بتكلفة الصنف الذي خرجت منه — بلا مكسب ولا خسارة" },
  { key: "own", label: "بتكلفة الصنف الصحيح", hint: "يدخل الصنف الصحيح بتكلفته هو — يُسجَّل الفرق في «فروقات الجرد»" },
  { key: "invoice", label: "بسعر فاتورة شراء", hint: "تختار فاتورة الشراء التي سُجّلت فيها القطع — تدخل بسعرها فيها، ويُسجَّل الفرق في «فروقات الجرد»" },
  { key: "custom", label: "تكلفة أحددها", hint: "تكتب تكلفة القطعة — يُسجَّل الفرق في «فروقات الجرد»" },
];

/** one purchase line of the two items in the branch, to take its price */
export interface PurchaseLine { id: string; number: string; day: string; code: string; name: string; qty: number; unit: number }

/** newest first; cancelled invoices and lines with no price are left out */
export function purchaseLinesOf(rows: { id: string; quantity: number; cost_price: number; product: { sku: string; name: string } | null;
  shipment: { shipment_number: string | null; invoice_date: string | null; status: string | null } | null }[]): PurchaseLine[] {
  return rows
    .filter((r) => r.shipment && r.shipment.status === "active" && Number(r.cost_price) > 0 && r.product)
    .map((r) => ({ id: r.id, number: r.shipment!.shipment_number ?? "", day: (r.shipment!.invoice_date ?? "").slice(0, 10),
      code: r.product!.sku, name: r.product!.name, qty: Number(r.quantity), unit: Number(r.cost_price) }))
    .sort((a, b) => b.day.localeCompare(a.day) || b.number.localeCompare(a.number));
}

/** the line's words in the picker and in the move's reason */
export const purchaseLineText = (l: PurchaseLine, money: (n: number) => string) =>
  `${l.number} — ${l.day.split("-").reverse().join("/")} — ${l.name} — ${l.qty} × ${money(l.unit)}`;
/** the purchase lines of these codes in a branch (for «بسعر فاتورة شراء») */
export async function fetchPurchaseLines(branchId: string, codes: string[]): Promise<PurchaseLine[]> {
  const { supabase } = await import("@/integrations/supabase/client");
  const { data: ps } = await supabase.from("products").select("id").eq("branch_id", branchId).in("sku", codes);
  const ids = ((ps ?? []) as any[]).map((p) => p.id);
  if (!ids.length) return [];
  const { data } = await (supabase.from("shipment_items") as any)
    .select("id, quantity, cost_price, product:products(sku, name), shipment:shipments(shipment_number, invoice_date, status)")
    .in("product_id", ids).limit(200);
  return purchaseLinesOf((data ?? []) as any[]).slice(0, 30);
}

export const invoiceReason = (reason: string, l: PurchaseLine) => `${reason.trim()} (بسعر فاتورة ${l.number})`;

/** the server's preview (count_item_move p_preview) */
export interface MovePreview {
  qty: number; max_qty: number; short: number; over: number; from_now: number; sold_since: number; from_not_counted?: boolean;
  out_unit: number; own_unit: number; in_unit: number; out_value: number; in_value: number; diff: number;
  /** 0409: the batches' cost of the pieces and how many of them have a batch behind them (the rest at the count cost) */
  batch_unit?: number; batch_covered?: number;
  from_name: string; to_name: string; from_system: number; from_actual: number; to_system: number; to_actual: number;
}

/** the default cost choice of a move window (0409) */
export const DEFAULT_COST_MODE: UiCostMode = "batch";

/** «بتكلفة دفعاتها الحقيقية» warning: some pieces have no batch behind them (stock below zero / batches used up) */
export function batchShortText(p: { qty: number; batch_covered?: number } | null | undefined): string | null {
  if (!p || p.batch_covered === undefined || p.qty <= 0) return null;
  const left = p.qty - Number(p.batch_covered);
  return left > 0 ? `${left} من ${p.qty} ليس لها دفعة شراء — تدخل بتكلفة الصنف الخارج` : null;
}

/** what the chosen cost does to profit, in words */
export function diffText(diff: number, money: (n: number) => string): string {
  if (Math.abs(diff) < 0.005) return "لا مكسب ولا خسارة";
  return diff < 0 ? `خسارة ${money(-diff)} في «فروقات الجرد»` : `مكسب ${money(diff)} في «فروقات الجرد»`;
}

/** a reason to refuse the form before asking the server */
export function moveProblem(p: { from?: string; to?: string; qty: number; max: number | null; mode: UiCostMode; unit: number; reason: string; ownUnit?: number | null }): string | null {
  if (!p.from || !p.to) return "اختر الصنفين";
  if (p.from === p.to) return "اختر صنفين مختلفين";
  if (!Number.isInteger(p.qty) || p.qty <= 0) return "اكتب الكمية";
  if (p.max !== null && p.qty > p.max) return `أقصى كمية ${p.max}`;
  if (p.mode === "invoice" && !(p.unit > 0)) return "اختر فاتورة الشراء";
  if (p.mode === "custom" && !(p.unit > 0)) return "اكتب تكلفة القطعة";
  if (p.mode === "own" && p.ownUnit !== undefined && p.ownUnit !== null && !(p.ownUnit > 0)) return "الصنف الصحيح ليس له تكلفة — اختر «بتكلفة الصنف الخارج» أو اكتب التكلفة";
  if (!p.reason.trim()) return "اكتب السبب";
  return null;
}
