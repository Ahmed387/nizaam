/**
 * «المتاح للإرسال» on the vessel numbers — ONE company setting (owner 2026-12-03: «عاوز احددها انا من الاعدادات»،
 * «واحد لكل الشركة», start on «الليمت بس»):
 *   limit   — the limit only: what is left of the daily / monthly limit; the number's balance is not looked at
 *   company — the lower of the limit and what the number holds in every branch (one wallet)
 *   branch  — the lower of the limit and THIS branch's share of the number
 * Display only: the limit itself is enforced by the server on every send (trg_treasury_account_limit) whatever is chosen.
 */
import { supabase } from "@/integrations/supabase/client";
import type { AccountUsage } from "@/lib/vesselAccounts";

export type AvailableBasis = "limit" | "company" | "branch";
export const AVAILABLE_BASIS_KEY = "vessel_available_basis";
export const DEFAULT_BASIS: AvailableBasis = "limit";

export const BASIS_OPTIONS: { value: AvailableBasis; title: string; hint: string; example: string }[] = [
  { value: "limit", title: "الحد فقط", hint: "المتاح = الباقي من الحد اليومي والشهري، دون النظر إلى رصيد الرقم",
    example: "الحد اليومي 60,000 وتم إرسال 20,000 اليوم → المتاح 40,000 حتى لو كان في الرقم 5,000 فقط." },
  { value: "company", title: "رصيد الرقم كله (كل الفروع)", hint: "الأقل بين الحد ورصيد الرقم في كل الفروع",
    example: "الباقي من الحد 40,000 ورصيد الرقم في كل الفروع 18,000 → المتاح 18,000." },
  { value: "branch", title: "نصيب الفرع من الرقم", hint: "الأقل بين الحد ونصيب هذا الفرع من الرقم — بعد توزيع الأرصدة على الأرقام",
    example: "الباقي من الحد 40,000 ونصيب شلبى من الرقم 7,000 → المتاح في شلبى 7,000. (الرقم المشترك يُحسب دائمًا على رصيده كله.)" },
];

export function parseBasis(v: unknown): AvailableBasis {
  const s = typeof v === "string" ? v : (v && typeof v === "object" && "basis" in (v as any) ? String((v as any).basis) : "");
  return s === "company" || s === "branch" || s === "limit" ? s : DEFAULT_BASIS;
}

/**
 * The usage the limit math reads: `balance` = what caps «المتاح» for the chosen basis
 * (NULL = no cap by balance, so only the limit counts).
 */
export function usageFor(u: AccountUsage | undefined, basis: AvailableBasis, branchBalance: number): AccountUsage | undefined {
  if (!u) return undefined;
  if (basis === "limit") return { ...u, balance: null };
  if (basis === "branch") return { ...u, balance: branchBalance, balance_scope: "branch" };
  return { ...u, balance_scope: "company" }; // the whole wallet, as vessel_account_usage returns it
}

/** the company's own row (a super admin can read every company's settings, so filter by the company) */
export async function fetchBasis(tenantId?: string | null): Promise<AvailableBasis> {
  let q = supabase.from("settings").select("value").eq("key", AVAILABLE_BASIS_KEY);
  if (tenantId) q = q.eq("tenant_id", tenantId);
  const { data } = await q.limit(1).maybeSingle();
  return parseBasis((data as any)?.value);
}
