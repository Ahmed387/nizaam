/**
 * «البيع بأقل من سعر الشراء» (migration 0303, owner 2026-11-29). The same rule as the server's `sale_line_below_cost`:
 * a line is below cost when (quantity × price − line discount) ÷ quantity is under its purchase price by more than
 * a piaster. Without `sell_below_cost.create` (the company owner opens it, one employee at a time) the server refuses
 * the invoice; the screen says so before sending.
 */
export const SELL_BELOW_COST_KEY = "sell_below_cost.create";

export type SaleLineLike = { product_name: string; quantity: number; selling_price: number; line_discount?: number; cost_price: number };

/** the net unit price of a line (after its own discount) */
export const netUnit = (l: Pick<SaleLineLike, "quantity" | "selling_price" | "line_discount">) =>
  l.quantity > 0 ? (l.quantity * l.selling_price - (l.line_discount ?? 0)) / l.quantity : 0;

export const isBelowCost = (l: SaleLineLike) => l.quantity > 0 && l.cost_price > 0 && netUnit(l) < l.cost_price - 0.01;

/** The lines under their purchase price (empty when none). */
export const belowCostLines = (lines: SaleLineLike[]) => lines.filter(isBelowCost);

/** The message for the first one, as the server words it. */
export function belowCostMessage(l: SaleLineLike, fmt: (n: number) => string): string {
  return `بيع «${l.product_name}» بـ ${fmt(netUnit(l))} أقل من سعر الشراء (${fmt(l.cost_price)}) — غير مسموحلك. صلاحية «البيع بأقل من سعر الشراء» يفتحها المالك`;
}
