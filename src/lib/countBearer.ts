/**
 * «الفرق على مين؟» (migration 0379, owner «نفذ» 2026-12-12): who bears a count difference — this year's profit, prior
 * years' profit, or an employee (shortage only) as an advance with monthly instalments or a one-time penalty.
 * 0407 (phase 4, answer س5): a PARTNER may bear a shortage like an employee — «سلفة تُخصم من أرباحه» (a partner advance the next
 * profit distribution pays back) or «خصم مرة واحدة من أرباحه» (taken from his profit now).
 * 0415 (owner 2026-12-19 س3): a SURPLUS follows the same choice — on an employee it is «مكافأة» paid with his salary, on a
 * partner it is added to his profit. The shortage keeps its advance / penalty.
 * Per branch in the bulk settlement, per item when an item is settled alone. Applied on the server when the count is
 * approved; this file only shapes the choice and its words.
 */
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { rpcErrorText } from "@/lib/rpcError";

export type Bearer = "year" | "prior" | "employee" | "partner";
export type BearerMode = "advance" | "penalty";
export type BearerChoice = {
  bearer: Bearer; employeeId?: string; employeeName?: string; partnerId?: string; partnerName?: string; mode?: BearerMode; monthly?: number;
};
export const DEFAULT_BEARER: BearerChoice = { bearer: "year" };

export const BEARER_LABEL: Record<Bearer, string> = {
  year: "أرباح وخسائر السنة", prior: "أرباح السنوات السابقة", employee: "يتحمله موظف", partner: "يتحمله شريك",
};
export const BEARER_HINT: Record<Bearer, string> = {
  year: "العجز يقلل ربح السنة والزيادة تزوده",
  prior: "فرق قديم من قبل النظام — لا يلمس ربح السنة",
  employee: "العجز يُخصم من مرتبه، والزيادة مكافأة تُصرف مع مرتبه",
  partner: "العجز يُخصم من أرباحه، والزيادة تُضاف إلى أرباحه",
};

/** what is still missing in the choice, in words — or null */
export function bearerProblem(c: BearerChoice): string | null {
  if (c.bearer === "partner") {
    if (!c.partnerId) return "اختر الشريك الذي يتحمل العجز";
    if (!c.mode) return "اختر: سلفة تُخصم من أرباحه أو خصم مرة واحدة";
    return null;
  }
  if (c.bearer !== "employee") return null;
  if (!c.employeeId) return "اختر الموظف الذي يتحمل العجز";
  if (!c.mode) return "اختر: سلفة بأقساط أو جزاء مرة واحدة";
  if (c.mode === "advance" && !(Number(c.monthly) > 0)) return "اكتب القسط الشهري";
  return null;
}

/** what happens to the shortage, in words */
function shortageText(c: BearerChoice, shortage: number): string {
  if (c.bearer === "partner") {
    const who = c.partnerName || "الشريك";
    return c.mode === "penalty" ? `${who} — خصم مرة واحدة من أرباحه` : `${who} — سلفة تُخصم من أرباحه في التوزيع القادم`;
  }
  const who = c.employeeName || "الموظف";
  if (c.mode === "penalty") return `${who} — جزاء مرة واحدة من مرتب الشهر`;
  const monthly = Number(c.monthly) || 0;
  const months = monthly > 0 && shortage > 0 ? Math.ceil(shortage / monthly) : 0;
  return `${who} — سلفة بقسط ${monthly.toLocaleString("en-US")} شهريًا${months ? ` (${months} ${months === 1 ? "شهر" : months === 2 ? "شهرين" : "أشهر"})` : ""}`;
}

/** what happens to the surplus, in words (0415) */
export function surplusText(c: BearerChoice): string {
  if (c.bearer === "partner") return `${c.partnerName || "الشريك"} — الزيادة تُضاف إلى أرباحه`;
  if (c.bearer === "employee") return `${c.employeeName || "الموظف"} — الزيادة مكافأة تُصرف مع مرتب الشهر`;
  return BEARER_LABEL[c.bearer];
}

/** one line for the review page / the effect box; `surplus` > 0 adds what happens to the surplus */
export function bearerText(c: BearerChoice, shortage = 0, surplus = 0): string {
  if (c.bearer !== "employee" && c.bearer !== "partner") return BEARER_LABEL[c.bearer];
  if (shortage <= 0 && surplus > 0) return surplusText(c);
  const s = shortageText(c, shortage);
  return surplus > 0 ? `${s}، والزيادة ${c.bearer === "partner" ? "تُضاف إلى أرباحه" : "مكافأة مع مرتبه"}` : s;
}

/** every choice for a shortage AND a surplus (0415: the surplus may go to an employee / a partner too) */
export const bearersFor = (_hasShortage?: boolean): Bearer[] => ["year", "prior", "employee", "partner"];

export async function saveBearer(session: string, code: string | null, c: BearerChoice): Promise<void> {
  const { error } = await (supabase.rpc as any)("count_set_bearer", {
    p_session: session, p_code: code, p_bearer: c.bearer, p_employee: c.bearer === "employee" ? c.employeeId ?? null : null,
    p_mode: c.bearer === "employee" || c.bearer === "partner" ? c.mode ?? null : null,
    p_monthly: c.bearer === "employee" && c.mode === "advance" ? Number(c.monthly) || null : null,
    ...(c.bearer === "partner" ? { p_partner: c.partnerId ?? null } : {}),   // only then: the call still fits a server before 0407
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
