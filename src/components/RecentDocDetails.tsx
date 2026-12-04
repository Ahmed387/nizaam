import { useEffect, useState } from "react";
import { ItemsSubTable } from "@/components/items/ItemsSubTable";
import { useDocLines } from "@/hooks/useDocLines";
import { Link } from "react-router-dom";
import { Loader2, ArrowUpLeft } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { sanitizeOperationalDescription } from "@/lib/format";
import type { RecentDoc } from "@/lib/recentDocs";

type Meta = { notes: string | null; payment: string | null; recipient: string | null };

const PAY: Record<string, string> = {
  cash: "نقدي", installment: "تقسيط", bank: "بنكي", transfer: "تحويل", credit: "آجل", balance: "رصيد", mixed: "متعدد",
};
const payLabel = (v?: string | null) => (v ? PAY[v] ?? v : null);

/** Read-only inline details for a recent document (line items + notes + payment). */
export function RecentDocDetails({ doc }: { doc: RecentDoc }) {
  const [loading, setLoading] = useState(true);
  const lq = useDocLines(doc.kind, doc.id, true);
  const lines = lq.data ?? [];
  const [meta, setMeta] = useState<Meta>({ notes: null, payment: null, recipient: null });

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      let m: Meta = { notes: null, payment: null, recipient: null };
      if (doc.kind === "sale") {
        const h = await supabase.from("invoices").select("notes, payment_method, recipient_name").eq("id", doc.id).maybeSingle();
        m = { notes: h.data?.notes ?? null, payment: payLabel(h.data?.payment_method), recipient: h.data?.recipient_name ?? null };
      } else if (doc.kind === "purchase") {
        const h = await supabase.from("shipments").select("notes, received_by").eq("id", doc.id).maybeSingle();
        m = { notes: h.data?.notes ?? null, payment: null, recipient: (h.data as any)?.received_by ?? null };
      } else if (doc.kind === "sale_return") {
        const h = await supabase.from("returns").select("notes, refund_method, recipient_name").eq("id", doc.id).maybeSingle();
        m = { notes: h.data?.notes ?? null, payment: payLabel(h.data?.refund_method), recipient: h.data?.recipient_name ?? null };
      } else {
        const h = await supabase.from("purchase_returns").select("notes, refund_method, recipient_name").eq("id", doc.id).maybeSingle();
        m = { notes: h.data?.notes ?? null, payment: payLabel(h.data?.refund_method), recipient: h.data?.recipient_name ?? null };
      }
      if (alive) { setMeta(m); setLoading(false); }
    })();
    return () => { alive = false; };
  }, [doc.id, doc.kind]);

  if (loading || lq.isLoading) {
    return <div className="p-4 flex justify-center bg-muted/40 shadow-inner"><Loader2 className="w-5 h-5 animate-spin text-primary" /></div>;
  }

  const notes = meta.notes ? sanitizeOperationalDescription(meta.notes) : "";

  return (
    <div className="bg-muted/40 p-4 border-b rounded-b-md shadow-inner space-y-3 animate-fade-in" onClick={(e) => e.stopPropagation()}>
      {lines.length ? (
        <ItemsSubTable lines={lines} withProfit={doc.kind === "sale" || doc.kind === "sale_return"} title={`أصناف ${doc.kind === "sale" ? "فاتورة بيع" : doc.kind === "purchase" ? "فاتورة شراء" : doc.kind === "sale_return" ? "مرتجع بيع" : "مرتجع شراء"}`} />
      ) : (
        <p className="text-sm text-muted-foreground text-center">لا توجد أصناف</p>
      )}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <div><span className="text-muted-foreground">الملاحظات / البيان: </span><bdi dir="rtl">{notes || "—"}</bdi></div>
        {meta.payment && <div><span className="text-muted-foreground">طريقة السداد: </span>{meta.payment}</div>}
        {meta.recipient && <div><span className="text-muted-foreground">المستلم: </span><bdi dir="rtl">{meta.recipient}</bdi></div>}
        <Link to={doc.path} className="ms-auto inline-flex items-center gap-1 text-primary hover:underline">
          عرض المستند كاملًا <ArrowUpLeft className="w-4 h-4" />
        </Link>
      </div>
    </div>
  );
}
