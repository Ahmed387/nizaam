/**
 * «مستندات بعد بداية الجرد مش مربوطة» on «مراجعة الفروقات» (0404): each document asks ONE question — was it the fix of
 * the difference («اربطه بالجرد», the 0353 link) or a real movement after the count («حركة عادية»)? Until every one is
 * answered the count cannot be sent for approval or approved (the server refuses too).
 */
import { useState } from "react";
import { AlertTriangle, CheckCircle2, Link2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DOC_KIND_LABEL, linkDoc } from "@/lib/countDocLink";
import { effectText, markDocNormal, unlinkedDocLabel, type UnlinkedDoc } from "@/lib/countUnlinkedDocs";
import { rpcErrorText } from "@/lib/rpcError";

export function UnlinkedDocsCard({ docs, canEdit, onDone }: { docs: UnlinkedDoc[]; canEdit: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!docs.length) return null;
  const key = (d: UnlinkedDoc) => `${d.item_id}:${d.kind}:${d.doc_id}`;
  const act = async (d: UnlinkedDoc, how: "link" | "normal") => {
    setBusy(key(d));
    try {
      if (how === "link") {
        const r = await linkDoc(d.item_id, d.kind, d.doc_id);
        toast.success(`رُبط ${unlinkedDocLabel(d)} بالجرد — الفرق الآن ${Number(r.difference)}`);
      } else {
        await markDocNormal(d);
        toast.success(`${unlinkedDocLabel(d)}: حركة عادية — لن يُربط بالجرد`);
      }
      onDone();
    } catch (e) { toast.error(rpcErrorText(e)); } finally { setBusy(null); }
  };
  return (
    <div className="card-elevated mb-4 border-destructive/40 bg-destructive/5 p-4 space-y-3" data-testid="unlinked-docs-card">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
        <div>
          <div className="font-bold">مستندات بعد بداية الجرد لم يُحدَّد نوعها: {docs.length}</div>
          <div className="text-sm text-muted-foreground">
            كل مستند هنا صدر بعد بداية الجرد على صنف فيه فرق. إن كان <b>تصحيحًا للفرق</b> فاربطه بالجرد حتى لا يحسب الاعتماد الفرق مرتين،
            وإن كان <b>بيعًا أو شراءً عاديًا</b> بعد العدّ فاختر «حركة عادية». لا يُرسل الجرد للاعتماد ولا يُعتمد قبل تحديدها كلها.
          </div>
        </div>
      </div>
      <div className="divide-y rounded-lg border bg-card">
        {docs.map((d) => (
          <div key={key(d)} className="grid items-center gap-2 px-3 py-2 text-sm md:grid-cols-[minmax(0,1fr)_12rem_auto]" data-testid={`unlinked-${d.doc_id}`}>
            <div className="min-w-0">
              <div className="font-medium truncate" title={d.name}><bdi className="tabular-nums text-muted-foreground">{d.code}</bdi> — {d.name}</div>
              <div className="text-xs text-muted-foreground">الفرق في الجرد <b className={d.difference < 0 ? "text-destructive" : "text-success"} dir="ltr">{d.difference > 0 ? `+${d.difference}` : d.difference}</b></div>
            </div>
            <div className="leading-5">
              <div className="font-semibold tabular-nums"><bdi>{unlinkedDocLabel(d)}</bdi></div>
              <div className="text-xs text-muted-foreground">{DOC_KIND_LABEL[d.kind]} · {effectText(d.effect)}</div>
            </div>
            {canEdit ? (
              <div className="flex flex-wrap gap-1.5 justify-self-end">
                <Button size="sm" className="h-8 gap-1" disabled={!!busy} onClick={() => act(d, "link")} data-testid={`unlinked-link-${d.doc_id}`}>
                  <Link2 className="h-3.5 w-3.5" /> اربطه بالجرد</Button>
                <Button size="sm" variant="outline" className="h-8 gap-1" disabled={!!busy} onClick={() => act(d, "normal")} data-testid={`unlinked-normal-${d.doc_id}`}>
                  <CheckCircle2 className="h-3.5 w-3.5" /> حركة عادية</Button>
              </div>
            ) : <span className="text-xs text-muted-foreground justify-self-end">يحدده مراجع الجرد</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
