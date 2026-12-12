import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Ban, Pencil } from "lucide-react";
import { EffectBox, EffectLine, FormShell, ShellField } from "@/components/forms/FormShell";
import { stockEditDiff, stockEditMode, stockGraceLeft } from "@/lib/stockTransferEdit";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { rpcErrorText } from "@/lib/rpcError";

/** 0285: one badge per state of a goods transfer row. */
export function StockTransferBadge({ status }: { status: string }) {
  const cls: Record<string, [string, string]> = {
    confirmed: ["border-success/30 bg-success/15 text-success", "مؤكد"],
    rejected: ["border-destructive/30 bg-destructive/15 text-destructive", "مرفوض"],
    awaiting_approval: ["border-warning/40 bg-warning/15 text-warning", "⏳ بانتظار موافقة المالك"],
    refused: ["border-destructive/30 bg-destructive/15 text-destructive", "المالك رفضه"],
    cancelled: ["border-border bg-muted text-muted-foreground", "ملغى"],
  };
  const [c, l] = cls[status] ?? ["border-warning/30 bg-warning/15 text-warning", "بانتظار الاستلام"];
  return <Badge variant="outline" className={c}>{l}</Badge>;
}

/** the sender may still change it (0285) */
export const stockSenderCanChange = (status: string) => status === "pending" || status === "awaiting_approval";

/**
 * «تعديل التحويل» of one item (0362, owner 2026-12-09/10): the quantity, the receiving branch and the notes. Not received →
 * saved at once; received → within the grace a request the receiving branch or the owner answers; the owner saves at once.
 * Owner 2026-12-12 «أي تعديل يفتح الشاشة الأصلية»: the edit is the «طلب نقل بضاعة» window itself (StockTransfers.tsx), filled
 * with the saved transfer; these helpers give it «قبل ← بعد», what moves and the save.
 */
export function stockTransferEditParts(row: any, form: { qty: string; to: string; note: string }, opts: { isOwner: boolean; graceHours: number; branchName: (id: string) => string }) {
  const q = Math.trunc(Number(form.qty) || 0);
  const mode = stockEditMode(row, { isOwner: opts.isOwner, graceHours: opts.graceHours });
  const received = row.status === "confirmed";
  const nameOf = (id: string) => opts.branchName(id) || (id === row.to_branch_id ? row.to_branch?.name ?? row.to_name : "") || "—";
  const diff = stockEditDiff({ quantity: Number(row.quantity), to_branch: row.to_branch_id, note: row.reason },
    { quantity: q, to_branch: form.to, note: form.note.trim() || null }, nameOf);
  const problem = !(q > 0) ? "الكمية يجب أن تكون 1 أو أكثر — ولو تريد تشيله استخدم «إلغاء»" : !form.to ? "اختر الفرع" : !diff.length ? "لم يتغير شيء" : null;
  const delta = q - Number(received ? (row.received_quantity ?? row.quantity) : row.quantity);
  const effect = !(q > 0) || !diff.length ? null
    : form.to !== row.to_branch_id
      ? (received ? `يرجع ${row.received_quantity ?? row.quantity} من ${nameOf(row.to_branch_id)} لمخزنك، ويخرج ${q} من جديد لـ${nameOf(form.to)} — يستلمه من جديد.`
                  : `يتحول لـ${nameOf(form.to)} بدل ${nameOf(row.to_branch_id)}${delta ? ` ويتغير المخرج من مخزنك بـ${Math.abs(delta)}` : ""}.`)
      : delta > 0 ? `يخرج ${delta} أيضاً من مخزنك${received ? ` ويدخل مخزن ${nameOf(form.to)}` : ""} — في يوم التحويل نفسه.`
      : delta < 0 ? `يعود ${-delta} لمخزنك${received ? ` من مخزن ${nameOf(form.to)}` : ""} — في يوم التحويل نفسه.` : null;
  const description = mode === "request"
    ? `الفرع الآخر استلمه — التعديل يذهب طلبًا للفرع المستلم وللمالك، وأول من يرد يعتمد. باقي ${stockGraceLeft(row, opts.graceHours)} دقيقة من مدة السماح (${opts.graceHours} ساعة).`
    : received ? "التحويل تم استلامه — تتحرك القطع بين الفرعين في يوم التحويل نفسه، وتُعاد تكلفة المبيعات التي بعده."
    : "يتغير التحويل في يومه نفسه، والفرع الآخر يُبلَّغ.";
  const stateLabel = received ? `مستلم ${row.received_quantity ?? row.quantity}` : "لم يُستلم بعد";
  return { mode, diff, problem, effect, description, stateLabel, args: { p_id: row.id, p_quantity: q, p_to_branch: form.to, p_note: form.note.trim() || null } };
}

/** Saves the edit; true when done. */
export async function saveStockTransferEdit(args: Record<string, unknown>, reason: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("edit_stock_transfer_full" as any, { ...args, p_reason: reason.trim() } as any);
  if (error) { toast.error(rpcErrorText(error)); return false; }
  toast.success((data as any)?.pending ? "تم إرسال طلب التعديل — يوافق الفرع المستلم أو المالك" : "تم تعديل التحويل");
  return true;
}

/** «إلغاء» of one item or of the whole transfer — before receipt the sender, after receipt the owner (0362). */
export function CancelStockTransferDialog({ target, onClose, onDone }: {
  target: { kind: "row" | "group"; id: string; label: string; received?: number | null; from?: string; to?: string } | null; onClose: () => void; onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setReason(""); }, [target]);
  if (!target) return null;
  const after = target.received != null;
  const save = async () => {
    if (!reason.trim()) return toast.error("اكتب سبب الإلغاء");
    setBusy(true);
    const { error } = target.kind === "group"
      ? await supabase.rpc("cancel_stock_transfer_group" as any, { p_group: target.id, p_reason: reason.trim() } as any)
      : await supabase.rpc("cancel_stock_transfer" as any, { p_transfer_id: target.id, p_reason: reason.trim() } as any);
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success(after ? "تم إلغاء التحويل — رجعت البضاعة للفرع المرسل" : "تم إلغاء التحويل — البضاعة عادت لمخزنك");
    onDone(); onClose();
  };
  return (
    <FormShell open onOpenChange={(o) => !o && onClose()} busy={busy} testId="cancel-stock-transfer" tone="warning"
      icon={<Ban className="h-5 w-5" />} title={`إلغاء ${target.label}`}
      description={after
        ? `التحويل تم استلامه — ترجع ${target.received} قطعة من ${target.to ?? "الفرع المستلم"} إلى ${target.from ?? "الفرع المرسل"} في يوم التحويل نفسه، وتُعاد تكلفة المبيعات التي بعده.`
        : "الكمية تعود لمخزنك في يوم التحويل نفسه، والفرع الآخر يتم إبلاغه."}
      primaryLabel="تأكيد الإلغاء" onPrimary={save} problem={reason.trim() ? null : "اكتب سبب الإلغاء"} showProblem={false} primaryTestId="cancel-stock-save"
      review={{ rows: [{ label: "سبب الإلغاء", value: reason.trim() }] }}>
      <ShellField label="سبب الإلغاء" required>
        <CancelReasonChips value={reason} onChange={setReason} />
        <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1.5" data-testid="cancel-stock-reason" />
      </ShellField>
    </FormShell>
  );
}

/** the receiving branch or the owner answers a goods edit request — the first answer decides (0362) */
export function DecideStockEditDialog({ req, row, branches, onClose, onDone }: {
  req: any | null; row: any | null; branches: { id: string; name: string }[]; onClose: () => void; onDone: () => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"" | "yes" | "no">("");
  useEffect(() => { setNote(""); }, [req]);
  if (!req) return null;
  const nameOf = (id: string) => branches.find((b) => b.id === id)?.name ?? "—";
  const diff = stockEditDiff(req.old_values, req.new_values, nameOf);
  const decide = async (approve: boolean) => {
    if (!approve && !note.trim()) return toast.error("اكتب سبب الرفض");
    setBusy(approve ? "yes" : "no");
    const { error } = await supabase.rpc("decide_transfer_edit" as any, { p_request: req.id, p_approve: approve, p_note: note.trim() || null } as any);
    setBusy("");
    if (error) return toast.error(rpcErrorText(error));
    toast.success(approve ? "تمت الموافقة وتعدّل التحويل" : "تم رفض التعديل");
    onDone(); onClose();
  };
  return (
    <FormShell open onOpenChange={(o) => !o && onClose()} busy={!!busy} testId="decide-stock-edit" tone="warning"
      icon={<Pencil className="h-5 w-5" />} title="طلب تعديل تحويل بضاعة — موافق؟"
      subtitle={row ? `${row.products?.name ?? "صنف"} × ${row.quantity}` : undefined}
      description="الفرع المرسل يطلب تعديل تحويل تم استلامه. لو وافقت تتحرك القطع في يوم التحويل نفسه (مخزنك يتغير بالفرق)، ولو رفضت لا يتغير شيء. أول رد — منك أو من المالك — هو المعتمد."
      chips={[{ label: "السبب", value: req.reason }]}
      primaryLabel={busy === "yes" ? "جاري…" : "موافق"} onPrimary={() => decide(true)} primaryTestId="decide-stock-yes"
      footerExtra={<Button variant="outline" className="text-destructive" disabled={!!busy} onClick={() => decide(false)} data-testid="decide-stock-no">{busy === "no" ? "جاري…" : "رفض"}</Button>}>
      <EffectBox testId="decide-stock-diff">
        {diff.map((d) => <EffectLine key={d.label} label={d.label} before={d.before} after={d.after} />)}
      </EffectBox>
      <ShellField label="ملاحظة / سبب الرفض" hint="مطلوبة عند الرفض">
        <CancelReasonChips value={note} onChange={setNote} />
        <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} className="mt-1.5" data-testid="decide-stock-note" />
      </ShellField>
    </FormShell>
  );
}
