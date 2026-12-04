// The four «create» screens (owner design PDF 2026-12-04 «نفّذ التصميم كاملاً»): sale, purchase, sale return, purchase
// return share one layout — coloured type tabs on top, the party / lines / notes on the right and a fixed summary +
// payment column on the left. This file holds the rules every screen reads, so the four never drift apart.

export type DocTypeKey = "sale" | "purchase" | "sale_return" | "purchase_return";
export type Tone = "green" | "red" | "amber" | "violet";

export type DocTypeInfo = { key: DocTypeKey; label: string; short: string; tone: Tone; route: string };

export const DOC_TYPES: DocTypeInfo[] = [
  { key: "sale", label: "بيع", short: "بيع", tone: "green", route: "sales/new" },
  { key: "purchase", label: "شراء", short: "شراء", tone: "red", route: "shipments/new" },
  { key: "sale_return", label: "مردود بيع", short: "م.بيع", tone: "amber", route: "sale-returns/new" },
  { key: "purchase_return", label: "مردود شراء", short: "م.شراء", tone: "violet", route: "purchase-returns/new" },
];

export const docTypePath = (key: DocTypeKey, branchId: string) =>
  `/branch/${branchId}/${DOC_TYPES.find((t) => t.key === key)!.route}`;

/** Money comes IN on a sale and a purchase return, goes OUT on a purchase and a sale return. */
export const moneyDirection = (key: DocTypeKey): "in" | "out" =>
  key === "sale" || key === "purchase_return" ? "in" : "out";

/** Tailwind classes per colour (full strings so the build keeps them). */
export const TONE: Record<Tone, { tab: string; soft: string; text: string; border: string; solid: string; ring: string }> = {
  green: {
    tab: "bg-success/15 text-success border-success/40",
    soft: "bg-success/10", text: "text-success", border: "border-success/40",
    solid: "bg-success text-success-foreground hover:bg-success/90", ring: "focus-visible:ring-success",
  },
  red: {
    tab: "bg-destructive/15 text-destructive border-destructive/40",
    soft: "bg-destructive/10", text: "text-destructive", border: "border-destructive/40",
    solid: "bg-destructive text-destructive-foreground hover:bg-destructive/90", ring: "focus-visible:ring-destructive",
  },
  amber: {
    tab: "bg-warning/15 text-warning border-warning/40",
    soft: "bg-warning/10", text: "text-warning", border: "border-warning/40",
    solid: "bg-warning text-warning-foreground hover:bg-warning/90", ring: "focus-visible:ring-warning",
  },
  violet: {
    tab: "bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/40",
    soft: "bg-violet-500/10", text: "text-violet-700 dark:text-violet-300", border: "border-violet-500/40",
    solid: "bg-violet-600 text-white hover:bg-violet-600/90", ring: "focus-visible:ring-violet-500",
  },
};

export type VesselOption = { value: string; label: string; direct?: boolean | null };

/**
 * «نقدي (الدرج)» and «آجل» are fixed buttons; the vessels switched to «زر مباشر» in settings → طرق الدفع are buttons
 * too, the rest sit in «المزيد». Until a company marks any vessel, the first two transfer vessels are the buttons.
 */
export function splitVessels<T extends VesselOption>(options: T[], fallback = 2): { direct: T[]; more: T[] } {
  const others = options.filter((o) => o.value !== "cash");
  const marked = others.some((o) => o.direct === true || o.direct === false);
  if (marked) return { direct: others.filter((o) => o.direct === true), more: others.filter((o) => o.direct !== true) };
  return { direct: others.slice(0, fallback), more: others.slice(fallback) };
}

/** «المتبقي» under the payment rows: 0 = مكتمل, > 0 = آجل on the account, < 0 = more than the total. */
export function payStatus(total: number, paid: number): { state: "complete" | "credit" | "over"; rest: number } {
  const rest = Math.round((total - paid) * 100) / 100;
  if (Math.abs(rest) < 0.01) return { state: "complete", rest: 0 };
  return rest > 0 ? { state: "credit", rest } : { state: "over", rest };
}

/** A return's refund (the screens' state): one money vessel (cash or a transfer vessel) and the rest on the account. */
export type RefundState = { mode: "cash" | "transfer" | "balance" | "mixed"; cash: number; transfer: number; balance: number; method: string };

/** The refund as rows of «طريقة الاسترداد» (no row = all on the customer's / supplier's account). */
export function refundRows(s: RefundState): { method: string; amount: number }[] {
  if (s.mode === "cash") return [{ method: "cash", amount: s.cash }];
  if (s.mode === "transfer") return [{ method: s.method, amount: s.transfer }];
  if (s.mode === "balance") return [];
  const out: { method: string; amount: number }[] = [];
  if (s.cash > 0) out.push({ method: "cash", amount: s.cash });
  if (s.transfer > 0) out.push({ method: s.method, amount: s.transfer });
  return out;
}

/** A vessel and an amount picked on the screen → the refund state (the rest of the total goes on the account). */
export function refundFor(method: string | null, amount: number, total: number, prevMethod: string): RefundState {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const amt = r2(Math.min(Math.max(0, amount), total));
  if (!method || amt <= 0.005) return { mode: "balance", cash: 0, transfer: 0, balance: r2(total), method: prevMethod };
  const full = Math.abs(amt - total) < 0.01;
  if (method === "cash") return full ? { mode: "cash", cash: r2(total), transfer: 0, balance: 0, method: prevMethod }
    : { mode: "mixed", cash: amt, transfer: 0, balance: r2(total - amt), method: prevMethod };
  return full ? { mode: "transfer", cash: 0, transfer: r2(total), balance: 0, method }
    : { mode: "mixed", cash: 0, transfer: amt, balance: r2(total - amt), method };
}
