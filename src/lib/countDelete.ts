/**
 * «مسح الجرد» / «إلغاء الجرد» / «الجرود النشطة — الملغاة» (0416, owner «نفذ» 2026-12-19):
 *  - إلغاء الجرد: a count not approved yet (counting / reviewing / pending_approval) — the manager too; the one who opened
 *    it is told in the bell.
 *  - مسح الجرد: an approved count, owner only, even when sales / purchases happened on its items after the approval: only
 *    what the approval did is taken back. The screen warns twice (owner «يحذر برسالتين»): first the operations that
 *    happened on the count's items after it was approved and what a salary / distribution already paid, then «راجع قبل
 *    التنفيذ» with what the delete writes (the server runs it and rolls it back).
 *  - both go to the «الجرود الملغاة» tab with who / when / why.
 */
import { supabase } from "@/integrations/supabase/client";

export interface DeleteOp { kind: string; doc: string | null; at: string; item: string | null; qty: number }
export interface DeletePaid { who: string | null; doc: string | null; text: string }
export interface DeleteItem { code: string | null; name: string | null; before: number; after: number; change: number }
export interface DeletePerson { kind: string; who: string | null; doc: string | null; amount: number | null; text: string }
export interface DeleteEntryLine { code: string; account: string; debit: number; credit: number; description: string | null }
export interface DeleteEntry { number: string; date: string; description: string; lines: DeleteEntryLine[] }
export interface DeleteDry {
  number: string; items: DeleteItem[]; negative: { code: string | null; name: string | null; quantity: number }[];
  people: DeletePerson[]; entries: DeleteEntry[]; reverted_value: number;
}
export interface DeletePreview { approved_at: string | null; provisional: boolean; ops: DeleteOp[]; paid: DeletePaid[]; dry: DeleteDry | null }

export async function fetchDeletePreview(sessionId: string): Promise<DeletePreview> {
  const { data, error } = await (supabase.rpc as any)("count_delete_preview", { p_session: sessionId });
  if (error) throw error;
  const d = (data ?? {}) as any;
  const dry = d.dry ? {
    number: d.dry.number ?? "", items: d.dry.items ?? [], negative: d.dry.negative ?? [], people: d.dry.people ?? [],
    entries: d.dry.entries ?? [], reverted_value: Number(d.dry.reverted_value ?? 0),
  } : null;
  return { approved_at: d.approved_at ?? null, provisional: !!d.provisional, ops: d.ops ?? [], paid: d.paid ?? [], dry };
}

export async function deleteCount(sessionId: string, reason: string): Promise<any> {
  const { data, error } = await (supabase.rpc as any)("count_delete_session", { p_session: sessionId, p_reason: reason.trim() || null });
  if (error) throw error;
  return data;
}

export async function cancelOpenCount(sessionId: string, reason: string): Promise<void> {
  const { error } = await (supabase.rpc as any)("cancel_open_inventory_session", { p_session: sessionId, p_reason: reason.trim() || null });
  if (error) throw error;
}

/** the two tabs: a cancelled or deleted count goes to «الجرود الملغاة» */
export type CountView = "active" | "cancelled";
export const isCancelledCount = (r: { status?: string | null }) => r.status === "cancelled";
export const inView = (r: { status?: string | null }, v: CountView) => (v === "cancelled") === isCancelledCount(r);

/** «ممسوح» for an approved count taken back, «ملغى» for one cancelled before approval */
export const cancelKindLabel = (kind: string | null | undefined) => (kind === "deleted" ? "ممسوح" : "ملغى");

/** «3 فواتير بيع، 1 شراء» — the first warning in a line */
export function opsSummary(ops: DeleteOp[]): string {
  const by = new Map<string, number>();
  ops.forEach((o) => by.set(o.kind, (by.get(o.kind) ?? 0) + 1));
  return Array.from(by.entries()).map(([k, n]) => `${n} ${k}`).join("، ");
}

/** the net of the count's own entries taken back: shortage reversed (+) and surplus reversed (−), by the inventory account */
export function stockValueBack(entries: DeleteEntry[]): number {
  let v = 0;
  entries.forEach((e) => e.lines.forEach((l) => { if (l.code === "1300") v += Number(l.debit || 0) - Number(l.credit || 0); }));
  return Math.round(v * 100) / 100;
}
