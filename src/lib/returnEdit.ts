// «تعديل المرتجع» (migration 0131): the edit screen is the new-return screen opened with ?edit=<return id>.
// The server cancels the old return and records the new one on the old day (edit_sale_return / edit_purchase_return),
// so on screen the old return's quantities count as still available and are pre-filled.

export interface ReturnLineLike {
  product_id: string;
  /** quantity on the source invoice line (sold / received) */
  doc_qty: number;
  /** already returned on this invoice by active returns — INCLUDING the return being edited */
  already_returned: number;
  /** pieces in stock now (purchase returns only; a sale return puts pieces back, it never needs stock) */
  stock?: number;
}

export interface EditCaps {
  already_returned: number;
  max_qty: number;
  quantity: number;
}

/** Sum of the old return's quantities per product. */
export function oldQtyByProduct(items: Array<{ product_id: string | null; quantity: number | string }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const it of items ?? []) {
    if (!it.product_id) continue;
    out[it.product_id] = (out[it.product_id] ?? 0) + Number(it.quantity ?? 0);
  }
  return out;
}

/**
 * Caps of every line while editing: the old return no longer counts as «already returned», its pieces count as in
 * stock again (the cancel puts them back first), and its quantity is pre-filled. A product on two lines gets the old
 * quantity line by line, never twice.
 */
export function capsForEdit(lines: ReturnLineLike[], oldQty: Record<string, number>): EditCaps[] {
  const left: Record<string, number> = { ...oldQty };
  return lines.map((l) => {
    const old = oldQty[l.product_id] ?? 0;
    const already = Math.max(0, Number(l.already_returned ?? 0) - old);
    let max = Math.max(0, Number(l.doc_qty ?? 0) - already);
    if (l.stock !== undefined && l.stock !== null) max = Math.min(max, Math.max(0, Number(l.stock) + old));
    // old pieces of this product still to place on a line
    const remaining = left[l.product_id] ?? 0;
    const quantity = Math.min(remaining, max);
    left[l.product_id] = remaining - quantity;
    return { already_returned: already, max_qty: max, quantity };
  });
}

export interface EditDiffRow {
  product_id: string;
  name: string;
  before: number;
  after: number;
}

/** What changes per product (for the «قبل / بعد» box). Products with no change are left out. */
export function editDiff(
  oldQty: Record<string, number>,
  newLines: Array<{ product_id: string; product_name: string; quantity: number }>,
  names: Record<string, string> = {},
): EditDiffRow[] {
  const after: Record<string, number> = {};
  const label: Record<string, string> = { ...names };
  for (const l of newLines) {
    after[l.product_id] = (after[l.product_id] ?? 0) + Number(l.quantity ?? 0);
    label[l.product_id] = label[l.product_id] ?? l.product_name;
  }
  const ids = Array.from(new Set([...Object.keys(oldQty), ...Object.keys(after)]));
  return ids
    .map((id) => ({ product_id: id, name: label[id] ?? "—", before: oldQty[id] ?? 0, after: after[id] ?? 0 }))
    .filter((r) => r.before !== r.after);
}

/**
 * A return can be edited by whoever has «returns.update» (on for everyone by default, migration 0132) while it is
 * active and dated 2026 or later (archive returns stay as they are).
 */
export function canEditReturn(ret: { status?: string | null; invoice_date?: string | null; created_at?: string | null; migration_batch_id?: string | null } | null | undefined, allowed: boolean): boolean {
  if (!ret || !allowed) return false;
  if ((ret.status ?? "active") !== "active") return false;
  if (ret.migration_batch_id) return false;
  const d = String(ret.invoice_date ?? ret.created_at ?? "");
  return d >= "2026-01-01";
}

/** The old return's quantity and money per product (sale: refund, purchase: total). */
export function oldAmountByProduct(items: Array<{ product_id: string | null; quantity: number | string; amount: number | string | null }>): Record<string, { qty: number; amount: number }> {
  const out: Record<string, { qty: number; amount: number }> = {};
  for (const it of items ?? []) {
    if (!it.product_id) continue;
    const o = (out[it.product_id] ??= { qty: 0, amount: 0 });
    o.qty += Number(it.quantity ?? 0);
    o.amount += Number(it.amount ?? 0);
  }
  return out;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The full «قبل ← بعد» of a return edit (owner 2026-11-29 «طلب الموافقة يوضّح كل التغيير»): per product its quantity and
 * its unit price (money ÷ pieces) when they change, then the return's total. Empty when nothing changes.
 * Example: «كمية «تلاجة»: 2 ← 1», «سعر «تلاجة»: 12,000 ← 11,500», «إجمالي المرتجع: 24,000 ← 11,500».
 */
export function fullEditDiff(
  old: Record<string, { qty: number; amount: number }>,
  newLines: Array<{ product_id: string; product_name: string; quantity: number; unit: number }>,
  fmt: (n: number) => string,
  names: Record<string, string> = {},
): string[] {
  const after: Record<string, { qty: number; amount: number }> = {};
  const label: Record<string, string> = { ...names };
  for (const l of newLines) {
    if (!(l.quantity > 0)) continue;
    const a = (after[l.product_id] ??= { qty: 0, amount: 0 });
    a.qty += l.quantity;
    a.amount += l.quantity * l.unit;
    label[l.product_id] = label[l.product_id] ?? l.product_name;
  }
  const out: string[] = [];
  const ids = Array.from(new Set([...Object.keys(old), ...Object.keys(after)]));
  for (const id of ids) {
    const b = old[id] ?? { qty: 0, amount: 0 };
    const a = after[id] ?? { qty: 0, amount: 0 };
    const name = label[id] ?? "—";
    if (b.qty !== a.qty) out.push(`كمية «${name}»: ${b.qty} ← ${a.qty}`);
    if (b.qty > 0 && a.qty > 0) {
      const bu = r2(b.amount / b.qty), au = r2(a.amount / a.qty);
      if (Math.abs(bu - au) >= 0.01) out.push(`سعر «${name}»: ${fmt(bu)} ← ${fmt(au)}`);
    }
  }
  const bt = r2(Object.values(old).reduce((s, x) => s + x.amount, 0));
  const at = r2(Object.values(after).reduce((s, x) => s + x.amount, 0));
  if (out.length || Math.abs(bt - at) >= 0.01) out.push(`إجمالي المردود: ${fmt(bt)} ← ${fmt(at)}`);
  return out;
}

/** The refund answer a saved return opens with (owner 2026-12-03 «شاشات التعديل تفتح بالمحفوظ»): from its saved parts —
 *  more than one part = «مختلط» with each part; one part = that way (a transfer keeps its vessel); nothing = cash.
 *  A sale return saved «مختلط» stores its vessel in refund_method, so the parts decide, not the method. */
export type RefundState = { mode: "cash" | "transfer" | "balance" | "mixed"; method: string | null; cash: number; transfer: number; balance: number };
export function refundStateOf(r: { refund_method?: string | null; refund_cash_amount?: number | string | null; refund_transfer_amount?: number | string | null; refund_balance_amount?: number | string | null }): RefundState {
  const m = String(r.refund_method ?? "cash");
  const vessel = ["cash", "balance", "mixed", ""].includes(m) ? null : m;
  const c = Number(r.refund_cash_amount ?? 0) || 0, t = Number(r.refund_transfer_amount ?? 0) || 0, b = Number(r.refund_balance_amount ?? 0) || 0;
  const parts = [c, t, b].filter((x) => x > 0.005).length;
  if (parts > 1) return { mode: "mixed", method: vessel, cash: c, transfer: t, balance: b };
  if (b > 0.005) return { mode: "balance", method: null, cash: 0, transfer: 0, balance: b };
  if (t > 0.005) return { mode: "transfer", method: vessel ?? "vodafone", cash: 0, transfer: t, balance: 0 };
  if (c > 0.005) return { mode: "cash", method: null, cash: c, transfer: 0, balance: 0 };
  // no parts saved (old rows): the method alone
  if (m === "balance") return { mode: "balance", method: null, cash: 0, transfer: 0, balance: 0 };
  if (vessel) return { mode: "transfer", method: vessel, cash: 0, transfer: 0, balance: 0 };
  return { mode: "cash", method: null, cash: 0, transfer: 0, balance: 0 };
}
