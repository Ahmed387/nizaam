import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/fetchAll";

/**
 * «سعر البيع بعد الخصم» and «تكلفة القطعة وقت البيع» for every sale / sale-return row of one item's movements
 * (owner 2026-12-10, after IN47513: a screen listed at 5,600 sold at 5,589.30 after its share of the bill discount,
 * against the 5,754.78 average the item had on 1/9 — not today's 5,600).
 * - sale: net = line total ÷ quantity; cost = invoice_items.unit_cost_at_sale (frozen at the sale, the books' cost).
 * - sale return: net = refund ÷ quantity; cost = the ORIGINAL sale line's cost (what the cost-back uses).
 * Several lines of the same item on one document are averaged by quantity. Purchases have neither («—»).
 */
export interface LineCost { net: number | null; cost: number | null }
export interface SaleLineRow { invoice_id: string; quantity: number | string; total: number | string; unit_cost_at_sale: number | string | null }
export interface ReturnLineRow { return_id: string; quantity: number | string; refund: number | string; invoice_id: string | null }

export const lineCostKey = (table: string | null | undefined, id: string | null | undefined) => `${table ?? ""}:${id ?? ""}`;

const r2 = (n: number) => Math.round(n * 100) / 100;

export function lineCostsFrom(sales: SaleLineRow[], returns: ReturnLineRow[]): Map<string, LineCost> {
  const inv = new Map<string, { q: number; t: number; c: number; cq: number }>();
  for (const s of sales) {
    const q = Number(s.quantity) || 0;
    const a = inv.get(s.invoice_id) ?? { q: 0, t: 0, c: 0, cq: 0 };
    a.q += q; a.t += Number(s.total) || 0;
    if (s.unit_cost_at_sale != null && Number.isFinite(Number(s.unit_cost_at_sale))) { a.c += Number(s.unit_cost_at_sale) * q; a.cq += q; }
    inv.set(s.invoice_id, a);
  }
  const out = new Map<string, LineCost>();
  const costOf = (id: string | null) => { const a = id ? inv.get(id) : undefined; return a && a.cq ? r2(a.c / a.cq) : null; };
  for (const [id, a] of inv) out.set(lineCostKey("invoices", id), { net: a.q ? r2(a.t / a.q) : null, cost: costOf(id) });
  const ret = new Map<string, { q: number; t: number; inv: string | null }>();
  for (const r of returns) {
    const a = ret.get(r.return_id) ?? { q: 0, t: 0, inv: r.invoice_id };
    a.q += Number(r.quantity) || 0; a.t += Number(r.refund) || 0;
    ret.set(r.return_id, a);
  }
  for (const [id, a] of ret) out.set(lineCostKey("returns", id), { net: a.q ? r2(a.t / a.q) : null, cost: costOf(a.inv) });
  return out;
}

/** read-only; RLS decides what the person sees (the same rows the invoice lines already show him) */
export async function fetchProductLineCosts(productId: string): Promise<Map<string, LineCost>> {
  const [sales, rets] = await Promise.all([
    fetchAllRows<SaleLineRow>(() => supabase.from("invoice_items").select("id, invoice_id, quantity, total, unit_cost_at_sale").eq("product_id", productId).order("id")),
    fetchAllRows<any>(() => supabase.from("return_items").select("id, return_id, quantity, refund, returns(invoice_id)").eq("product_id", productId).order("id")),
  ]);
  return lineCostsFrom(sales, rets.map((r) => ({ return_id: r.return_id, quantity: r.quantity, refund: r.refund, invoice_id: r.returns?.invoice_id ?? null })));
}
