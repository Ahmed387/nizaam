import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { toast } from "sonner";
import { cairoTodayDay } from "@/lib/cairoDate";
import { fetchBranchOpenShift, type OpenShiftInfo } from "@/lib/shiftClosingDiff";
import { backdateTexts, isOldDay, setBackdateDrawer, setBackdateState } from "@/lib/backdateDrawer";

/**
 * «الفلوس دي دخلت / طلعت من الدرج دلوقتي؟» (0381, owner (ب) 2026-12-13): on a CASH movement with an OLD date while HIS OWN
 * shift is open. The answer goes to the server at once (`set_backdate_drawer`, 10 minutes) and saving waits for it
 * (`backdateMissing`). A manager on somebody else's shift is asked «من الدرج؟» by `DrawerChoice` instead.
 */
export function BackdateDrawerQuestion({ branchId, date, direction, cashAmount }: { branchId?: string; date: string | null | undefined; direction: "in" | "out"; cashAmount: number }) {
  const params = useParams();
  const branch = branchId ?? params.id ?? "";
  const [shift, setShift] = useState<OpenShiftInfo | null>(null);
  const [choice, setChoice] = useState<boolean | null>(null);
  const show = !!branch && !!shift?.mine && cashAmount > 0 && isOldDay(date, cairoTodayDay());

  useEffect(() => {
    if (!branch) return;
    let live = true;
    setBackdateDrawer(branch, null).catch(() => undefined);
    fetchBranchOpenShift(branch).then((s) => { if (live) setShift(s); }).catch(() => undefined);
    return () => { live = false; setBackdateState(false, null); setBackdateDrawer(branch, null).catch(() => undefined); };
  }, [branch]);

  // a new day asks again
  useEffect(() => { setChoice(null); }, [date]);
  useEffect(() => {
    setBackdateState(show, show ? choice : null);
    if (!show && branch) setBackdateDrawer(branch, null).catch(() => undefined);
  }, [show, choice, branch]);

  if (!show || !date) return null;
  const t = backdateTexts(direction, cashAmount, date);
  const pick = async (v: boolean) => {
    setChoice(v);
    try { await setBackdateDrawer(branch, v); } catch (e: any) { setChoice(null); toast.error(e?.message ?? "تعذّر حفظ الاختيار"); }
  };
  const opt = (v: boolean, main: string, hint: string, id: string) => (
    <label className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 text-sm ${choice === v ? "border-primary bg-primary/5" : "border-border"}`}>
      <input type="radio" name="backdate-drawer" className="mt-1" checked={choice === v} onChange={() => pick(v)} data-testid={id} />
      <span><span className="font-semibold">{main}</span><span className="block text-xs text-muted-foreground">{hint}</span></span>
    </label>
  );
  return (
    <div className="space-y-2 rounded-lg border border-warning/50 bg-warning/5 p-3" role="radiogroup" aria-label={t.q} data-testid="backdate-drawer">
      <div className="text-sm font-bold">⚠️ {t.q}</div>
      <div className="text-xs text-muted-foreground">ورديتك مفتوحة في هذا الفرع.</div>
      {opt(true, t.yes, t.yesHint, "backdate-yes")}
      {opt(false, t.no, t.noHint, "backdate-no")}
      {choice === null && <div className="text-xs font-semibold text-warning">اختر قبل الحفظ.</div>}
    </div>
  );
}
