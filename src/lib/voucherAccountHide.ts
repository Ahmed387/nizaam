import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { saveCompanySetting } from "@/lib/companySettings";
import { fetchVoucherCategories } from "@/lib/vouchers";

/**
 * «تصنيفات لا يظهر فيها اسم الحساب» (owner 2026-12-03, settings ← تصنيفات السندات): vouchers of these categories show «—»
 * in the «اسم الحساب» column of the till / vouchers tables, their Excel and the bulk print. The voucher itself keeps the
 * name (seen when it is opened). Stored as one company setting: the category ids.
 */
export const HIDE_ACCOUNT_KEY = "voucher_hide_account_categories";
export type HiddenCats = { ids: Set<string>; names: Set<string> };
export const NO_HIDDEN: HiddenCats = { ids: new Set(), names: new Set() };

/** till rows carry the category's NAME, vouchers its id — both are matched */
export function hiddenFrom(ids: string[], cats: { id: string; name: string }[]): HiddenCats {
  const set = new Set(ids);
  return { ids: set, names: new Set(cats.filter((c) => set.has(c.id)).map((c) => c.name)) };
}
export const accountShown = (name: string | null | undefined, hidden: HiddenCats, catId?: string | null, catName?: string | null) =>
  (catId && hidden.ids.has(catId)) || (catName && hidden.names.has(catName)) ? null : name ?? null;

export async function readHiddenIds(): Promise<string[]> {
  const { data } = await (supabase.from("settings") as any).select("value").eq("key", HIDE_ACCOUNT_KEY).maybeSingle();
  const v = (data as any)?.value;
  return Array.isArray(v) ? v.map(String) : [];
}

let cache: Promise<HiddenCats> | null = null;
export function loadHiddenAccountCategories(force = false): Promise<HiddenCats> {
  if (!cache || force) {
    cache = Promise.all([readHiddenIds(), fetchVoucherCategories().catch(() => [] as any[])])
      .then(([ids, cats]) => (ids.length ? hiddenFrom(ids, cats as any) : NO_HIDDEN))
      .catch(() => NO_HIDDEN);
  }
  return cache;
}
export async function saveHiddenAccountCategories(ids: string[], userId?: string | null) {
  await saveCompanySetting(HIDE_ACCOUNT_KEY, ids, userId);
  cache = null;
}

export function useHiddenAccountCategories(): HiddenCats {
  const [h, setH] = useState<HiddenCats>(NO_HIDDEN);
  useEffect(() => { let live = true; loadHiddenAccountCategories().then((x) => live && setH(x)); return () => { live = false; }; }, []);
  return h;
}
