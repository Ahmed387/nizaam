import { useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { cancelShiftDiff } from "@/lib/shiftBlind";

/** 0345: the owner cancels a shift difference — no till row, no entry, nothing in the employee file. Two clicks.
 *  0374: at the opening it means «كتب الرقم خطأ» — the drawer stays on the system number. */
export function CancelDiffButton({ shiftId, moment, onDone }: { shiftId: string; moment: "opening" | "closing"; onDone: () => void }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!sure) { setSure(true); return; }
    setBusy(true);
    try {
      await cancelShiftDiff(shiftId, moment, moment === "opening" ? "كتب الرقم خطأ" : undefined);
      toast.success(moment === "opening" ? "سُجِّل أن الرقم كُتب خطأ — الدرج على رقم النظام، ولم تتحرك أي أموال" : "أُلغي الفرق — لم تتحرك أي أموال");
      onDone();
    }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); setSure(false); }
  };
  return (
    <Button size="sm" variant="outline" disabled={busy} onClick={go} data-testid={`cancel-diff-${moment}`}
      className={sure ? "border-destructive text-destructive" : ""}>
      {moment === "opening" ? (sure ? "تأكيد: الدرج يبقى على رقم النظام" : "كتب الرقم خطأ") : (sure ? "تأكيد الإلغاء بدون أثر" : "إلغاء الفرق")}
    </Button>
  );
}
