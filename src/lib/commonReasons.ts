import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { CANCEL_REASONS, REJECT_REASONS } from "@/lib/cancelReasons";

/**
 * «الأسباب الشائعة» (migration 0346, owner 2026-12-09): three lists per company — edit, cancel, reject — shown as one-click
 * chips under every reason box. The owner edits them in settings; with no saved list the built-in one is used.
 */
export type ReasonKind = "edit" | "cancel" | "reject";

export const DEFAULT_REASONS: Record<ReasonKind, readonly string[]> = {
  edit: ["خطأ في المبلغ", "خطأ في اسم الحساب", "خطأ في طريقة الدفع أو الوعاء", "خطأ في التاريخ", "خطأ في الصنف أو الكمية",
    "بناءً على طلب العميل أو المورد", "تصحيح بقرار المالك"],
  cancel: CANCEL_REASONS,
  reject: REJECT_REASONS,
};
export const REASON_KIND_LABEL: Record<ReasonKind, string> = { edit: "أسباب التعديل", cancel: "أسباب الإلغاء", reject: "أسباب الرفض" };

/** the list a screen shows: the company's saved list, else the built-in one */
export function reasonsFor(kind: ReasonKind, saved: Partial<Record<ReasonKind, string[]>> | null | undefined): readonly string[] {
  const s = saved?.[kind];
  return s && s.length ? s : DEFAULT_REASONS[kind];
}

/** tidy a list before saving: trimmed, no blanks, no duplicates, order kept */
export function cleanReasons(list: string[]): string[] {
  const out: string[] = [];
  for (const r of list.map((x) => x.trim()).filter(Boolean)) if (!out.includes(r)) out.push(r);
  return out;
}
export function reasonsProblem(list: string[]): string | null {
  const c = cleanReasons(list);
  if (c.length > 20) return "أقصى عدد 20 سبباً في القائمة";
  if (c.some((r) => r.length > 60)) return "السبب لا يزيد عن 60 حرفاً";
  return null;
}

// one read per page load, shared by every chip row
let cache: Partial<Record<ReasonKind, string[]>> | null = null;
let loading: Promise<Partial<Record<ReasonKind, string[]>>> | null = null;
const listeners = new Set<() => void>();
async function load() {
  if (cache) return cache;
  if (!loading) {
    loading = (async () => {
      const { data } = await (supabase.from("common_reasons" as any) as any).select("kind, reasons");
      const m: Partial<Record<ReasonKind, string[]>> = {};
      for (const r of (data ?? []) as any[]) m[r.kind as ReasonKind] = (r.reasons ?? []) as string[];
      cache = m;
      return m;
    })().catch(() => { cache = {}; return {}; });
  }
  return loading;
}
export function useCommonReasons(kind: ReasonKind): readonly string[] {
  const [saved, setSaved] = useState(cache);
  useEffect(() => {
    let live = true;
    const on = () => live && setSaved({ ...(cache ?? {}) });
    listeners.add(on);
    load().then(() => on());
    return () => { live = false; listeners.delete(on); };
  }, []);
  return reasonsFor(kind, saved);
}
export async function fetchAllCommonReasons(): Promise<Record<ReasonKind, string[]>> {
  cache = null; loading = null;
  const m = await load();
  return { edit: [...reasonsFor("edit", m)], cancel: [...reasonsFor("cancel", m)], reject: [...reasonsFor("reject", m)] };
}
export async function saveCommonReasons(kind: ReasonKind, list: string[]): Promise<string[]> {
  const { data, error } = await (supabase.rpc as any)("set_common_reasons", { p_kind: kind, p_reasons: cleanReasons(list) });
  if (error) throw error;
  cache = { ...(cache ?? {}), [kind]: (data ?? []) as string[] };
  listeners.forEach((f) => f());
  return (data ?? []) as string[];
}
