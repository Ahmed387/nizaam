import { supabase } from "@/integrations/supabase/client";

/**
 * «حسابات الأوعية» (migration 0244): every vessel (محفظة / انستاباي / بنك …) has company-wide accounts the money lands on
 * — an employee's number or an outside one — added by the company owner from الإعدادات ← طرق الدفع.
 * A screen sends the chosen account's number in the company-side field (in → transfer_to_account, out →
 * transfer_from_account); the server matches it (`vessel_account_key`) and keeps a balance per account.
 */
export interface VesselAccount {
  id: string;
  payment_method: string;
  employee_id: string | null;
  holder_name: string;
  account_number: string;
  is_active: boolean;
  notes?: string | null;
  sort_order?: number;
  /** 0246: sending limits (null = no limit) */
  daily_limit?: number | null;
  monthly_limit?: number | null;
  /** 0339: NULL = shared by every branch (one wallet), a branch id = dedicated to that branch only */
  branch_id?: string | null;
}

/** 0246: one account's limits, what it sent today / this calendar month, and its balance. */
export interface AccountUsage {
  id: string; payment_method: string; holder_name: string; account_number: string; is_active: boolean;
  daily_limit: number | null; monthly_limit: number | null; sent_today: number; sent_month: number;
  /** what caps «المتاح» (setting «المتاح للإرسال», src/lib/vesselAvailable.ts); null = the limit only */
  balance: number | null;
  /** whose balance `balance` is — for the wording of the notes */
  balance_scope?: "branch" | "company";
  /** 0310 — undefined until the migration is on the server */
  sent_count_today?: number | null; last_sent_at?: string | null;
  /** 0329: receiving limits and what was received today / this month; what each side used before the system this
   *  month (counted inside sent_month / received_month) and the owner's reset of this month («تصفير») */
  daily_receive_limit?: number | null; monthly_receive_limit?: number | null;
  received_today?: number | null; received_month?: number | null;
  sent_before?: number | null; received_before?: number | null;
  send_reset_at?: string | null; receive_reset_at?: string | null;
}

/** 0329: what can still be received now (min of the two receiving limits); null = no limit. */
export function receiveAllowedNow(u: Pick<AccountUsage, "daily_receive_limit" | "monthly_receive_limit" | "received_today" | "received_month">): number | null {
  return allowedNow({ daily_limit: u.daily_receive_limit ?? null, monthly_limit: u.monthly_receive_limit ?? null,
    sent_today: Number(u.received_today ?? 0), sent_month: Number(u.received_month ?? 0) });
}

/** 0329: the editable fields of one number on «حدود أرقام الأوعية» (text as typed; empty = no limit / 0) */
export const LIMIT_FIELDS = ["daily_limit", "monthly_limit", "sent_before", "daily_receive_limit", "monthly_receive_limit", "received_before"] as const;
export type LimitField = (typeof LIMIT_FIELDS)[number];
export type LimitDraft = Partial<Record<LimitField, string>>;

const isLimit = (f: LimitField) => !f.endsWith("_before");
/** typed text → the value sent: a limit left empty = null (no limit); «used before» left empty = 0 */
export function limitValue(f: LimitField, text: string | undefined): number | null | "bad" {
  const t = (text ?? "").trim().replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/,/g, "");
  if (t === "") return isLimit(f) ? null : 0;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return "bad";
  return Math.round(n * 100) / 100;
}

/** the rows to save: only numbers whose typed values differ from what the server has; problems listed in Arabic */
export function limitRowsToSave(usage: AccountUsage[], drafts: Record<string, LimitDraft>):
  { rows: Record<string, unknown>[]; problems: string[] } {
  const rows: Record<string, unknown>[] = []; const problems: string[] = [];
  for (const u of usage) {
    const d = drafts[u.id]; if (!d) continue;
    const row: Record<string, unknown> = { id: u.id }; let changed = false;
    for (const f of LIMIT_FIELDS) {
      if (d[f] === undefined) continue;
      const v = limitValue(f, d[f]);
      if (v === "bad") { problems.push(`${u.holder_name} (${u.account_number}): قيمة غير صحيحة`); continue; }
      const cur = (u as any)[f]; const now = cur == null ? (isLimit(f) ? null : 0) : Number(cur);
      if (v !== now) { row[f] = v; changed = true; }
    }
    const dl = (row.daily_limit ?? u.daily_limit) as number | null, ml = (row.monthly_limit ?? u.monthly_limit) as number | null;
    if (dl != null && ml != null && dl > ml) problems.push(`${u.holder_name} (${u.account_number}): حد الإرسال اليومي أكبر من الشهري`);
    const rdl = (row.daily_receive_limit ?? u.daily_receive_limit ?? null) as number | null, rml = (row.monthly_receive_limit ?? u.monthly_receive_limit ?? null) as number | null;
    if (rdl != null && rml != null && rdl > rml) problems.push(`${u.holder_name} (${u.account_number}): حد الاستلام اليومي أكبر من الشهري`);
    if (changed) rows.push(row);
  }
  return { rows, problems };
}

/** What can still be sent now (min of the two limits); null = no limit. */
export function allowedNow(u: Pick<AccountUsage, "daily_limit" | "monthly_limit" | "sent_today" | "sent_month">): number | null {
  const d = u.daily_limit != null ? Number(u.daily_limit) - Number(u.sent_today) : null;
  const m = u.monthly_limit != null ? Number(u.monthly_limit) - Number(u.sent_month) : null;
  if (d == null && m == null) return null;
  return Math.max(0, Math.round(Math.min(d ?? Infinity, m ?? Infinity) * 100) / 100);
}

/** Percent of a limit used (0–100, capped); null = no limit. */
export function usedPct(sent: number, limit: number | null | undefined): number | null {
  if (limit == null || !(Number(limit) > 0)) return null;
  return Math.min(100, Math.round((Number(sent) / Number(limit)) * 1000) / 10);
}

export async function loadAccountUsage(ids?: string[]): Promise<AccountUsage[]> {
  const { data, error } = await (supabase.rpc as any)("vessel_account_usage", { p_ids: ids?.length ? ids : null });
  if (error) return [];
  return (data ?? []) as AccountUsage[];
}

/** Same rule as SQL `vessel_account_key`: Arabic/Persian digits → Latin, lower case, letters and digits only. */
export function accountKey(s: string | null | undefined): string {
  const map: Record<string, string> = {};
  "٠١٢٣٤٥٦٧٨٩".split("").forEach((d, i) => (map[d] = String(i)));
  "۰۱۲۳۴۵۶۷۸۹".split("").forEach((d, i) => (map[d] = String(i)));
  return (s ?? "").replace(/[٠-٩۰-۹]/g, (d) => map[d]).toLowerCase().replace(/[^a-z0-9]/g, "");
}

export const accountText = (a: Pick<VesselAccount, "holder_name" | "account_number">) => `${a.holder_name} — ${a.account_number}`;

let _cache: VesselAccount[] | null = null;
let _at = 0;
export const vesselAccountsCache = () => _cache;

export async function loadVesselAccounts(force = false): Promise<VesselAccount[]> {
  if (!force && _cache && Date.now() - _at < 60_000) return _cache;
  const cols = "id,payment_method,employee_id,holder_name,account_number,is_active,notes,sort_order,daily_limit,monthly_limit";
  const read = (c: string) => (supabase.from as any)("vessel_accounts").select(c).order("sort_order").order("holder_name");
  // 0339 adds branch_id; a database without it still answers (every number then counts as shared)
  let { data, error } = await read(`${cols},branch_id`);
  if (error) ({ data, error } = await read(cols));
  if (error) return _cache ?? [];
  _cache = (data ?? []) as VesselAccount[];
  _at = Date.now();
  return _cache;
}

/** the vessel's active numbers; with a branch, a number dedicated to ANOTHER branch is left out (0339) */
export function activeAccountsOf(method: string, list: VesselAccount[] | null = _cache, branchId?: string | null): VesselAccount[] {
  return (list ?? []).filter((a) => a.payment_method === method && a.is_active && (!branchId || !a.branch_id || a.branch_id === branchId));
}

/** The account a number belongs to (any of the vessel's accounts, active or not). */
export function accountOfNumber(method: string, number: string | null | undefined, list: VesselAccount[] | null = _cache) {
  const k = accountKey(number);
  if (!k) return undefined;
  return (list ?? []).find((a) => a.payment_method === method && accountKey(a.account_number) === k);
}

/**
 * Required when the vessel has active accounts: one of the two numbers must be one of them (same check as the server's
 * `assert_vessel_account`). Returns an Arabic error or null.
 */
export function vesselAccountError(
  pm: { method: string; transfer_from_account?: string | null; transfer_to_account?: string | null },
  list: VesselAccount[] | null = _cache,
): string | null {
  const acc = activeAccountsOf(pm.method, list);
  if (!acc.length) return null;
  const keys = new Set(acc.map((a) => accountKey(a.account_number)));
  if (keys.has(accountKey(pm.transfer_to_account)) || keys.has(accountKey(pm.transfer_from_account))) return null;
  return "اختر الحساب الذي الأموال تم تحويلها عليه / منه";
}
