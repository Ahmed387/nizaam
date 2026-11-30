/**
 * Who sees purchase prices (cost) on screen — ONE rule (owner 2026-11-30 «نفس قاعدة الفاتورة»):
 * the company owner / admin, the branch manager and the accountant. Everybody else (cashier, …) sees no cost
 * column, no cost in Excel / PDF / print, no cost filter. Display only — the data rules stay on the server.
 * Example: أحمد ناصر / محمود علاء see «متوسط سعر الشراء»; محمد (كاشير) sees name, quantity, selling price only.
 */
export function canSeeCost(a: { isAdmin: boolean; hasRole: (r: any) => boolean }): boolean {
  return !!a.isAdmin || a.hasRole("branch_manager") || a.hasRole("accountant");
}

/** the cost shown for a product = its moving average when known, else its cost price */
export const costOf = (r: { avg_cost?: number | null; cost_price?: number | null }) =>
  Number(r.avg_cost) > 0 ? Number(r.avg_cost) : Number(r.cost_price ?? 0);
