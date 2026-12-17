import { useEffect, useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { FormShell, ShellField, EffectBox } from "@/components/forms/FormShell";
import { Input } from "@/components/ui/input";
import { cairoTodayDay } from "@/lib/cairoDate";
import { rpcErrorText } from "@/lib/rpcError";
import {
  lineTransferEffects, lineTransferLabel, lineTransferProblem, previewLineTransfer, runLineTransfer, type LineTransferPreview,
} from "@/lib/countLineTransfer";

/**
 * «تحويل من فرع / لفرع» on a count line (owner only, migration 0405): branch, quantity, the day it really happened, reason;
 * the server previews the sender's stock on that day and both counts' lines before anything is saved.
 */
export function CountLineTransferDialog({ item, branchId, branchName, onClose, onDone }: {
  item: { id: string; product_name: string; difference: number } | null;
  branchId: string; branchName: string; onClose: () => void; onDone: () => void;
}) {
  const today = cairoTodayDay();
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [other, setOther] = useState("");
  const [qty, setQty] = useState("");
  const [date, setDate] = useState(today);
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<LineTransferPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!item) return;
    setOther(""); setQty(String(Math.abs(item.difference))); setDate(today); setReason(""); setPreview(null); setPreviewError(null);
    supabase.from("branches").select("id,name").eq("is_system", false).neq("id", branchId).order("name")
      .then(({ data }) => setBranches((data ?? []) as any));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id, branchId]);

  // the sender's stock depends on the branch and the day
  useEffect(() => {
    if (!item || !other || !date) { setPreview(null); return; }
    let live = true;
    setPreview(null); setPreviewError(null);
    previewLineTransfer({ item: item.id, otherBranch: other, qty: 1, date, reason: "" })
      .then((p) => live && setPreview(p))
      .catch((e) => live && setPreviewError(rpcErrorText(e)));
    return () => { live = false; };
  }, [item?.id, other, date]);

  if (!item) return null;
  const n = Number(qty);
  const problem = previewError ?? lineTransferProblem({ otherBranch: other, qty: n, date, reason, today }, preview);
  const label = lineTransferLabel(item.difference);
  const save = async () => {
    setBusy(true);
    try {
      await runLineTransfer({ item: item.id, otherBranch: other, qty: n, date, reason: reason.trim() });
      toast.success(`تم التحويل — ${n} قطعة`);
      onDone(); onClose();
    } catch (e) {
      toast.error(rpcErrorText(e));
    } finally { setBusy(false); }
  };

  return (
    <FormShell open={!!item} onOpenChange={(v) => !v && onClose()} testId="count-line-transfer" icon={<ArrowLeftRight className="h-5 w-5" />}
      tone="info" title={`${label} — ${item.product_name}`}
      subtitle={item.difference > 0
        ? `زيادة ${item.difference} في «${branchName}»: القطع جاءت من فرع آخر ولم يُسجَّل التحويل`
        : `عجز ${Math.abs(item.difference)} في «${branchName}»: القطع ذهبت لفرع آخر ولم يُسجَّل التحويل`}
      primaryLabel={label} onPrimary={save} busy={busy} problem={problem} primaryTestId="clt-save">
      <div className="space-y-4">
        <ShellField label={item.difference > 0 ? "الفرع المُرسِل" : "الفرع المستلم"} htmlFor="clt-branch" required>
          <select id="clt-branch" data-testid="clt-branch" value={other} onChange={(e) => setOther(e.target.value)}
            className="h-10 w-full rounded-md border bg-background px-3 text-sm">
            <option value="">اختر الفرع</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </ShellField>
        <div className="grid grid-cols-2 gap-3">
          <ShellField label="الكمية" htmlFor="clt-qty" required hint={preview ? `المتاح للتحويل ${preview.max_qty}` : undefined}>
            <Input id="clt-qty" data-testid="clt-qty" type="number" min={1} step={1} value={qty} onChange={(e) => setQty(e.target.value)} />
          </ShellField>
          <ShellField label="تاريخ التحويل" htmlFor="clt-date" required hint="اليوم الذي انتقلت فيه القطع فعلًا">
            <Input id="clt-date" data-testid="clt-date" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
          </ShellField>
        </div>
        <ShellField label="السبب" htmlFor="clt-reason" required>
          <Input id="clt-reason" data-testid="clt-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثال: أُخذت من الفرع ولم تُسجَّل" />
        </ShellField>
        {preview && n > 0 && !problem && (
          <EffectBox testId="clt-effects" note="يُسجَّل تحويلًا مخزنيًا عاديًا يظهر في سجل التحويلات وتقارير المخزون.">
            {lineTransferEffects(preview, n, branchName).map((l) => <div key={l}>{l}</div>)}
          </EffectBox>
        )}
      </div>
    </FormShell>
  );
}
