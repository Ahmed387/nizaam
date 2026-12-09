import { useEffect, useState } from "react";
import { Link2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FormShell } from "@/components/forms/FormShell";
import { DOC_KIND_LABEL, fetchCandidates, fixesDifference, linkDoc, type Candidate, type DocKind } from "@/lib/countDocLink";
import { shortDateTime } from "@/lib/shiftRows";
import { rpcErrorText } from "@/lib/rpcError";

/** «اربط مستند» (0353): documents of this item made since the count started — linking one moves the line's system quantity */
export function LinkCountDocDialog({ item, only, onClose, onLinked }: {
  item: { id: string; product_name: string; difference: number } | null; only?: DocKind; onClose: () => void; onLinked: () => void;
}) {
  const [rows, setRows] = useState<Candidate[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    setRows(null);
    if (!item) return;
    fetchCandidates(item.id).then((r) => setRows(r)).catch((e) => { toast.error(rpcErrorText(e)); setRows([]); });
  }, [item?.id]);
  if (!item) return null;
  const d = Number(item.difference);
  const list = (rows ?? []).filter((c) => !only || c.kind === only)
    .sort((a, b) => Number(fixesDifference(d, b.effect)) - Number(fixesDifference(d, a.effect)));
  const link = async (c: Candidate) => {
    setBusy(c.doc_id);
    try {
      const r = await linkDoc(item.id, c.kind, c.doc_id);
      toast.success(`اتربط ${c.number ?? DOC_KIND_LABEL[c.kind]} — الفرق الآن ${Number(r.difference)}`);
      onLinked(); onClose();
    } catch (e) { toast.error(rpcErrorText(e)); } finally { setBusy(null); }
  };
  return (
    <FormShell open onOpenChange={(o) => !o && onClose()} testId="link-count-doc" icon={<Link2 className="h-5 w-5" />}
      title={only === "transfer_in" ? "استلام بضاعة من فرع" : "اربط مستند بسطر الجرد"} subtitle={`${item.product_name} — الفرق ${d > 0 ? `+${d}` : d}`}
      description="المستندات التي صدرت لهذا الصنف في هذا الفرع بعد بداية الجرد. ربط المستند يحرّك كمية النظام في الجرد بأثره، فلا يُحسب الفرق مرتين."
      primaryLabel="إغلاق" onPrimary={onClose}>
      {rows === null ? <div className="flex justify-center p-6"><Loader2 className="h-5 w-5 animate-spin" /></div>
        : list.length === 0 ? (
          <div className="rounded-lg border p-3 text-sm text-muted-foreground">
            لا توجد مستندات لهذا الصنف بعد بداية الجرد.
            {only === "transfer_in" && <> إذا لم تصل البضاعة بعد، اطلبها من صفحة «نقل المخزون» ← «طلب بضاعة من فرع»، وبعد استلامها اربطها من هنا.</>}
          </div>
        ) : (
          <div className="rounded-lg border divide-y text-sm" data-testid="link-count-list">
            {list.map((c) => (
              <div key={`${c.kind}-${c.doc_id}`} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{DOC_KIND_LABEL[c.kind]} {c.number ?? ""}</div>
                  <div className="text-xs text-muted-foreground">{shortDateTime(c.at)} — أثره على المخزون {c.effect > 0 ? `+${c.effect}` : c.effect}
                    {!fixesDifference(d, c.effect) && <span className="text-warning"> — يزيد الفرق</span>}</div>
                </div>
                <Button size="sm" variant="outline" disabled={!!busy} onClick={() => link(c)} data-testid={`link-${c.doc_id}`}>
                  {busy === c.doc_id ? <Loader2 className="h-4 w-4 animate-spin" /> : "اربط"}
                </Button>
              </div>
            ))}
          </div>
        )}
    </FormShell>
  );
}
