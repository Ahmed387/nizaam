/**
 * «⋮ إجراءات» on «مراجعة الفروقات» (migration 0353, owner «طبق» 2026-12-09). A surplus (counted > system) is fixed by a
 * document that ADDS stock — purchase, sale return, goods received from a branch; a shortage by one that TAKES stock —
 * sale, goods sent to a branch, purchase return; or left as «تسوية». The document screen opens in a new tab with the item and
 * the quantity (`count_item`, `count_product`, `count_qty`); after the save it is linked to the count line
 * (`inventory_item_link_doc`), which moves the line's system quantity so the approval does not count it twice.
 * Since 0410 the screen «arms» the link before saving (`count_link_arm`) and the server links inside the save itself — a
 * document is never saved while its link fails; the call after the save is the fallback (offline sale, older database).
 */
import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

export type DocKind = "sale" | "purchase" | "sale_return" | "purchase_return" | "transfer_out" | "transfer_in";

export const DOC_KIND_LABEL: Record<DocKind, string> = {
  purchase: "فاتورة شراء", sale_return: "مرتجع بيع", transfer_in: "استلام بضاعة من فرع",
  sale: "فاتورة بيع", transfer_out: "نقل بضاعة لفرع", purchase_return: "مرتجع شراء",
};

export interface CountAction { kind: DocKind; label: string; href: string | null }
export interface CountLine { id: string; product_id: string; difference: number }

/** the screen of each document, with the count line attached */
export function docHref(branchId: string, kind: DocKind, line: CountLine): string | null {
  const q = `count_item=${line.id}&count_product=${line.product_id}&count_qty=${Math.abs(Number(line.difference))}`;
  switch (kind) {
    case "purchase": return `/branch/${branchId}/shipments/new?${q}`;
    case "sale_return": return `/branch/${branchId}/sale-returns/new?${q}`;
    case "sale": return `/branch/${branchId}/sales/new?${q}`;
    case "transfer_out": return `/branch/${branchId}/transfers?${q}`;
    case "purchase_return": return `/branch/${branchId}/purchase-returns/new?${q}`;
    case "transfer_in": return null;   // goods come from another branch: link a received transfer (and ask a branch from the transfers page)
  }
}

/** what the ⋮ offers for a line: surplus → add stock, shortage → take stock; nothing when there is no difference */
export function countActions(branchId: string, line: CountLine): CountAction[] {
  const d = Number(line.difference);
  if (!d) return [];
  const kinds: DocKind[] = d > 0 ? ["purchase", "sale_return", "transfer_in"] : ["sale", "transfer_out", "purchase_return"];
  const n = Math.abs(d);
  return kinds.map((kind) => ({
    kind, href: docHref(branchId, kind, line),
    label: kind === "transfer_in" ? DOC_KIND_LABEL[kind] : `${DOC_KIND_LABEL[kind]} (${n} قطعة)`,
  }));
}

export interface Candidate { kind: DocKind; doc_id: string; number: string | null; at: string; effect: number }

export async function fetchCandidates(itemId: string): Promise<Candidate[]> {
  const { data, error } = await (supabase.rpc as any)("inventory_item_candidates", { p_item: itemId });
  if (error) throw error;
  return (data ?? []) as Candidate[];
}

export async function linkDoc(itemId: string, kind: DocKind, docId: string) {
  const { data, error } = await (supabase.rpc as any)("inventory_item_link_doc", { p_item: itemId, p_kind: kind, p_doc: docId });
  if (error) throw error;
  return data as { effect: number; number: string | null; difference: number };
}

/** the save already linked it (0410): the old second call answers «مربوط بالسطر من قبل» */
export const alreadyLinked = (e: { message?: string } | null | undefined) => /مربوط بالسطر من قبل/.test(e?.message ?? "");
const isMissingRpc = (e: { message?: string; code?: string }) => e.code === "PGRST202" || /Could not find the function/.test(e.message ?? "");

/** a candidate that moves the difference the right way (towards zero) — the others are shown last */
export const fixesDifference = (difference: number, effect: number) => (difference > 0 ? effect > 0 : effect < 0);

/** a document screen opened from the count review: the item to put on it and the link after the save */
export function useCountDocLink(hint?: string) {
  const [sp] = useSearchParams();
  const itemId = sp.get("count_item");
  const productId = sp.get("count_product");
  const qty = Math.max(0, Math.round(Number(sp.get("count_qty") || 0)));
  useEffect(() => {
    if (itemId && hint) toast.info(hint, { duration: 8000 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);
  /** 0410: call just BEFORE the save — the server links the document inside the save's own transaction */
  const arm = async (kind: DocKind) => {
    if (!itemId || kind === "transfer_in") return;
    const { error } = await (supabase.rpc as any)("count_link_arm", { p_item: itemId, p_kind: kind });
    // a database without 0410 (or a refused arm): the link after the save below still runs
    if (error && !isMissingRpc(error)) console.warn("count_link_arm", error.message);
  };
  const link = async (kind: DocKind, docId: string | null | undefined) => {
    if (!itemId || !docId) return;
    try {
      const r = await linkDoc(itemId, kind, docId);
      toast.success(`اتربط المستند بسطر الجرد — الفرق الآن ${Number(r.difference)}`);
    } catch (e: any) {
      if (alreadyLinked(e)) { toast.success("اتربط المستند بسطر الجرد مع الحفظ"); return; }
      toast.warning(`المستند اتحفظ، لكن لم يُربط بسطر الجرد: ${e?.message ?? ""}. اربطه من «مراجعة الفروقات» ← «اربط مستند».`, { duration: 9000 });
    }
  };
  return { active: !!itemId && !!productId, itemId, productId, qty, arm, link };
}
