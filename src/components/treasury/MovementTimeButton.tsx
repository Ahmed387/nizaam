import { useState } from "react";
import { Clock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EffectBox, EffectLine, FormShell, ShellField } from "@/components/forms/FormShell";
import { supabase } from "@/integrations/supabase/client";
import { cairoTodayDay } from "@/lib/cairoDate";
import { formatDate } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import { cairoNowTime, moveTimeProblem, moveTimeText, moveTimeValue } from "@/lib/movementTime";

/**
 * «تعديل الساعة» of a till row (migration 0328, company owner only): the row moves to another hour of the SAME day, with
 * its siblings (fee row, the other side of a transfer). Money, date and books never move; a vessel count made after the
 * new hour is flagged («اتغيّر بعدها») and the owner is notified.
 */
export function MovementTimeButton({ row, onDone }: { row: { id: string; transaction_date: string | null; moved_at?: string | null; number?: string | null }; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [time, setTime] = useState("");
  const [busy, setBusy] = useState(false);
  if (!row.transaction_date) return null;
  const save = async () => {
    const p = moveTimeProblem(row.transaction_date!, time, cairoTodayDay(), cairoNowTime()) ?? (time ? null : "اكتب الساعة");
    if (p) return toast.error(p);
    setBusy(true);
    const { data, error } = await (supabase.rpc as any)("set_movement_time", { p_treasury_id: row.id, p_time: time });
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error, "تعديل الساعة"));
    toast.success(`تم — ${formatDate(row.transaction_date!)} الساعة ${time}${Number(data?.rows ?? 1) > 1 ? ` (${data.rows} حركات مرتبطة)` : ""}`);
    setOpen(false); onDone();
    window.dispatchEvent(new Event("treasury:refresh"));
  };
  return (
    <>
      <Button variant="ghost" size="icon" className="h-8 w-8" title="تعديل الساعة" data-testid={`move-time-${row.id}`}
        onClick={() => { setTime(moveTimeValue(row.moved_at)); setOpen(true); }}><Clock className="w-4 h-4" /></Button>
      {open && (
        <FormShell open onOpenChange={setOpen} busy={busy} testId="move-time" icon={<Clock className="h-5 w-5" />}
          title={`تعديل ساعة الحركة ${row.number ?? ""}`}
          description={`تبقى الحركة في يومها ${formatDate(row.transaction_date)} — تتغير الساعة فقط. تنتقل معها العمولة والطرف الآخر من التحويل. لا تتغير الأموال ولا الدفاتر، يتغير فقط ترتيب الحركة ورصيد الوعاء في تلك الساعة.`}
          chips={[{ label: "الساعة الآن", value: moveTimeText(row.moved_at) || "—" }]}
          primaryLabel="حفظ الساعة" onPrimary={save} problem={time ? null : "اكتب الساعة"} showProblem={false} primaryTestId="move-time-save"
          review={{ rows: [], effects: [{ label: "ساعة الحركة", before: moveTimeText(row.moved_at), after: time }] }}>
          <ShellField label="الساعة" required htmlFor="move-time-input">
            <Input id="move-time-input" type="time" value={time} onChange={(e) => setTime(e.target.value)} className="h-11" data-testid="move-time-input" />
          </ShellField>
          {time && moveTimeText(row.moved_at) && (
            <EffectBox><EffectLine label="الساعة" before={moveTimeText(row.moved_at)} after={time} /></EffectBox>
          )}
        </FormShell>
      )}
    </>
  );
}
