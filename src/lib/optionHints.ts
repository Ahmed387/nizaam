/**
 * «شرح الاختيارات (علامة i)» (owner 2026-12-08 «نفذ»): ONE switch for the whole company, only the owner turns it on / off
 * (settings → «بيانات الشركة»). On = a small (i) next to a choice explains what it does, with an example. Display only.
 * Stored in `settings` (per company, 0094) under `option_hints`; no row = on.
 */
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export const OPTION_HINTS_KEY = "option_hints";

export function parseOptionHints(v: unknown): boolean {
  if (v === false || v === "false" || v === "off") return false;
  if (v && typeof v === "object" && "enabled" in (v as any)) return (v as any).enabled !== false;
  return true;
}

let cache: boolean | null = null;
let loading: Promise<boolean> | null = null;
const subs = new Set<(v: boolean) => void>();

export async function fetchOptionHints(tenantId?: string | null): Promise<boolean> {
  // a missing / unreadable setting never hides the hints and never breaks the screen they sit on
  try {
    let q = supabase.from("settings").select("value").eq("key", OPTION_HINTS_KEY);
    if (tenantId) q = q.eq("tenant_id", tenantId);
    const { data, error } = await q.limit(1).maybeSingle();
    if (error) return true;
    return parseOptionHints((data as any)?.value);
  } catch { return true; }
}

/** after the owner flips the switch: every (i) on the page follows at once */
export function setOptionHintsLocal(v: boolean) {
  cache = v;
  subs.forEach((f) => f(v));
}

/** is the (i) shown? (read once per page load, shared by every hint) */
export function useOptionHints(tenantId?: string | null): boolean {
  const [on, setOn] = useState<boolean>(cache ?? true);
  useEffect(() => {
    subs.add(setOn);
    if (cache == null) {
      loading ??= fetchOptionHints(tenantId).then((v) => { cache = v; subs.forEach((f) => f(v)); return v; }).finally(() => { loading = null; });
    } else setOn(cache);
    return () => { subs.delete(setOn); };
  }, [tenantId]);
  return on;
}

/** tests only */
export function __resetOptionHints() { cache = null; loading = null; subs.clear(); }
