/**
 * «طلب من فرع» (migration 0321, owner 2026-12-04): an employee asks ANOTHER branch for goods or money. The request moves
 * nothing; the asked branch rejects it with a reason or sends what it wants through the normal send window, and the send
 * is linked back (fulfill_branch_request) — «اتنفذ» when every requested line went in full, else «اتنفذ جزء».
 */
export type BranchRequestKind = "goods" | "money";
export type BranchRequestStatus = "pending" | "fulfilled" | "partial" | "rejected" | "cancelled";
export type ReqItem = { product_id: string; product_name?: string; sku?: string | null; quantity: number };
export type BranchRequest = {
  id: string; request_number: string; kind: BranchRequestKind; from_branch_id: string; to_branch_id: string; requested_by: string;
  items: ReqItem[] | null; amount: number | null; reason: string | null; status: BranchRequestStatus; decision_note?: string | null;
  sent?: any; created_at: string;
};

export const BR_STATUS_LABEL: Record<BranchRequestStatus, string> = {
  pending: "بانتظار الرد", fulfilled: "تم التنفيذ", partial: "تم تنفيذ جزء", rejected: "مرفوض", cancelled: "ملغي",
};
export const BR_KIND_LABEL: Record<BranchRequestKind, string> = { goods: "طلب بضاعة من فرع", money: "طلب أموال من فرع" };
/** the send switch the asked branch needs to answer it, and the ask switch of the asking branch */
export const sendKeyOf = (k: BranchRequestKind) => (k === "goods" ? "transfers.create" : "money_transfers.create");
export const askKeyOf = (k: BranchRequestKind) => (k === "goods" ? "transfers.request" : "money_transfers.request");

/** «الصادر» has three states: waiting / done (all or part) / no (rejected or taken back) */
export const brOutStatus = (s: BranchRequestStatus): "pending" | "approved" | "rejected" =>
  s === "pending" ? "pending" : s === "fulfilled" || s === "partial" ? "approved" : "rejected";

const fmtQty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
/** «شاشة 32 × 3، مروحة × 2» — or the amount for money */
export function requestSummary(r: Pick<BranchRequest, "kind" | "items" | "amount">, money: (n: number) => string): string {
  if (r.kind === "money") return money(Number(r.amount ?? 0));
  return (r.items ?? []).map((i) => `${i.product_name ?? "صنف"} × ${fmtQty(Number(i.quantity))}`).join("، ");
}

/** what is wrong with a request before it is sent (the server checks the same) */
export function requestProblem(x: { kind: BranchRequestKind; from: string; to: string; items: { product_id: string; quantity: string | number }[]; amount: string | number }): string | null {
  if (!x.from) return "اختر الفرع اللي هتطلب منه";
  if (x.from === x.to) return "اختر فرعًا آخر غير فرعك";
  if (x.kind === "money") return Number(x.amount) > 0 ? null : "اكتب المبلغ المطلوب";
  const lines = x.items.filter((i) => i.product_id && Number(i.quantity) > 0);
  if (!lines.length) return "أضف صنفًا واحدًا على الأقل بكمية صحيحة";
  if (new Set(lines.map((i) => i.product_id)).size !== lines.length) return "صنف مكرر — اجمعه في سطر واحد";
  return null;
}

/**
 * The send window opened from a request: every requested line, its quantity = what was asked but never more than the
 * branch has (the sender may still change, remove or add lines — owner answer 3). `short` = lines it cannot send in full.
 */
export function prefillSend(items: ReqItem[], available: (productId: string) => number | undefined) {
  const short: { name: string; asked: number; have: number }[] = [];
  const lines = items.map((i) => {
    const have = Math.max(0, Number(available(i.product_id) ?? 0));
    const asked = Number(i.quantity);
    if (have < asked) short.push({ name: i.product_name ?? "صنف", asked, have });
    return { product_id: i.product_id, quantity: have > 0 ? String(Math.min(asked, have)) : "" };
  });
  return { lines, short };
}

/** «اتنفذ» or «اتنفذ جزء» — the same rule as fulfill_branch_request */
export function coverage(kind: BranchRequestKind, asked: { items?: ReqItem[] | null; amount?: number | null },
  sent: { items?: { product_id: string; quantity: number }[]; amount?: number }): "fulfilled" | "partial" {
  if (kind === "money") return Number(sent.amount ?? 0) >= Number(asked.amount ?? 0) ? "fulfilled" : "partial";
  const got = new Map<string, number>();
  for (const s of sent.items ?? []) got.set(s.product_id, (got.get(s.product_id) ?? 0) + Number(s.quantity));
  return (asked.items ?? []).every((q) => (got.get(q.product_id) ?? 0) >= Number(q.quantity)) ? "fulfilled" : "partial";
}
