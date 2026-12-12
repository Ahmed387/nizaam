/**
 * «تسوية مؤقتة» للجرد (migration 0376, owner 2026-12-12): the count is settled for real (quantities, «فروقات الجرد») but
 * stays marked until the owner comes back to it — «تأكيد نهائي» keeps it, «تعديل الجرد» puts everything back and opens the
 * count for editing (an item sold meanwhile goes below zero and the owner is told which).
 */
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { rpcErrorText } from "@/lib/rpcError";

/** what the owner's «على مَن يقع الفرق؟» moved away from this year's profit (0379) */
export type MovedEmployee = { name: string; mode: "advance" | "penalty"; amount: number; doc: string; monthly: number | null };
export type Moved = { prior_short: number; prior_surplus: number; employees: MovedEmployee[] };
export const NO_MOVE: Moved = { prior_short: 0, prior_surplus: 0, employees: [] };
export type ProvisionalCount = {
  id: string; branch_id: string; branch: string; provisional_at: string; approved_at: string | null;
  items: number; shortage: number; surplus: number; sold_after: number; moved?: Moved;
};

export function normMoved(m: any): Moved {
  if (!m || typeof m !== "object") return NO_MOVE;
  return {
    prior_short: Number(m.prior_short) || 0, prior_surplus: Number(m.prior_surplus) || 0,
    employees: Array.isArray(m.employees) ? m.employees.map((e: any) => ({ name: String(e.name ?? ""), mode: e.mode === "penalty" ? "penalty" : "advance",
      amount: Number(e.amount) || 0, doc: String(e.doc ?? ""), monthly: e.monthly == null ? null : Number(e.monthly) })) : [],
  };
}
export type ReopenResult = { session: string; items: number; reverted_value: number; negative: { product_id: string; name: string; quantity: number }[] };

export const PROVISIONAL_EVENT = "count-provisional-changed";
export const provisionalChanged = () => { try { window.dispatchEvent(new Event(PROVISIONAL_EVENT)); } catch { /* no window */ } };

const rpc = (name: string, args?: Record<string, unknown>) => (supabase.rpc as any)(name, args);

/** what waits for the owner; anybody else (or a database without 0376) gets nothing — never an error on screen */
export async function fetchProvisionalCounts(): Promise<ProvisionalCount[]> {
  const { data, error } = await rpc("count_provisional_list");
  if (error || !Array.isArray(data)) return [];
  return (data as any[]).map((r) => ({ ...r, items: Number(r.items) || 0, shortage: Number(r.shortage) || 0, surplus: Number(r.surplus) || 0,
    sold_after: Number(r.sold_after) || 0, moved: normMoved(r.moved) }));
}

/** is the server side there (0376 applied)? The «تسوية مؤقتة» buttons show only then — never a button that cannot work. */
let availableP: Promise<boolean> | null = null;
export function provisionalAvailable(): Promise<boolean> {
  availableP ??= Promise.resolve(rpc("count_provisional_list")).then((r: any) => !r.error, () => false)
    .then((ok) => { if (!ok) availableP = null; return ok; });
  return availableP;
}
export function useProvisionalAvailable(enabled = true): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => { let on = true; if (enabled) provisionalAvailable().then((v) => { if (on) setOk(v); }); return () => { on = false; }; }, [enabled]);
  return enabled && ok;
}

export async function settleProvisional(sessionId: string): Promise<void> {
  const { error } = await rpc("count_settle_provisional", { p_session: sessionId });
  if (error) throw new Error(rpcErrorText(error));
  provisionalChanged();
}
export async function confirmProvisional(sessionId: string): Promise<void> {
  const { error } = await rpc("count_provisional_confirm", { p_session: sessionId });
  if (error) throw new Error(rpcErrorText(error));
  provisionalChanged();
}
export async function reopenProvisional(sessionId: string, reason: string): Promise<ReopenResult> {
  const { data, error } = await rpc("count_provisional_reopen", { p_session: sessionId, p_reason: reason.trim() || null });
  if (error) throw new Error(rpcErrorText(error));
  provisionalChanged();
  return { ...(data as any), negative: (data as any)?.negative ?? [] } as ReopenResult;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
/** + مكسب / − خسارة of the settlement on THIS YEAR's profit — what went to prior years or to an employee is not in it */
export function provisionalNet(p: Pick<ProvisionalCount, "shortage" | "surplus" | "moved">): number {
  const m = p.moved ?? NO_MOVE;
  const emp = m.employees.reduce((t, e) => t + e.amount, 0);
  return r2((p.surplus - m.prior_surplus) - (p.shortage - m.prior_short - emp));
}
/** the whole picture: this year, prior years (net), each employee */
export function provisionalSplit(p: Pick<ProvisionalCount, "shortage" | "surplus" | "moved">) {
  const m = p.moved ?? NO_MOVE;
  return { year: provisionalNet(p), prior: r2(m.prior_surplus - m.prior_short), employees: m.employees,
    moved: m.prior_short > 0 || m.prior_surplus > 0 || m.employees.length > 0 };
}
/** «ا/محمد طه — سلفة SJ-0001: 63,156 (1,000 شهريًا)» */
export function movedEmployeeText(e: MovedEmployee, money: (n: number) => string): string {
  return e.mode === "advance"
    ? `${e.name} — سلفة ${e.doc}: ${money(e.amount)}${e.monthly ? ` (${money(e.monthly)} شهريًا)` : ""}`
    : `${e.name} — جزاء ${e.doc}: ${money(e.amount)} مرة واحدة`;
}

/** «منذ 3 أيام» — how long it has waited */
export function waitedText(iso: string, now: Date = new Date()): string {
  const mins = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return mins <= 1 ? "الآن" : `منذ ${mins} دقيقة`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours === 1 ? "منذ ساعة" : hours === 2 ? "منذ ساعتين" : `منذ ${hours} ساعة`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "منذ يوم" : days === 2 ? "منذ يومين" : `منذ ${days} يومًا`;
}

/** what «تعديل الجرد» will do, said before it runs */
export function reopenWarning(p: ProvisionalCount): string {
  const base = `ترجع كميات ${p.items} صنف كما كانت قبل التسوية، ويُعكس قيد «فروقات الجرد» في يومه، ويُفتح الجرد للتعديل.`;
  const emp = (p.moved?.employees ?? []).map((e) => e.doc).filter(Boolean);
  const withEmp = emp.length ? `${base} وتُلغى ${emp.length === 1 ? "سند" : "سندات"} عجز الجرد على الموظفين (${emp.join("، ")}).` : base;
  return p.sold_after > 0 ? `${withEmp} ${p.sold_after} صنف منها بِيع منه بعد التسوية — رصيده قد يصبح بالسالب وستصلك قائمته.` : withEmp;
}

/** the sentence after «تعديل الجرد» */
export function reopenDoneText(r: ReopenResult): string {
  const neg = r.negative.length;
  return neg ? `رجعت التسوية (${r.items} صنف) وفُتح الجرد للتعديل — ${neg} صنف أصبح بالسالب: ${r.negative.slice(0, 5).map((n) => `${n.name} (${n.quantity})`).join("، ")}${neg > 5 ? "…" : ""}`
    : `رجعت التسوية (${r.items} صنف) وفُتح الجرد للتعديل`;
}
