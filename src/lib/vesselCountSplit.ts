/**
 * «تسوية الوعاء بالأرقام» (migration 0347, owner «طبق» 2026-12-09): for a vessel with numbers the person types the actual
 * money, then spreads it on the numbers. Save only when: at least one number written, every number below zero written,
 * and (written lines + untouched numbers at their balance) = the actual money exactly. The server checks the same.
 */
import { supabase } from "@/integrations/supabase/client";
import { parseTarget } from "@/lib/vesselSplit";
import type { SplitMode, Treatment } from "@/lib/vesselCount";

export interface OtherPart { branch_id: string; branch: string; balance: number }
/** `balance` = this branch's part; a SHARED number (0355: one wallet for every branch) also has `whole` and the other branches' parts */
export interface CountNumber { id: string; holder: string | null; number: string | null; active: boolean; balance: number;
  shared?: boolean; whole?: number | null; others?: OtherPart[] | null }

/** what the line shows and what decides «سالب»: the whole wallet of a shared number, this branch's part of a dedicated one */
export const lineBalance = (n: CountNumber) => (n.shared && n.whole != null ? Number(n.whole) : Number(n.balance));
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
      if (lineBalance(n) < 0) negativesMissing.push(n);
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

/** 0355: the other branches' change — each one's part on every WRITTEN shared number goes to 0 (− its part), by branch */
export function othersEffect(numbers: CountNumber[], typed: Record<string, string>) {
  const by = new Map<string, { branch_id: string; branch: string; change: number }>();
  for (const n of numbers) {
    const t = parseTarget(typed[n.id] ?? "");
    if (t === null || !Number.isFinite(t) || !n.shared) continue;
    for (const o of n.others ?? []) {
      const cur = by.get(o.branch_id) ?? { branch_id: o.branch_id, branch: o.branch, change: 0 };
      cur.change = r2(cur.change - Number(o.balance));
      by.set(o.branch_id, cur);
    }
  }
  return [...by.values()].filter((x) => Math.abs(x.change) >= 0.01).sort((a, b) => a.branch.localeCompare(b.branch, "ar"));
}

/** only the numbers that were written */
export function countSplitLines(numbers: CountNumber[], typed: Record<string, string>) {
  return numbers.flatMap((n) => {
    const t = parseTarget(typed[n.id] ?? "");
    return t === null || !Number.isFinite(t) ? [] : [{ id: n.id, target: t }];
  });
}

/** 0357: how a shared wallet's difference is split (sent only for a shared count) */
export interface SplitChoice { mode: SplitMode; branch?: string | null; parts?: { branch_id: string; amount: number }[] | null }
const splitArgs = (c?: SplitChoice | null) => (c ? { p_split_mode: c.mode, p_split_branch: c.mode === "one" ? c.branch ?? null : null,
  p_split_parts: c.mode === "parts" ? c.parts ?? null : null } : {});

const rpc = (fn: string, args: Record<string, unknown>) => (supabase.rpc as any)(fn, args);

export async function fetchCountNumbers(branchId: string, method: string, date?: string | null, time?: string | null): Promise<CountNumber[]> {
  const { data, error } = await rpc("vessel_count_numbers", { p_branch: branchId, p_method: method, p_date: date || null, p_time: time || null });
  if (error) throw error;
  return normNumbers(data);
}
const normNumbers = (data: unknown) => ((data ?? []) as CountNumber[]).map((n) => ({ ...n, balance: Number(n.balance),
  whole: n.whole == null ? null : Number(n.whole), others: (n.others ?? []).map((o) => ({ ...o, balance: Number(o.balance) })) }));

/** 0356: the numbers of a count being edited — without what that count (and its children) did to them */
export async function fetchCountNumbersEdit(countId: string, date?: string | null, time?: string | null): Promise<CountNumber[]> {
  const { data, error } = await rpc("vessel_count_numbers_edit", { p_count: countId, p_date: date || null, p_time: time || null });
  if (error) throw error;
  return normNumbers(data);
}

/** 0355: «تعديل» of a count with numbers — the same window as creating it */
export async function editVesselCountSplit(a: {
  id: string; actual: number; lines: { id: string; target: number }[]; reason: string; note?: string; date?: string | null;
  time?: string | null; treatment?: Treatment | null; employeeId?: string | null; split?: SplitChoice | null;
}) {
  const { data, error } = await rpc("edit_vessel_count_split", {
    p_id: a.id, p_actual: a.actual, p_lines: a.lines, p_reason: a.reason.trim(), p_treatment: a.treatment || null,
    p_employee: a.employeeId || null, p_note: a.note?.trim() || null, p_date: a.date || null, p_time: a.time || null, ...splitArgs(a.split),
  });
  if (error) throw error;
  return data as { id: string; number: string; status: string; difference: number; voucher?: string; replaces?: string };
}

export async function submitVesselCountSplit(a: {
  branchId: string; method: string; actual: number; lines: { id: string; target: number }[]; note?: string; date?: string | null;
  time?: string | null; treatment?: Treatment | null; employeeId?: string | null; reason?: string; split?: SplitChoice | null;
}) {
  const { data, error } = await rpc("submit_vessel_count_split", {
    p_branch: a.branchId, p_method: a.method, p_actual: a.actual, p_lines: a.lines, p_note: a.note?.trim() || null,
    p_date: a.date || null, p_treatment: a.treatment || null, p_employee: a.employeeId || null, p_reason: a.reason?.trim() || null,
    p_time: a.time || null, ...splitArgs(a.split),
  });
  if (error) throw error;
  return data as { id: string; number: string; status: string; difference: number; voucher?: string };
}

/* ---------------- 0357: a count on a SHARED wallet (owner «طبق» 2026-12-10) ---------------- */
/** a written shared number makes the count ONE count of the whole wallet for every branch */
export function isSharedCount(numbers: CountNumber[], typed: Record<string, string>) {
  return numbers.some((n) => n.shared && parseTarget(typed[n.id] ?? "") !== null);
}

/** each other branch's part on the WRITTEN shared numbers — it moves to the counting branch (a transfer, no profit effect) */
export type Unassigned = { branch_id: string; branch: string; amount: number };
/**
 * The other branches' parts of a shared count. 0360 (owner «(أ)»): when the other branches' unnumbered money in that vessel
 * is given (`vessel_shared_unassigned`), it joins their part — it moves to the counting branch too (`_shared_parts_at`).
 */
export function sharedMoves(numbers: CountNumber[], typed: Record<string, string>, unassigned?: Unassigned[]): { branch_id: string; branch: string; part: number; unassigned?: number }[] {
  const base = othersEffect(numbers, typed).map((o) => ({ branch_id: o.branch_id, branch: o.branch, part: r2(-o.change) }));
  if (!unassigned) return base;
  if (!isSharedCount(numbers, typed)) return [];
  const by = new Map(base.map((m) => [m.branch_id, { ...m, unassigned: 0 }]));
  for (const u of unassigned) {
    const cur = by.get(u.branch_id) ?? { branch_id: u.branch_id, branch: u.branch, part: 0, unassigned: 0 };
    cur.part = r2(cur.part + Number(u.amount)); cur.unassigned = r2(cur.unassigned + Number(u.amount));
    by.set(u.branch_id, cur);
  }
  return [...by.values()].filter((m) => Math.abs(m.part) >= 0.01).sort((a, b) => a.branch.localeCompare(b.branch, "ar"));
}
export async function fetchSharedUnassigned(branchId: string, method: string, date?: string | null, time?: string | null, countId?: string | null): Promise<Unassigned[]> {
  const { data, error } = await rpc("vessel_shared_unassigned", { p_branch: branchId, p_method: method, p_date: date || null, p_time: time || null, p_count: countId || null });
  if (error) throw error;
  return ((data ?? []) as Unassigned[]).map((u) => ({ ...u, amount: Number(u.amount) }));
}
export type SharedMove = ReturnType<typeof sharedMoves>[number];

export const SPLIT_MODES: { value: SplitMode; title: string; effect: string }[] = [
  { value: "equal", title: "بالتساوي على الفروع", effect: "كل فرع يتحمل نفس المبلغ" },
  { value: "one", title: "على فرع واحد", effect: "الفرق كله على الفرع الذي تختاره" },
  { value: "parts", title: "أجزاء أكتبها", effect: "تكتب نصيب كل فرع، ومجموعها يساوي الفرق" },
  { value: "own", title: "كل فرع فرقه", effect: "كل فرع يتحمل جزءه في المحفظة، والباقي على فرع العدّ" },
];

/**
 * Who bears the difference of a shared wallet. `share` has the difference's sign (− = shortage). `move` = what the
 * counting branch gives that branch in the same moment (− = the branch gives it): its part leaves it, its share is paid by it.
 * The server (`_shared_count_prepare`) computes the same; the counting branch takes the rounding.
 */
export function splitShares(a: { diff: number; home: string; branches: { id: string; name: string }[]; mode: SplitMode;
  one?: string | null; typed?: Record<string, string>; moves: SharedMove[] }) {
  const others = a.branches.filter((b) => b.id !== a.home);
  const partOf = (id: string) => a.moves.find((m) => m.branch_id === id)?.part ?? 0;
  const n = a.branches.length || 1;
  let problem: string | null = null;
  const shareOf = (id: string): number => {
    if (a.mode === "equal") return r2(a.diff / n);
    if (a.mode === "one") return id === a.one ? a.diff : 0;
    if (a.mode === "own") return r2(-partOf(id));
    const t = parseTarget(a.typed?.[id] ?? "");
    return t === null || !Number.isFinite(t) ? 0 : r2(Math.sign(a.diff) * Math.abs(t));
  };
  const rest = others.map((b) => ({ branch_id: b.id, branch: b.name, part: partOf(b.id), share: shareOf(b.id) }));
  let homeShare: number;
  if (a.mode === "parts") {
    homeShare = shareOf(a.home);
    const sum = r2(homeShare + rest.reduce((s, x) => s + x.share, 0));
    if (Math.abs(sum - a.diff) >= 0.01) {
      const left = r2(Math.abs(a.diff) - Math.abs(sum));
      problem = `مجموع الأجزاء ${money(Math.abs(sum))} — يجب أن يساوي الفرق ${money(Math.abs(a.diff))} (${left >= 0 ? "يتبقى" : "زيادة"} ${money(Math.abs(left))})`;
    }
  } else {
    if (a.mode === "one" && !a.branches.some((b) => b.id === a.one)) problem = "اختر الفرع الذي يتحمل الفرق";
    homeShare = r2(a.diff - rest.reduce((s, x) => s + x.share, 0));
  }
  const home = a.branches.find((b) => b.id === a.home);
  const rows = [
    { branch_id: a.home, branch: home?.name ?? "", part: 0, share: homeShare, move: 0, home: true },
    ...rest.map((x) => ({ ...x, move: r2(-x.part - x.share), home: false })),
  ];
  return { rows, problem };
}

/** «أجزاء أكتبها» as the server takes them: every branch with its signed amount */
export const splitPartsToSend = (rows: { branch_id: string; share: number }[]) => rows.map((r) => ({ branch_id: r.branch_id, amount: r.share }));
