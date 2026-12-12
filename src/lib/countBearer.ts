/**
 * «الفرق على مين؟» (migration 0379, owner «نفذ» 2026-12-12): who bears a count difference — this year's profit, prior
 * years' profit, or an employee (shortage only) as an advance with monthly instalments or a one-time penalty.
 * Per branch in the bulk settlement, per item when an item is settled alone. Applied on the server when the count is
 * approved; this file only shapes the choice and its words.
 */
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { rpcErrorText } from "@/lib/rpcError";

export type Bearer = "year" | "prior" | "employee";
export type BearerMode = "advance" | "penalty";
export type BearerChoice = { bearer: Bearer; employeeId?: string; employeeName?: string; mode?: BearerMode; monthly?: number };
export const DEFAULT_BEARER: BearerChoice = { bearer: "year" };

export const BEARER_LABEL: Record<Bearer, string> = { year: "أرباح وخسائر السنة", prior: "أرباح السنوات السابقة", employee: "يتحمله موظف" };
export const BEARER_HINT: Record<Bearer, string> = {
  year: "العجز يقلل ربح السنة والزيادة تزوده",
  prior: "فرق قديم من قبل النظام — لا يلمس ربح السنة",
  employee: "العجز على موظف يتخصم من مرتبه — الزيادة تبقى في ربح السنة",
};

/** what is still missing in the choice, in words — or null */
export function bearerProblem(c: BearerChoice): string | null {
  if (c.bearer !== "employee") return null;
  if (!c.employeeId) return "اختر الموظف الذي يتحمل العجز";
  if (!c.mode) return "اختر: سلفة بأقساط أو جزاء مرة واحدة";
  if (c.mode === "advance" && !(Number(c.monthly) > 0)) return "اكتب القسط الشهري";
  return null;
}

/** one line for the review page / the effect box */
export function bearerText(c: BearerChoice, shortage = 0): string {
  if (c.bearer !== "employee") return BEARER_LABEL[c.bearer];
  const who = c.employeeName || "الموظف";
  if (c.mode === "penalty") return `${who} — جزاء مرة واحدة من مرتب الشهر`;
  const monthly = Number(c.monthly) || 0;
  const months = monthly > 0 && shortage > 0 ? Math.ceil(shortage / monthly) : 0;
  return `${who} — سلفة بقسط ${monthly.toLocaleString("en-US")} شهريًا${months ? ` (${months} ${months === 1 ? "شهر" : months === 2 ? "شهرين" : "أشهر"})` : ""}`;
}

/** a surplus is never an employee's: an item / branch with no shortage keeps only the year / prior choices */
export const bearersFor = (hasShortage: boolean): Bearer[] => (hasShortage ? ["year", "prior", "employee"] : ["year", "prior"]);

export async function saveBearer(session: string, code: string | null, c: BearerChoice): Promise<void> {
  const { error } = await (supabase.rpc as any)("count_set_bearer", {
    p_session: session, p_code: code, p_bearer: c.bearer, p_employee: c.bearer === "employee" ? c.employeeId ?? null : null,
    p_mode: c.bearer === "employee" ? c.mode ?? null : null, p_monthly: c.bearer === "employee" && c.mode === "advance" ? Number(c.monthly) || null : null,
  });
  if (error) throw new Error(rpcErrorText(error));
}

let availableP: Promise<boolean> | null = null;
/** the server side is there (0379 applied)? the choice shows only then */
export function useBearerAvailable(enabled = true): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    let on = true;
    if (!enabled) return;
    availableP ??= Promise.resolve((supabase.rpc as any)("count_bearers_of", { p_session: "00000000-0000-0000-0000-000000000000" }))
      .then((r: any) => !r.error, () => false).then((v) => { if (!v) availableP = null; return v; });
    availableP.then((v) => { if (on) setOk(v); });
    return () => { on = false; };
  }, [enabled]);
  return enabled && ok;
}
