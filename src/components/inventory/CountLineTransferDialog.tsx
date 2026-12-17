import { useEffect, useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { FormShell, ShellField, EffectBox, EffectLine } from "@/components/forms/FormShell";
import { DateTimeBoxes } from "@/components/forms/DateTimeBoxes";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cairoTodayDay } from "@/lib/cairoDate";
import { formatEGP } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import {
  lineTransferEffects, lineTransferLabel, lineTransferProblem, otherCountNote, previewLineTransfer, runLineTransfer, type LineTransferPreview,
} from "@/lib/countLineTransfer";

/**
 * «تحويل من فرع / لفرع» on a count line (owner only, migration 0405) — the money-form window look (FormShell):
 * branch, quantity, the day the pieces really moved, reason; the server previews the sender's stock on that day and both
 * counts' lines; «راجع قبل التنفيذ» before saving.
 */
export function CountLineTransferDialog({ item, branchId, branchName, onClose, onDone }: {
  item: { id: string; product_name: string; product_code?: string | null; system_quantity: number; actual_quantity: number | null; difference: number } | null;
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
  const surplus = item.difference > 0;
  const otherName = branches.find((b) => b.id === other)?.name ?? "";
  const effects = preview && n > 0 ? lineTransferEffects(preview, n, branchName, formatEGP) : [];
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
      tone="info" wide title={label}
      subtitle={surplus
        ? "القطع الزائدة جاءت من فرع آخر ولم يُسجَّل التحويل — يُسجَّل الآن بالتاريخ الذي تختاره"
        : "القطع الناقصة ذهبت لفرع آخر ولم يُسجَّل التحويل — يُسجَّل الآن بالتاريخ الذي تختاره"}
      chips={[
        { label: "الصنف", value: item.product_code ? `${item.product_name} (كود ${item.product_code})` : item.product_name },
        { label: "الفرع", value: branchName },
        { label: surplus ? "الزيادة" : "العجز", value: String(Math.abs(item.difference)) },
      ]}
      primaryLabel={label} onPrimary={save} busy={busy} problem={problem} primaryTestId="clt-save" reviewBranchId={branchId}
      review={() => preview ? {
        title: `${label}: ${n} من «${item.product_name}»`,
        rows: [
          { label: "من", value: surplus ? otherName : branchName },
          { label: "إلى", value: surplus ? branchName : otherName },
          { label: "الصنف", value: item.product_code ? `${item.product_name} (كود ${item.product_code})` : item.product_name },
          { label: "الكمية", value: String(n) },
          { label: "تاريخ التحويل", value: date },
          { label: "السبب", value: reason.trim() },
        ],
        effects: effects.map((e) => ({ label: e.label, before: e.before, after: e.after })),
        day: date,
        confirmLabel: "تأكيد وتنفيذ",
      } : null}>
      <div className="space-y-4">
        <section className="rounded-xl border p-4 space-y-2 text-sm" data-testid="clt-found">
          <div className="font-semibold text-xs text-muted-foreground">ما وجده الجرد</div>
          <EffectLine label={`«${branchName}»`} before={`نظام ${Number(item.system_quantity)}`}
            after={<>فعلي {item.actual_quantity ?? 0} (<span dir="ltr" className="inline-block">{surplus ? "+" : ""}{item.difference}</span>)</>} warn />
          {preview?.other_line && (
            <EffectLine label={`«${preview.other_name}»`} before={`نظام ${Number(preview.other_line.system)}`}
              after={`فعلي ${preview.other_line.actual ?? 0}`} />
          )}
        </section>
        <div className="grid gap-4 sm:grid-cols-2">
          <ShellField label={surplus ? "الفرع المُرسِل" : "الفرع المستلم"} required>
            <Select value={other} onValueChange={setOther}>
              <SelectTrigger className="h-10" data-testid="clt-branch"><SelectValue placeholder="— اختر —" /></SelectTrigger>
              <SelectContent>{branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
            </Select>
          </ShellField>
          <ShellField label="الكمية" htmlFor="clt-qty" required
            hint={preview ? `أقصى كمية ${preview.max_qty} — رصيد المُرسِل الآن ${preview.sender_now}، وبتاريخ التحويل ${preview.sender_on_day}` : "بحد أقصى الفرق"}>
            <Input id="clt-qty" data-testid="clt-qty" type="number" min={1} step={1} value={qty} onChange={(e) => setQty(e.target.value)}
              className="h-10 tabular-nums" />
          </ShellField>
        </div>
        <DateTimeBoxes date={date} onDate={setDate} max={today} timeDisabled dateLabel="تاريخ التحويل" required testId="clt-date"
          note="اليوم الذي انتقلت فيه القطع فعلًا — يُراجَع عليه رصيد الفرع المُرسِل" />
        {previewError && <div className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive" data-testid="clt-error">{previewError}</div>}
        {preview && effects.length > 0 && (
          <EffectBox testId="clt-effects" note={otherCountNote(preview)}>
            {effects.map((e) => <EffectLine key={e.label} label={e.label} before={<span dir="ltr" className="inline-block">{e.before}</span>} after={<span dir="ltr" className="inline-block">{e.after}</span>} warn={e.warn} />)}
          </EffectBox>
        )}
        <ShellField label="السبب" htmlFor="clt-reason" required>
          <Input id="clt-reason" data-testid="clt-reason" value={reason} onChange={(e) => setReason(e.target.value)} className="h-10"
            placeholder="مثلًا: أُخذت من الفرع ولم يُسجَّل التحويل" />
        </ShellField>
      </div>
    </FormShell>
  );
}
