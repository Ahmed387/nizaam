/**
 * «تسوية الوعاء بالأرقام» (migration 0347, owner «طبق» 2026-12-09): for a vessel with numbers the person types the actual
 * money, then spreads it on the numbers. Save only when: at least one number written, every number below zero written,
 * and (written lines + untouched numbers at their balance) = the actual money exactly. The server checks the same.
 */
import { supabase } from "@/integrations/supabase/client";
import { parseTarget } from "@/lib/vesselSplit";
import type { Treatment } from "@/lib/vesselCount";

export interface CountNumber { id: string; holder: string | null; number: string | null; active: boolean; balance: number }
export type CountSplitState = "empty" | "invalid" | "left" | "over" | "done";

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function countSplitOf(numbers: CountNumber[], typed: Record<string, string>, actualText: string) {
  let total = 0; let written = 0; let invalid = false;
  const negativesMissing: CountNumber[] = [];
  for (const n of numbers) {
    const t = parseTarget(typed[n.id] ?? "");
    if (t === null) {
      total += Number(n.balance);
      if (Number(n.balance) < 0) negativesMissing.push(n);
      continue;
    }
    if (!Number.isFinite(t) || t < 0) { invalid = true; continue; }
    written++; total += t;
  }
  total = r2(total);
  const actual = parseTarget(actualText);
  const hasActual = actual !== null && Number.isFinite(actual) && actual >= 0;
  const left = hasActual ? r2((actual as number) - total) : 0;
  const state: CountSplitState = invalid ? "invalid" : written === 0 ? "empty"
    : !hasActual ? "left" : Math.abs(left) < 0.01 ? "done" : left > 0 ? "left" : "over";
  return { total, written, left, state, invalid, negativesMissing, hasActual };
}
export type CountSplit = ReturnType<typeof countSplitOf>;

/** what stops the save (null = ready) */
export function countSplitProblem(s: CountSplit): string | null {
  if (s.invalid) return "يوجد رقم مكتوب بشكل غير صحيح — اكتب صفر أو أكثر";
  if (s.written === 0) return "وزّع الأموال على رقم واحد على الأقل";
  if (s.negativesMissing.length) return `رصيد الرقم ${s.negativesMissing.map((n) => n.number ?? n.holder).join("، ")} سالب — اكتب رصيده الفعلي`;
  if (!s.hasActual) return "اكتب الأموال الفعلية أولاً";
  if (s.state === "left") return `يتبقى ${money(s.left)} لم يُوزَّع على الأرقام`;
  if (s.state === "over") return `زيادة في التوزيع ${money(-s.left)} عن الأموال الفعلية`;
  return null;
}

/** only the numbers that were written */
export function countSplitLines(numbers: CountNumber[], typed: Record<string, string>) {
  return numbers.flatMap((n) => {
    const t = parseTarget(typed[n.id] ?? "");
    return t === null || !Number.isFinite(t) ? [] : [{ id: n.id, target: t }];
  });
}

const rpc = (fn: string, args: Record<string, unknown>) => (supabase.rpc as any)(fn, args);

export async function fetchCountNumbers(branchId: string, method: string, date?: string | null, time?: string | null): Promise<CountNumber[]> {
  const { data, error } = await rpc("vessel_count_numbers", { p_branch: branchId, p_method: method, p_date: date || null, p_time: time || null });
  if (error) throw error;
  return ((data ?? []) as CountNumber[]).map((n) => ({ ...n, balance: Number(n.balance) }));
}

export async function submitVesselCountSplit(a: {
  branchId: string; method: string; actual: number; lines: { id: string; target: number }[]; note?: string; date?: string | null;
  time?: string | null; treatment?: Treatment | null; employeeId?: string | null; reason?: string;
}) {
  const { data, error } = await rpc("submit_vessel_count_split", {
    p_branch: a.branchId, p_method: a.method, p_actual: a.actual, p_lines: a.lines, p_note: a.note?.trim() || null,
    p_date: a.date || null, p_treatment: a.treatment || null, p_employee: a.employeeId || null, p_reason: a.reason?.trim() || null,
    p_time: a.time || null,
  });
  if (error) throw error;
  return data as { id: string; number: string; status: string; difference: number; voucher?: string };
}
