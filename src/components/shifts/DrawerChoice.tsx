import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { toast } from "sonner";
import { fetchBranchOpenShift, type OpenShiftInfo } from "@/lib/shiftClosingDiff";
import { setDrawerIntent } from "@/lib/shiftDrawer";

/**
 * «من درج الوردية ولا من خارجه؟» (0368, owner 2026-12-11 «يسألني كل مرة»): shown on a CASH movement when another
 * person's shift is open in this branch. The answer is sent to the server before the save (`set_drawer_intent`,
 * kept 15 minutes); no answer = outside the drawer, so the cashier's count never pays for money he did not hold.
 */
export function DrawerChoice({ branchId, direction, method }: { branchId?: string; direction: "in" | "out" | "none" | "both"; method: string }) {
  const params = useParams();
  const branch = branchId ?? params.id ?? "";
  const [shift, setShift] = useState<OpenShiftInfo | null>(null);
  const [choice, setChoice] = useState<boolean | null>(null);

  useEffect(() => {
    if (!branch) return;
    let live = true;
    setDrawerIntent(branch, null).catch(() => undefined);
    fetchBranchOpenShift(branch).then((s) => { if (live) setShift(s && !s.mine ? s : null); }).catch(() => undefined);
    return () => { live = false; };
  }, [branch]);

  if (!branch || !shift || method !== "cash" || direction === "both" || direction === "none") return null;

  const pick = async (v: boolean) => {
    setChoice(v);
    try { await setDrawerIntent(branch, v); } catch (e: any) { setChoice(null); toast.error(e?.message ?? "تعذّر حفظ الاختيار"); }
  };
  const q = direction === "out" ? "هل يُصرف هذا المبلغ من درج الوردية؟" : "هل يدخل هذا المبلغ درج الوردية؟";
  return (
    <div className="rounded-lg border border-warning/40 bg-warning/5 p-3 space-y-2" data-testid="drawer-choice" role="radiogroup" aria-label={q}>
      <div className="text-sm font-semibold">{q}</div>
      <div className="text-xs text-muted-foreground">وردية {shift.cashier_name ?? "أمين الصندوق"} مفتوحة في هذا الفرع.</div>
      <label className="flex items-center gap-2 text-sm cursor-pointer">
        <input type="radio" name="drawer-choice" checked={choice === true} onChange={() => pick(true)} data-testid="drawer-in" />
        {direction === "out" ? "نعم، من الدرج — يُخصم من وردية أمين الصندوق" : "نعم، يدخل الدرج — يُضاف إلى وردية أمين الصندوق"}
      </label>
      <label className="flex items-center gap-2 text-sm cursor-pointer">
        <input type="radio" name="drawer-choice" checked={choice === false} onChange={() => pick(false)} data-testid="drawer-out" />
        {direction === "out" ? "لا، من خارج الدرج — لا يمس الوردية" : "لا، يبقى معي — لا يمس الوردية"}
      </label>
      {choice === null && <div className="text-[11px] text-muted-foreground">إذا لم تختر: يُسجَّل خارج الدرج.</div>}
    </div>
  );
}
