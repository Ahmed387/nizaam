/**
 * «صندوق الوارد» (owner «نفذ» 2026-12-04): ONE page for everything a person has to decide («الوارد») and everything he sent
 * that still waits («الصادر»), grouped by kind. Each person sees only his own remit: the same rules the old pages used
 * (owner / admin / branch manager / the person's receive switches per branch). The decisions themselves go through the
 * existing doors (approval RPCs, partial_confirm_transfer, receive_treasury_transfer, settle_shift_opening).
 */
export type InboxCat = "docs" | "below_cost" | "discounts" | "voids" | "advances" | "branch_requests" | "stock_in" | "money_in" | "shift_diffs" | "eta" | "count_provisional";

export const INBOX_CATS: { key: InboxCat; label: string }[] = [
  { key: "docs", label: "تعديل وإلغاء المستندات" },
  { key: "below_cost", label: "البيع بأقل من التكلفة" },
  { key: "discounts", label: "الخصم" },
  { key: "voids", label: "إلغاء الدفعات" },
  { key: "advances", label: "السلف" },
  { key: "branch_requests", label: "طلبات من الفروع" },
  { key: "stock_in", label: "استلام بضاعة" },
  { key: "money_in", label: "استلام أموال" },
  { key: "shift_diffs", label: "فروق العهدة" },
  { key: "eta", label: "الرفع لمنظومة الضرائب" },
  { key: "count_provisional", label: "تسويات الجرد المؤقتة" },
];
export const inboxCatLabel = (k: InboxCat) => INBOX_CATS.find((c) => c.key === k)?.label ?? k;

export type InboxWho = {
  isOwner: boolean;
  isAdmin: boolean;
  isBranchManager: boolean;
  can: (key: string) => boolean;
  /** the branches where he may receive stock / money (his per-branch switches) */
  stockBranches: string[];
  moneyBranches: string[];
  /** 0321: the branches where he may SEND goods / money — he answers what other branches ask of them */
  sendGoodsBranches?: string[];
  sendMoneyBranches?: string[];
};

/** which kinds this person decides — a kind he has no say in is not shown at all (owner «يشوف اللي من اختصاصه فقط») */
export function inboxVisible(w: InboxWho): Record<InboxCat, boolean> {
  return {
    docs: w.can("admin_approvals_requests.view"),
    below_cost: w.isOwner,
    discounts: w.can("admin_approvals_discounts.view") || w.isAdmin || w.isBranchManager,
    voids: w.isOwner || w.isAdmin || w.isBranchManager,
    advances: w.can("admin_approvals_advances.view"),
    branch_requests: (w.sendGoodsBranches?.length ?? 0) + (w.sendMoneyBranches?.length ?? 0) > 0,
    stock_in: w.stockBranches.length > 0,
    money_in: w.moneyBranches.length > 0,
    shift_diffs: w.isOwner,
    // 0326: documents waiting for «قبول / رفض» before they go to the tax system
    eta: w.isOwner || w.can("eta_issue.update"),
    // 0376: provisional count settlements wait for the owner's «تأكيد نهائي / تعديل الجرد»
    count_provisional: w.isOwner,
  };
}

/** the first kind with something waiting, else the first kind he may see */
export function firstCat(visible: Record<InboxCat, boolean>, counts: Partial<Record<InboxCat, number>>): InboxCat | null {
  const shown = INBOX_CATS.map((c) => c.key).filter((k) => visible[k]);
  return shown.find((k) => (counts[k] ?? 0) > 0) ?? shown[0] ?? null;
}

export const inboxTotal = (visible: Record<InboxCat, boolean>, counts: Partial<Record<InboxCat, number>>) =>
  INBOX_CATS.reduce((s, c) => s + (visible[c.key] ? counts[c.key] ?? 0 : 0), 0);

/** old addresses → the inbox on the same kind / box */
export const OLD_TAB_TO_CAT: Record<string, InboxCat> = { approvals: "docs", discounts: "discounts", advances: "advances", below_cost: "below_cost" };

/** «الصادر»: one line per thing he sent that is still waiting (or was decided lately) */
export type OutItem = { kind: string; id: string; label: string; branch?: string | null; at: string; status: "pending" | "approved" | "rejected"; note?: string | null; link?: string | null;
  /** a more exact word than the three states («تم تنفيذ جزء», «ملغي») */
  statusText?: string;
  /** 0321: a «طلب من فرع» he may still take back */
  cancelRequestId?: string };
export const OUT_STATUS_LABEL: Record<OutItem["status"], string> = { pending: "بانتظار الرد", approved: "تمت الموافقة", rejected: "مرفوض" };

/** a stock / money transfer, an approval, a discount, an advance or a below-cost request → the same three states */
export function outStatus(kind: string, r: any): OutItem["status"] {
  if (kind === "stock") return r.status === "pending" ? "pending" : r.status === "rejected" ? "rejected" : "approved";
  if (kind === "money") {
    if (r.cancelled_at || r.rejected_at || r.approval_status === "refused") return "rejected";
    return r.acknowledged_at ? "approved" : "pending";
  }
  if (kind === "advance") {
    if (r.status === "rejected") return "rejected";
    return r.status === "approved" ? "approved" : "pending";
  }
  const s = String(r.status ?? "pending");
  return s === "pending" ? "pending" : s === "rejected" || s === "expired" || s === "cancelled" ? "rejected" : "approved";
}
