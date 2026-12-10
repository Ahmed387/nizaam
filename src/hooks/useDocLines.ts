import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { lineProfit, SubKind, SubLine } from "@/lib/subTableLines";

const attrsOf = (it: any): string => [it.brand, it.model, it.color, it.size, it.capacity, it.product_type].filter(Boolean).join(" · ");

/** stock balance of each product right after the operation (stock_movements.balance_after of that document) */
async function stockAfter(docId: string): Promise<Map<string, number>> {
  const { data } = await supabase
    .from("stock_movements")
    .select("product_id, balance_after, created_at")
    .eq("reference_id", docId)
    .order("created_at", { ascending: true });
  const m = new Map<string, number>();
  ((data ?? []) as any[]).forEach((r) => { if (r.product_id != null && r.balance_after != null) m.set(r.product_id, Number(r.balance_after)); });
  return m;
}

/**
 * Lines of one document with the extra columns of the sub-table (profit, stock after). Read-only, lazy (only when `enabled`).
 * Profit comes from the cost frozen at the sale (invoice_items.unit_cost_at_sale); a sale return uses the ORIGINAL sale's cost.
 */
export async function loadDocLines(kind: SubKind, docId: string): Promise<SubLine[]> {
  const after = await stockAfter(docId);
  const a = (pid: string | null) => (pid ? after.get(pid) ?? null : null);

  if (kind === "sale") {
    const { data, error } = await supabase
      .from("invoice_items")
      .select("id, product_id, product_name, quantity, final_price, selling_price, total, unit_cost_at_sale")
      .eq("invoice_id", docId);
    if (error) throw error;
    return (data ?? []).map((r: any) => {
      const qty = Number(r.quantity); const total = Number(r.total);
      const cost = r.unit_cost_at_sale == null ? null : Number(r.unit_cost_at_sale);
      return { id: r.id, productId: r.product_id, name: r.product_name ?? "—", qty, price: Number(r.final_price ?? r.selling_price ?? 0), total, profit: lineProfit("sale", total, qty, cost), after: a(r.product_id),
        net: qty ? total / qty : null, unitCost: cost };
    });
  }

  if (kind === "purchase") {
    const { data, error } = await supabase
      .from("shipment_items")
      .select("id, product_id, product_name, quantity, cost_price, total, brand, model, color, size, capacity, product_type")
      .eq("shipment_id", docId);
    if (error) throw error;
    return (data ?? []).map((r: any) => ({ id: r.id, productId: r.product_id, name: r.product_name ?? "—", attrs: attrsOf(r), qty: Number(r.quantity), price: Number(r.cost_price), total: Number(r.total), profit: null, after: a(r.product_id) }));
  }

  if (kind === "sale_return") {
    const [it, head] = await Promise.all([
      supabase.from("return_items").select("id, product_id, quantity, refund, brand, model, color, size, capacity, product_type, products(name)").eq("return_id", docId),
      supabase.from("returns").select("invoice_id").eq("id", docId).maybeSingle(),
    ]);
    if (it.error) throw it.error;
    const cost = new Map<string, number>();
    const invId = (head.data as any)?.invoice_id as string | null | undefined;
    if (invId) {
      const orig = await supabase.from("invoice_items").select("product_id, unit_cost_at_sale").eq("invoice_id", invId);
      ((orig.data ?? []) as any[]).forEach((o) => { if (o.product_id) cost.set(o.product_id, Number(o.unit_cost_at_sale)); });
    }
    return (it.data ?? []).map((r: any) => {
      const qty = Number(r.quantity); const total = Number(r.refund);
      const c = r.product_id ? cost.get(r.product_id) ?? null : null;
      return { id: r.id, productId: r.product_id, name: r.products?.name ?? "—", attrs: attrsOf(r), qty, price: qty ? total / qty : null, total, profit: lineProfit("sale_return", total, qty, c), after: a(r.product_id),
        net: qty ? total / qty : null, unitCost: c };
    });
  }

  const { data, error } = await supabase
    .from("purchase_return_items")
    .select("id, product_id, product_name, quantity, unit_cost, total")
    .eq("purchase_return_id", docId);
  if (error) throw error;
  return (data ?? []).map((r: any) => ({ id: r.id, productId: r.product_id, name: r.product_name ?? "—", qty: Number(r.quantity), price: Number(r.unit_cost), total: Number(r.total), profit: null, after: a(r.product_id) }));
}

export const docLinesKey = (kind: SubKind, docId: string | null | undefined) => ["doc-lines", kind, docId ?? ""] as const;

export function useDocLines(kind: SubKind, docId: string | null | undefined, enabled: boolean) {
  return useQuery({
    queryKey: docLinesKey(kind, docId),
    enabled: Boolean(enabled && docId),
    staleTime: 60 * 1000,
    queryFn: () => loadDocLines(kind, docId!),
  });
}
