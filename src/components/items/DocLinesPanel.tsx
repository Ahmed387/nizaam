import { Loader2 } from "lucide-react";
import { ItemsSubTable } from "@/components/items/ItemsSubTable";
import { useDocLines } from "@/hooks/useDocLines";
import type { SubKind } from "@/lib/subTableLines";

const TITLE: Record<SubKind, string> = { sale: "فاتورة بيع", purchase: "فاتورة شراء", sale_return: "مرتجع بيع", purchase_return: "مرتجع شراء" };
/** the table a movement row came from → the kind of its document (null = no lines: a voucher, an opening row…) */
export const subKindOfTable = (t: string | null | undefined): SubKind | null =>
  t === "invoices" ? "sale" : t === "shipments" ? "purchase" : t === "returns" ? "sale_return" : t === "purchase_returns" ? "purchase_return" : null;
/** profit only on a sale and a sale return (owner 2026-12-04: a purchase has no profit — the column is removed there) */
export const subKindHasProfit = (k: SubKind) => k === "sale" || k === "sale_return";

/**
 * The document's lines under an expanded row anywhere (contact file, item page, …): the same 8-column sub-table
 * # · تحديد · الصنف · الكمية · الربح · الكمية المتاحة بعد · السعر · الإجمالي, read only when opened.
 */
export function DocLinesPanel({ kind, docId }: { kind: SubKind; docId: string }) {
  const q = useDocLines(kind, docId, true);
  return (
    <div className="mx-3 my-2 rounded-lg border border-r-4 border-r-primary bg-muted/40 p-3" onClick={(e) => e.stopPropagation()} data-testid="doc-lines-panel">
      {q.isLoading ? <div className="flex justify-center p-3"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>
        : q.isError ? <p className="text-center text-sm text-destructive">تعذر تحميل الأصناف</p>
        : !(q.data ?? []).length ? <p className="text-center text-sm text-muted-foreground">لا توجد أصناف في هذا المستند</p>
        : <ItemsSubTable lines={q.data!} title={`أصناف ${TITLE[kind]}`} withProfit={subKindHasProfit(kind)} />}
    </div>
  );
}
