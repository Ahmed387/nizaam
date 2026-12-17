import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { formatEGP } from "@/lib/format";
import { PAYMENT_METHOD_LABELS } from "@/lib/paymentMethods";

/**
 * 0397 (owner 2026-12-17 «س1: ضيف»): a voucher edited in place shows «معدّل — مين — إمتى — السبب»;
 * pressing it opens every edit (the field, before, after).
 */
const FIELD: Record<string, string> = {
  amount: "المبلغ", voucher_date: "التاريخ", category: "التصنيف", payment_method: "طريقة الدفع", party: "الجهة",
  description: "الوصف", reference_number: "رقم العملية", transferred_to: "حسابنا", transferred_from: "رقم المرسل",
  fee_amount: "العمولة", fee_on_customer: "العمولة على",
};
const show = (k: string, v: unknown) => {
  if (v == null || v === "") return "—";
  if (k === "amount" || k === "fee_amount") return formatEGP(Number(v));
  if (k === "payment_method") return PAYMENT_METHOD_LABELS[String(v)] ?? String(v);
  if (k === "fee_on_customer") return v ? "العميل" : "علينا";
  return String(v);
};
export const editedWhen = (at: string) =>
  new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: "Africa/Cairo", day: "2-digit", month: "2-digit", hour: "numeric", minute: "2-digit" }).format(new Date(at));

type Log = { id: string; edited_at: string; edited_by_name: string | null; reason: string | null; changes: Record<string, { old: unknown; new: unknown }> };

export function VoucherEditedLine({ voucher }: { voucher: any }) {
  const [open, setOpen] = useState(false);
  const [logs, setLogs] = useState<Log[] | null>(null);
  useEffect(() => {
    if (!open || logs) return;
    (supabase.from("voucher_edit_log" as any) as any).select("id, edited_at, edited_by_name, reason, changes")
      .eq("voucher_id", voucher.id).order("edited_at", { ascending: false })
      .then(({ data }: any) => setLogs((data ?? []) as Log[]));
  }, [open, logs, voucher.id]);
  if (!voucher?.edited_at) return null;
  return (
    <div className="mt-3 text-xs" data-testid="voucher-edited">
      <button type="button" onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1 rounded-md bg-warning/10 px-2 py-1 text-warning-foreground hover:bg-warning/20">
        <History className="h-3.5 w-3.5" />
        معدّل — {voucher.edited_by_name ?? "—"} — {editedWhen(voucher.edited_at)}{voucher.edit_reason ? ` — السبب: ${voucher.edit_reason}` : ""}
        {Number(voucher.edit_count) > 1 ? ` (${voucher.edit_count} مرات)` : ""}
      </button>
      {open && (
        <div className="mt-2 space-y-2 rounded-lg border border-border bg-card p-3" data-testid="voucher-edit-log">
          {logs === null ? <div className="text-muted-foreground">جاري التحميل...</div> : logs.length === 0 ? <div className="text-muted-foreground">لا يوجد سجل</div> : logs.map((l) => (
            <div key={l.id} className="border-b border-border/60 pb-2 last:border-0 last:pb-0">
              <div className="font-semibold">{l.edited_by_name ?? "—"} — {editedWhen(l.edited_at)}{l.reason ? ` — ${l.reason}` : ""}</div>
              {Object.entries(l.changes ?? {}).map(([k, c]) => (
                <div key={k} className="text-muted-foreground">{FIELD[k] ?? k}: <span className="line-through">{show(k, c?.old)}</span> ← <b className="text-foreground">{show(k, c?.new)}</b></div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
