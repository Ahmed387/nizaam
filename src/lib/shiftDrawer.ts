import { supabase } from "@/integrations/supabase/client";

/**
 * Shifts v2 (migration 0368, owner 2026-12-11 «ظبط نظام الورديات من أوله لآخره»):
 * - the shift is matched on the CASH DRAWER only;
 * - money the owner / an admin moves in cash while somebody else's shift is open asks «من الدرج ولا من بره؟»
 *   (`set_drawer_intent`), no answer = outside the drawer;
 * - transfers / requests waiting for an answer are not part of the open shift, they show apart, and the answers
 *   show on the next opening.
 */

export interface LedgerRow {
  id: string;
  at: string;
  type: "income" | "expense";
  amount: number;
  category: string | null;
  description: string | null;
  doc: string | null;
  by: string | null;
  counted: boolean;
}

export interface ShiftLedger {
  blind: boolean;
  opening: number;
  expected: number;
  rows: LedgerRow[];
}

export interface LedgerLine extends LedgerRow {
  inAmt: number;
  outAmt: number;
  /** drawer after this row (rows outside the drawer leave it as it was) */
  balance: number;
}

export async function fetchShiftLedger(shiftId: string): Promise<ShiftLedger> {
  const { data, error } = await (supabase.rpc as any)("shift_cash_ledger", { p_shift: shiftId });
  if (error) throw error;
  const d = (data ?? {}) as any;
  return {
    blind: !!d.blind,
    opening: Number(d.opening ?? 0),
    expected: Number(d.expected ?? 0),
    rows: ((d.rows ?? []) as any[]).map((r) => ({ ...r, amount: Number(r.amount ?? 0), counted: r.counted !== false })),
  };
}

/** running drawer balance; only rows that are in the drawer move it */
export function ledgerLines(opening: number, rows: LedgerRow[]): LedgerLine[] {
  let bal = opening;
  return rows.map((r) => {
    const inAmt = r.type === "income" ? r.amount : 0;
    const outAmt = r.type === "income" ? 0 : r.amount;
    if (r.counted) bal = Math.round((bal + inAmt - outAmt) * 100) / 100;
    return { ...r, inAmt, outAmt, balance: bal };
  });
}

export function ledgerTotals(rows: LedgerRow[]) {
  let inn = 0, out = 0, outside = 0, outsideCount = 0;
  for (const r of rows) {
    if (!r.counted) { outside += r.type === "income" ? r.amount : -r.amount; outsideCount++; continue; }
    if (r.type === "income") inn += r.amount; else out += r.amount;
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  return { in: round(inn), out: round(out), outside: round(outside), outsideCount };
}

export async function setRowInDrawer(treasuryId: string, inDrawer: boolean) {
  const { error } = await (supabase.rpc as any)("set_treasury_in_drawer", { p_id: treasuryId, p_in: inDrawer });
  if (error) throw error;
}

/** «من الدرج / من بره» for the next cash movement of this user in this branch (15 minutes); null clears it */
export async function setDrawerIntent(branchId: string, inDrawer: boolean | null) {
  const { error } = await (supabase.rpc as any)("set_drawer_intent", { p_branch: branchId, p_in_drawer: inDrawer });
  if (error) throw error;
}

export type PendingKind = "money_out" | "money_in" | "goods_out" | "goods_in" | "request";
export interface PendingItem {
  kind: PendingKind;
  at: string;
  amount?: number;
  qty?: number;
  item?: string | null;
  other?: string | null;
  by?: string | null;
  label?: string | null;
  note?: string | null;
  result?: "accepted" | "partial" | "rejected" | string;
  who?: string | null;
  received?: number | null;
  returned?: number | null;
}
export interface PendingItems { since: string | null; pending: PendingItem[]; answered: PendingItem[] }

export async function fetchShiftPending(branchId: string, shiftId?: string | null): Promise<PendingItems> {
  const { data, error } = await (supabase.rpc as any)("shift_pending_items", { p_branch: branchId, p_shift: shiftId ?? null });
  if (error) throw error;
  const d = (data ?? {}) as any;
  return { since: d.since ?? null, pending: d.pending ?? [], answered: d.answered ?? [] };
}

const KIND: Record<PendingKind, string> = {
  money_out: "تحويل فلوس لفرع",
  money_in: "تحويل فلوس وارد من فرع",
  goods_out: "تحويل بضاعة لفرع",
  goods_in: "تحويل بضاعة وارد من فرع",
  request: "طلب موافقة",
};

/** one line in plain Arabic, e.g. «تحويل فلوس لفرع سكة تلة — 20,000 ج.م» */
export function pendingTitle(p: PendingItem, fmt: (n: number) => string): string {
  const base = KIND[p.kind] ?? p.kind;
  const what = p.kind === "request"
    ? (p.label ? `: ${p.label}` : "")
    : p.kind.startsWith("goods")
      ? ` ${p.other ?? ""} — ${p.item ?? "صنف"} × ${Number(p.qty ?? 0)}`
      : ` ${p.other ?? ""} — ${fmt(Number(p.amount ?? 0))}`;
  return `${base}${what}`.replace(/\s+/g, " ").trim();
}

export function answerText(p: PendingItem, fmt: (n: number) => string): string {
  const who = p.who ? ` (${p.who})` : "";
  if (p.result === "rejected" || p.result === "refused") return `رُفض${who}${p.note ? ` — السبب: ${p.note}` : ""}`;
  if (p.result === "partial") {
    const got = p.kind.startsWith("goods") ? `${Number(p.received ?? 0)} من ${Number(p.qty ?? 0)}` : fmt(Number(p.received ?? 0));
    return `استُلم جزء${who}: ${got}${p.kind === "money_out" && p.returned ? ` — رجع للدرج ${fmt(Number(p.returned))}` : ""}`;
  }
  return `تمت الموافقة${who}`;
}

export function answerTone(p: PendingItem): "ok" | "warn" | "bad" {
  if (p.result === "rejected" || p.result === "refused") return "bad";
  if (p.result === "partial") return "warn";
  return "ok";
}

/** the count typed by the person: never empty, never negative */
export function countProblem(v: string): string | null {
  if (v.trim() === "") return "اكتب المبلغ الذي عددته في الدرج";
  const n = Number(v);
  if (!Number.isFinite(n)) return "اكتب رقمًا صحيحًا";
  if (n < 0) return "لا يُقبل رقم سالب — اكتب ما في الدرج فعلًا";
  return null;
}
