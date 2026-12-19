// «اختار الوعاء والرقم» (migration 0418, owner 2026-12-19): a vessel that has numbers holds no money outside them. When some
// money is on the vessel with no number, the owner sees every movement that made it (where from, who, when, how) and puts it on
// one number (`assign_unassigned_to_number` = one «توزيع», no till row / voucher / entry). Pure helpers here, tested.
import { supabase } from "@/integrations/supabase/client";

export type UnassignedRow = {
  kind: "till" | "alloc";
  id: string;
  at: string;
  day: string | null;
  type: "income" | "expense";
  /** + = it put money on «بدون رقم», − = it took money from it */
  effect: number;
  amount: number;
  category: string | null;
  description: string | null;
  reference: string | null;
  from_account?: string | null;
  to_account?: string | null;
  is_fee?: boolean;
  voucher?: string | null;
  voucher_id?: string | null;
  party?: string | null;
  number_holder?: string | null;
  number?: string | null;
  by: string | null;
  entered_at: string;
};
export type UnassignedDetail = { amount: number; since: string | null; rows: UnassignedRow[] };
export type PickNumber = { id: string; holder: string; number: string | null; balance: number };

const rpc = (fn: string, args: Record<string, unknown>) => (supabase.rpc as any)(fn, args);

export async function fetchUnassigned(branchId: string, method: string): Promise<UnassignedDetail> {
  const { data, error } = await rpc("vessel_unassigned_detail", { p_branch: branchId, p_method: method });
  if (error) throw error;
  const d = (data ?? {}) as Partial<UnassignedDetail>;
  return { amount: Number(d.amount ?? 0), since: d.since ?? null, rows: (d.rows ?? []).map((r) => ({ ...r, effect: Number(r.effect), amount: Number(r.amount) })) };
}

export async function assignUnassigned(a: { branchId: string; method: string; accountId: string; reason: string }) {
  const { data, error } = await rpc("assign_unassigned_to_number", {
    p_branch: a.branchId, p_method: a.method, p_account: a.accountId, p_reason: a.reason.trim(),
  });
  if (error) throw error;
  return data as { id: string; number: string; amount: number; before: number; after: number };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** what is missing before the owner can save (null = ready) */
export function pickProblem(amount: number, accountId: string | null | undefined, reason: string): string | null {
  if (Math.abs(amount) < 0.01) return "لا يوجد مبلغ بدون رقم";
  if (!accountId) return "اختر الرقم";
  if (!reason.trim()) return "اكتب السبب";
  return null;
}

/** the chosen number before → after (the whole amount moves onto it) */
export function pickEffect(amount: number, n: PickNumber | null | undefined): { before: number; after: number } | null {
  if (!n) return null;
  return { before: round2(n.balance), after: round2(n.balance + amount) };
}

/** «دخل 2» / «خرج 3,950» — the word, never a minus sign */
export function inOutWord(n: number): "دخل" | "خرج" {
  return n >= 0 ? "دخل" : "خرج";
}

/** what the row is, in one short phrase («سند قبض RV-12 — مبيعات», «توزيع VA00052», «عمولة») */
export function rowWhat(r: UnassignedRow): string {
  if (r.kind === "alloc") return `توزيع ${r.reference ?? ""}`.trim() + (r.number_holder ? ` — ${r.number_holder}` : "");
  const doc = r.voucher ? `${r.voucher.startsWith("RV") ? "سند قبض" : r.voucher.startsWith("PV") ? "سند صرف" : "سند"} ${r.voucher}` : r.reference ?? "";
  const kind = r.is_fee ? "عمولة" : r.category ?? "";
  return [doc, kind].filter(Boolean).join(" — ") || "حركة خزينة";
}

/** «من … إلى …» of a transfer row, or the number of an allocation */
export function rowAccounts(r: UnassignedRow): string {
  if (r.kind === "alloc") return r.number ?? "";
  const parts = [r.from_account ? `من ${r.from_account}` : "", r.to_account ? `إلى ${r.to_account}` : ""].filter(Boolean);
  return parts.join(" ");
}

/** the rows add up to the amount shown (a check for the screen and the tests) */
export function rowsTotal(rows: UnassignedRow[]): number {
  return round2(rows.reduce((s, r) => s + (Number(r.effect) || 0), 0));
}

/** open the window by itself once per vessel / amount in this browser tab (owner: «يطلعلى شاشة») */
export function shouldAutoOpen(seen: Set<string>, branchId: string, method: string, amount: number): boolean {
  if (Math.abs(amount) < 0.01) return false;
  const k = `${branchId}:${method}:${round2(amount)}`;
  if (seen.has(k)) return false;
  seen.add(k);
  return true;
}
