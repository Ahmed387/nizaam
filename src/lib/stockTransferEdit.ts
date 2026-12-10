/**
 * 0362 (owner 2026-12-09/10): editing a goods transfer line — the same rule as money (src/lib/treasuryTransfer.ts) and as
 * `edit_stock_transfer_full` on the server. direct = saved at once (not received, or the company owner); request = received
 * less than `graceHours` ago → the receiving branch or the owner approves; owner_only = the grace is over.
 */
export type StockEditMode = "direct" | "request" | "owner_only" | "none";
type Row = { status?: string | null; confirmed_at?: string | null; created_at?: string | null };

export function stockEditMode(r: Row, o: { isOwner: boolean; graceHours: number; now?: Date }): StockEditMode {
  const st = r.status ?? "pending";
  if (st === "cancelled" || st === "rejected" || st === "refused") return "none";
  if (st !== "confirmed" || o.isOwner) return "direct";
  const at = new Date(r.confirmed_at ?? r.created_at ?? 0).getTime();
  return at + o.graceHours * 3600000 > (o.now ?? new Date()).getTime() ? "request" : "owner_only";
}
export function stockGraceLeft(r: Row, graceHours: number, now = new Date()) {
  const at = new Date(r.confirmed_at ?? r.created_at ?? 0).getTime();
  return Math.max(0, Math.round((at + graceHours * 3600000 - now.getTime()) / 60000));
}
/** cancel: the sender before receipt; after receipt the company owner only (the pieces go back on the transfer's day) */
export function stockCanCancel(r: Row, isOwner: boolean) {
  const st = r.status ?? "pending";
  if (st === "confirmed") return isOwner;
  return st === "pending" || st === "awaiting_approval";
}
export type StockValues = { quantity: number; to_branch?: string | null; note?: string | null };
const txt = (s: unknown) => (s == null || String(s).trim() === "" ? "—" : String(s).trim());
/** «قبل ← بعد» lines (the same fields as `_stock_transfer_diff`) */
export function stockEditDiff(o: StockValues, n: StockValues, branchName: (id: string) => string) {
  const out: { label: string; before: string; after: string }[] = [];
  const add = (label: string, a: string, b: string) => { if (a !== b) out.push({ label, before: a, after: b }); };
  add("الكمية", String(o.quantity), String(n.quantity));
  add("إلى فرع", branchName(o.to_branch ?? "") ?? "—", branchName(n.to_branch ?? "") ?? "—");
  add("الملاحظات", txt(o.note), txt(n.note));
  return out;
}
