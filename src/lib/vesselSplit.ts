/**
 * «أرصدة الأوعية بالأرقام» (migration 0311, owner «نفذ» 2026-12-03): the owner writes, for one branch and one vessel,
 * how much of that branch's money is on each number today. Moving money from «غير موزّع على رقم» to the numbers changes
 * nothing in the till, the books or the profit; only a difference with the vessel in the system is a «تسوية الوعاء».
 */
import { supabase } from "@/integrations/supabase/client";
import type { Treatment } from "@/lib/vesselCount";

export interface SplitNumber { id: string; holder: string | null; number: string | null; active: boolean; balance: number; company_balance: number }
export interface SplitVessel { method: string; label: string; system: number; pending_count: boolean; numbers: SplitNumber[] }
export interface SplitBranch { id: string; name: string; vessels: SplitVessel[] }
export interface SplitHistory {
  id: string; number: string; date: string; branch: string; method: string; label: string;
  system: number; total: number; difference: number; count_number: string | null; by: string | null; at: string; note: string | null;
  lines: { holder: string | null; number: string | null; before: number; target: number }[];
}
export interface SplitBoard { branches: SplitBranch[]; history: SplitHistory[] }

/** what the math needs of a vessel (the screen passes the whole SplitVessel) */
type SplitLike = { system: number; numbers: Pick<SplitNumber, "id" | "balance">[] };

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** what a typed amount means: "" = not written (the number keeps its balance), else a number ≥ 0 or NaN */
export function parseTarget(s: string): number | null {
  const t = s.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[,،\s]/g, "").trim();
  if (t === "") return null;
  return Number(t);
}

/** money of the vessel that no number holds yet (in this branch) */
export function unassignedOf(v: { system: number; numbers: Pick<SplitNumber, "balance">[] }): number {
  return r2(Number(v.system) - v.numbers.reduce((s, n) => s + Number(n.balance), 0));
}

/** numbers below zero left empty — they must be written (an empty one is sent at its negative balance and refused) */
export function negativesLeft<T extends { id: string; balance: number }>(numbers: T[], targets: Record<string, string>): T[] {
  return numbers.filter((n) => Number(n.balance) < 0 && parseTarget(targets[n.id] ?? "") === null);
}

export type SplitState = "same" | "match" | "short" | "over" | "invalid";

/**
 * The split as it stands on the screen. `targets` by number id; a number left empty keeps its balance.
 * total = what the numbers hold after; diff = total − the vessel in the system (− = عجز, + = زيادة).
 */
export function splitOf(v: SplitLike, targets: Record<string, string>) {
  let total = 0; let changed = 0; let invalid = false;
  for (const n of v.numbers) {
    const t = parseTarget(targets[n.id] ?? "");
    if (t === null) { total += Number(n.balance); continue; }
    if (!Number.isFinite(t) || t < 0) { invalid = true; continue; }
    total += t;
    if (Math.abs(t - Number(n.balance)) >= 0.01) changed++;
  }
  total = r2(total);
  const diff = r2(total - Number(v.system));
  const state: SplitState = invalid ? "invalid"
    : Math.abs(diff) < 0.01 ? (changed ? "match" : "same")
    : diff < 0 ? "short" : "over";
  return { total, diff, changed, state };
}

/** one line under the total, like the owner's picture */
export function splitNote(state: SplitState, diff: number, fmt: (n: number) => string): string {
  if (state === "invalid") return "يوجد رقم مكتوب بشكل غير صحيح — اكتب صفرًا أو أكثر";
  if (state === "same") return "اكتب رصيد كل رقم اليوم — لا يوجد تغيير بعد";
  if (state === "match") return "المجموع مطابق — توزيع فقط، دون أي أثر على الأرباح أو الخزينة";
  return `${state === "short" ? "عجز" : "زيادة"} ${fmt(Math.abs(diff))} عن رصيد الوعاء في النظام — ستُسجَّل «تسوية وعاء» حسب اختيارك أدناه`;
}

/** what stops the save (null = ready) */
export function splitProblem(o: { state: SplitState; pending: boolean; diff: number; treatment: Treatment | ""; employeeId: string; reason: string }): string | null {
  if (o.state === "invalid") return "يوجد رقم مكتوب بشكل غير صحيح — اكتب صفرًا أو أكثر";
  if (o.state === "same") return "لا يوجد تغيير — اكتب رصيد الأرقام";
  if (o.pending && (o.state === "short" || o.state === "over")) return "توجد «تسوية وعاء» على هذا الوعاء في انتظار موافقتك — أنهِها أولًا";
  if (o.state === "short" || o.state === "over") {
    if (!o.treatment) return o.state === "short" ? "اختر طريقة تسجيل العجز" : "اختر طريقة تسجيل الزيادة";
    if (o.treatment === "employee" && !o.employeeId) return "اختر الموظف الذي يقع عليه العجز";
    if (!o.reason.trim()) return "اكتب سبب الفرق";
  }
  return null;
}

/** the lines sent: every number of the vessel (an empty one = its balance as it is) */
export function linesOf(v: Pick<SplitLike, "numbers">, targets: Record<string, string>) {
  return v.numbers.map((n) => {
    const t = parseTarget(targets[n.id] ?? "");
    return { id: n.id, target: t === null ? Number(n.balance) : t };
  });
}

const rpc = (fn: string, args: Record<string, unknown>) => (supabase.rpc as any)(fn, args);

export async function fetchSplitBoard(): Promise<SplitBoard> {
  const { data, error } = await rpc("vessel_allocation_board", {});
  if (error) throw error;
  return (data ?? { branches: [], history: [] }) as SplitBoard;
}

export async function saveSplit(a: {
  branchId: string; method: string; lines: { id: string; target: number }[];
  treatment?: Treatment | null; employeeId?: string | null; reason?: string; note?: string;
}) {
  const { data, error } = await rpc("save_vessel_allocation", {
    p_branch: a.branchId, p_method: a.method, p_lines: a.lines, p_treatment: a.treatment || null,
    p_employee: a.employeeId || null, p_reason: a.reason?.trim() || null, p_note: a.note?.trim() || null,
  });
  if (error) throw error;
  return data as { id: string; number: string; system: number; total: number; difference: number; count_number: string | null };
}
