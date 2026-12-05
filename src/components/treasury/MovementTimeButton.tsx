import { useState } from "react";
import { Clock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>تعديل ساعة الحركة {row.number ?? ""}</DialogTitle></DialogHeader>
          <div className="space-y-3 text-sm">
            <p className="text-xs leading-5 text-muted-foreground">
              تبقى الحركة في يومها <b>{formatDate(row.transaction_date)}</b> — تتغير الساعة فقط (الآن {moveTimeText(row.moved_at) || "—"}).
              تنتقل معها العمولة والطرف الآخر من التحويل. لا تتغير الأموال ولا الدفاتر، يتغير فقط ترتيب الحركة ورصيد الوعاء في تلك الساعة.
            </p>
            <div><Label>الساعة</Label><Input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="mt-1.5" data-testid="move-time-input" /></div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>رجوع</Button>
            <Button onClick={save} disabled={busy} data-testid="move-time-save">{busy ? "..." : "حفظ الساعة"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
