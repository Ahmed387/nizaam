import { accountKey } from "@/lib/vesselAccounts";
/**
 * Money transfer between branches (migration 0140): the receiver types what really arrived; the rest goes back to the
 * sender on the transfer's own day. Same rule as `receive_treasury_transfer` on the server.
 */
export type ReceiveSplit = { received: number; returned: number; error: string | null; needsNote: boolean };

export function receiveSplit(sent: number, received: number | string, note = ""): ReceiveSplit {
  const s = Math.round((Number(sent) || 0) * 100) / 100;
  const r = Math.round((Number(received) || 0) * 100) / 100;
  const returned = Math.round((s - r) * 100) / 100;
  if (!(r >= 0) || r > s) return { received: r, returned, error: `المبلغ يجب أن يكون بين 0 و ${s}`, needsNote: false };
  const needsNote = returned > 0;
  return { received: r, returned, error: needsNote && !note.trim() ? "اكتب سبب الفرق" : null, needsNote };
}

/** 0285: where a money transfer stands (the same words on the screen everywhere). */
export type MoneyTransferState = "waiting" | "refused" | "cancelled" | "rejected" | "confirmed" | "pending";
export function moneyTransferState(r: {
  approval_status?: string | null; cancelled_at?: string | null; rejected_at?: string | null; acknowledged_at?: string | null;
}): MoneyTransferState {
  if (r.cancelled_at) return "cancelled";
  if (r.approval_status === "refused") return "refused";
  if (r.approval_status === "waiting") return "waiting";
  if (r.rejected_at) return "rejected";
  if (r.acknowledged_at) return "confirmed";
  return "pending";
}
export const MONEY_TRANSFER_STATE_LABEL: Record<MoneyTransferState, string> = {
  waiting: "مستني موافقة المالك", refused: "المالك رفضه", cancelled: "تم إلغاء من المرسل",
  rejected: "مرفوض", confirmed: "مؤكد", pending: "بانتظار الاستلام",
};
/** the sender may still edit / cancel it (0285): not received, not refused, not cancelled */
export const senderCanChange = (r: Parameters<typeof moneyTransferState>[0]) => ["waiting", "pending"].includes(moneyTransferState(r));
/** the receiver may act on it now */
export const receiverCanAct = (r: Parameters<typeof moneyTransferState>[0]) => moneyTransferState(r) === "pending";
/** a non-owner's transfer above the owner's limit waits for him (0 = no limit) */
export const needsOwnerApproval = (amount: number, limit: number, isOwner: boolean) => !isOwner && limit > 0 && amount > limit;

/**
 * 0317 (owner 2026-12-03): a branch transfer whose «من حساب» and «على حساب» are the same vessel account number — the money
 * never left that account: no commission and not counted on the account's limit (the server does the same).
 */
export const sameAccountTransfer = (from?: string | null, to?: string | null) => {
  const a = accountKey(from), b = accountKey(to);
  return !!a && a === b;
};

/**
 * 0359 (owner 2026-12-09 «كل حاجة تقدر تتغير قبل الاستلام»، «تعديل بعد الاستلام … ساعتين»): what «تعديل» does for this user.
 * direct = saved at once (not received yet, or the company owner); request = received less than `graceHours` ago →
 * the receiving branch or the owner approves first; owner_only = the grace is over; none = cancelled / rejected / refused.
 * Same rule as `edit_money_transfer_full` on the server.
 */
export type TransferEditMode = "direct" | "request" | "owner_only" | "none";
type TrRow = Parameters<typeof moneyTransferState>[0];
export function graceLeft(r: { acknowledged_at?: string | null }, graceHours: number, now = new Date()): number {
  if (!r.acknowledged_at) return 0;
  const left = new Date(r.acknowledged_at).getTime() + graceHours * 3600000 - now.getTime();
  return Math.max(0, Math.round(left / 60000));
}
export function transferEditMode(r: TrRow, o: { isOwner: boolean; graceHours: number; now?: Date }): TransferEditMode {
  const st = moneyTransferState(r);
  if (st === "cancelled" || st === "rejected" || st === "refused") return "none";
  if (st !== "confirmed" || o.isOwner) return "direct";
  return graceLeft(r, o.graceHours, o.now) > 0 ? "request" : "owner_only";
}
/** cancel: the sender before receipt; after receipt the company owner only (both sides go back on the transfer's day) */
export const canCancelTransfer = (r: TrRow, isOwner: boolean) => {
  const st = moneyTransferState(r);
  if (st === "confirmed") return isOwner;
  return st === "waiting" || st === "pending";
};

export type TransferValues = { amount: number; fee?: number; method?: string; from_account?: string | null; to_branch?: string;
  to_account?: string | null; note?: string | null; date?: string | null };
const money = (n: unknown) => Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const txt = (s: unknown) => (s == null || String(s).trim() === "" ? "—" : String(s).trim());
/** «قبل ← بعد» lines of an edit (the same fields as `_money_transfer_diff`) */
export function transferEditDiff(o: TransferValues, n: TransferValues, names: { branchName: (id: string) => string; vesselName: (m: string) => string }) {
  const out: { label: string; before: string; after: string }[] = [];
  const add = (label: string, a: string, b: string) => { if (a !== b) out.push({ label, before: a, after: b }); };
  add("المبلغ", money(o.amount), money(n.amount));
  add("العمولة", money(o.fee), money(n.fee));
  add("الوعاء", names.vesselName(o.method ?? "cash"), names.vesselName(n.method ?? "cash"));
  add("من رقم", txt(o.from_account), txt(n.from_account));
  add("إلى فرع", names.branchName(o.to_branch ?? ""), names.branchName(n.to_branch ?? ""));
  add("إلى رقم", txt(o.to_account), txt(n.to_account));
  add("الملاحظات", txt(o.note), txt(n.note));
  add("التاريخ", txt(o.date), txt(n.date));
  return out;
}
