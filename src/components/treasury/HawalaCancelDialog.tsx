// «إلغاء الحوالة» opened from one of its vouchers (owner 2026-12-13, choice أ) — see src/lib/hawalaOfVoucher.ts.
import { useState } from "react";
import { Ban } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { FormShell, ShellField } from "@/components/forms/FormShell";
import { Textarea } from "@/components/ui/textarea";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { formatEGP } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import { hawalaVoucherLine, type HawalaOfVoucher } from "@/lib/hawalaOfVoucher";

export function HawalaCancelDialog({ hawala, onClose, onDone }: { hawala: HawalaOfVoucher; onClose: () => void; onDone: () => void }) {
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    if (!why.trim()) return toast.error("اكتب سبب الإلغاء");
    setBusy(true);
    const { error } = await supabase.rpc("cancel_contact_transfer" as any, { p_id: hawala.id, p_reason: why.trim() } as any);
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success(`تم إلغاء الحوالة ${hawala.number} وسنديها`);
    window.dispatchEvent(new Event("treasury:refresh"));
    onClose();
    onDone();
  };
  return (
    <FormShell open onOpenChange={(o) => !o && onClose()} busy={busy} testId="hawala-of-voucher-cancel" tone="warning" icon={<Ban className="h-5 w-5" />}
      title={`إلغاء الحوالة ${hawala.number}`} subtitle={formatEGP(hawala.amount)}
      description="هذا السند جزء من حوالة بين حسابين، والحوالة تُلغى كاملة: السندان معًا، كلٌّ على يومه. لا تتحرك الخزينة، ويرجع رصيد الحسابين كما كان قبل الحوالة."
      primaryLabel="إلغاء الحوالة كاملة" onPrimary={confirm} problem={why.trim() ? null : "اكتب سبب الإلغاء"} showProblem={false} primaryTestId="hawala-of-voucher-cancel-save"
      backLabel="تراجع" review={{ rows: [{ label: "الحوالة", value: hawala.number }, ...hawala.vouchers.map((v) => ({ label: "يُلغى", value: hawalaVoucherLine(v) })), { label: "سبب الإلغاء", value: why.trim() }], amount: hawala.amount }}>
      <section aria-label="سندات الحوالة" data-testid="hawala-of-voucher-list" className="rounded-lg border p-3 text-sm space-y-1">
        <div className="font-bold">سيُلغى السندان معًا:</div>
        {hawala.vouchers.map((v) => <div key={v.id}>• {hawalaVoucherLine(v)}</div>)}
      </section>
      <ShellField label="سبب الإلغاء" required>
        <CancelReasonChips value={why} onChange={setWhy} />
        <Textarea value={why} onChange={(e) => setWhy(e.target.value)} rows={3} className="mt-1.5" />
      </ShellField>
    </FormShell>
  );
}
