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

/**
 * 0315 (owner 2026-12-03): «يستنى موافقتك» = `sell_below_cost.request` — the employee sends the lines to the owner
 * (`request_below_cost_sale`), the owner answers (`decide_below_cost_request`), and an APPROVED request lets the same
 * sale through once: each line's product with a net unit price not under the approved one and a quantity not above it.
 */
export const SELL_BELOW_COST_REQUEST_KEY = "sell_below_cost.request";

export type BelowCostRequest = { id: string; request_number: string; status: string; items: { product_id: string; quantity: number; unit: number }[] };

export function coveredByApproved(lines: (SaleLineLike & { product_id: string })[], approved: BelowCostRequest[]): boolean {
  return lines.every((l) => approved.some((r) => r.status === "approved" && r.items.some((x) =>
    x.product_id === l.product_id && netUnit(l) >= Number(x.unit) - 0.01 && l.quantity <= Number(x.quantity))));
}

/** the three ways of the permission, as the owner picks one for a person (permissions screen) */
export type BelowCostMode = "off" | "direct" | "approval";
export const belowCostMode = (get: (k: string) => boolean): BelowCostMode =>
  get(SELL_BELOW_COST_KEY) ? "direct" : get(SELL_BELOW_COST_REQUEST_KEY) ? "approval" : "off";
export const belowCostModeKeys = (m: BelowCostMode): Record<string, boolean> =>
  ({ [SELL_BELOW_COST_KEY]: m === "direct", [SELL_BELOW_COST_REQUEST_KEY]: m === "approval" });
