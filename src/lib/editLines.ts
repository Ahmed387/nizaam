// Lines of the sale EDIT screen (owner 2026-12-12 «تعديل فاتورة البيع عاوزها زي عمل فاتورة البيع نفس كل حاجة»):
// the same boxes as a new sale — «خصم السطر» by amount or %, a product picked from the search adds a line or one
// more piece of the line it already has — and «المتاح» counts what THIS invoice already took, because saving the edit
// gives the old pieces back to the store before it takes the new ones.

export type DiscountMode = "amount" | "percent";

const r2 = (n: number) => Math.round(n * 100) / 100;

/** «خصم السطر» in money: an amount (never above the line), or a % of quantity × price. */
export function lineDiscountValue(qty: number, price: number, mode: DiscountMode, input: number): number {
  const gross = Math.max(0, (Number(qty) || 0) * (Number(price) || 0));
  const v = Math.max(0, Number(input) || 0);
  const amount = mode === "percent" ? (gross * Math.min(100, v)) / 100 : v;
  return r2(Math.min(amount, gross));
}

/** What the box shows when the mode is switched: the same money, as an amount or as a % of the line. */
export function discountInputFor(qty: number, price: number, mode: DiscountMode, lineDiscount: number): number {
  const gross = Math.max(0, (Number(qty) || 0) * (Number(price) || 0));
  const d = Math.max(0, Number(lineDiscount) || 0);
  if (mode === "amount") return r2(d);
  return gross > 0 ? r2((d / gross) * 100) : 0;
}

/** «المتاح» of a product on the edit screen = the store now + what this invoice holds of it (given back on save). */
export function availableForEdit(stockNow: number, onThisInvoice: number): number {
  return r2((Number(stockNow) || 0) + (Number(onThisInvoice) || 0));
}

export type EditLineLike = {
  _k: string;
  product_id: string | null;
  quantity: number;
  selling_price: number;
  line_discount: number;
  discount_mode: DiscountMode;
  discount_input: number;
};

/** Quantity or price changed: a «%» discount follows the line, an amount never stays above it. */
export function withLineValues<T extends EditLineLike>(line: T, patch: Partial<Pick<T, "quantity" | "selling_price">>): T {
  const next = { ...line, ...patch };
  return { ...next, line_discount: lineDiscountValue(next.quantity, next.selling_price, next.discount_mode, next.discount_input) };
}

/**
 * A product picked from the search: one more piece on the line that already has it, else a new line at the end.
 * Returns the new lines, the key of the line to focus and whether it is a new line (Esc takes a new one out again).
 */
export function addProductLine<T extends EditLineLike>(lines: T[], productId: string, makeLine: () => T): { lines: T[]; key: string; added: boolean } {
  const i = lines.findIndex((l) => l.product_id === productId);
  if (i >= 0) {
    const next = lines.slice();
    next[i] = withLineValues(next[i], { quantity: (Number(next[i].quantity) || 0) + 1 } as Partial<T>);
    return { lines: next, key: next[i]._k, added: false };
  }
  const line = makeLine();
  return { lines: [...lines, line], key: line._k, added: true };
}

/**
 * The moment to send when an edit changes a document's date. The date box gives «YYYY-MM-DDTHH:mm» (typed), an ISO
 * string (as saved, untouched) or a plain day («الآن» / the live clock) — a plain day is that day at the current time,
 * never midnight UTC.
 */
export function momentIso(v: string | null | undefined, now: Date = new Date()): string | null {
  const t = String(v ?? "").trim();
  if (!t) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
    const pad = (n: number) => String(n).padStart(2, "0");
    return new Date(`${t}T${pad(now.getHours())}:${pad(now.getMinutes())}`).toISOString();
  }
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
