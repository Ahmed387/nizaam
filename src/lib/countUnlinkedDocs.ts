/**
 * 0404 «مستندات بعد بداية الجرد مش مربوطة» (owner «نفذ» 2026-12-17, specs/stocktake-review-spec.md 3.3): a document made
 * after the count started, on an item whose difference it would close, neither linked to the count line nor marked
 * «حركة عادية». Linked = it was the fix of the difference (the line's system quantity moves, 0353); normal = a real sale /
 * purchase after the count. «إرسال للاعتماد» and the approval refuse while any is left.
 */
import { supabase } from "@/integrations/supabase/client";
import { DOC_KIND_LABEL, type DocKind } from "@/lib/countDocLink";

export interface UnlinkedDoc {
  item_id: string; code: string | null; name: string; difference: number;
  kind: DocKind; doc_id: string; number: string | null; at: string | null; effect: number;
}

export async function fetchUnlinkedDocs(sessionId: string): Promise<UnlinkedDoc[]> {
  const { data, error } = await (supabase.rpc as any)("count_unlinked_docs", { p_session: sessionId });
  if (error) throw error;
  return ((data ?? []) as any[]).map((r) => ({ ...r, difference: Number(r.difference), effect: Number(r.effect) }));
}

export async function markDocNormal(d: Pick<UnlinkedDoc, "item_id" | "kind" | "doc_id">, undo = false) {
  const { error } = await (supabase.rpc as any)("count_mark_doc_normal", { p_item: d.item_id, p_kind: d.kind, p_doc: d.doc_id, p_undo: undo });
  if (error) throw error;
}

/** «PO25287» / «نقل بضاعة لفرع 14/12» — a transfer has no number */
export function unlinkedDocLabel(d: Pick<UnlinkedDoc, "kind" | "number" | "at">): string {
  if (d.number) return d.number;
  const day = d.at ? `${d.at.slice(8, 10)}/${d.at.slice(5, 7)}` : "";
  return `${DOC_KIND_LABEL[d.kind] ?? d.kind}${day ? ` ${day}` : ""}`;
}

/** «−3 قطعة» / «+2 قطعة»: what the document did to the item's stock */
export const effectText = (e: number) => `${e > 0 ? "+" : "−"}${Math.abs(e)} قطعة`;
