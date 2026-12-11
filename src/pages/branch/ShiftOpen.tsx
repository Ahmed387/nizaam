import { useEffect, useRef, useState, type ReactNode } from "react";
import { useUnsavedChanges, useDirtySnapshot } from "@/hooks/useUnsavedChanges";
import { useNavigate, useParams, useLocation } from "react-router-dom";
import { BranchLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { Loader2, DoorOpen, ShoppingCart, AlertTriangle, Users, Wallet } from "lucide-react";
import { toast } from "sonner";
import { getOpenShift, openShiftSecure, isMissingAttendanceError, fetchExpectedOpeningCash, fetchCurrentSchedule, ShiftSchedule } from "@/lib/shifts";
import { formatEGP, formatDateTime } from "@/lib/format";
import { useAuth } from "@/contexts/AuthContext";
import { fetchClosures, fetchSchedules, offDayReason } from "@/lib/branchSchedule";
import { ShiftDiffPanel } from "@/components/shifts/ShiftDiffPanel";
import { AmountField, ShellField, EffectBox, EffectLine, ShellChips } from "@/components/forms/FormShell";
import { rememberOpen } from "@/lib/shiftGate";
import { REASONS, openingDiff, hasDiff, diffWord, type OpeningReason } from "@/lib/shiftOpeningDiff";
import { fetchBranchOpenShift, fetchClosingDiff, isShiftTakenError, openFormProblem, takeoverShift, type OpenShiftInfo } from "@/lib/shiftClosingDiff";
import { ShiftPendingCard } from "@/components/shifts/ShiftPendingCard";
import { ShiftDaySummaryCard } from "@/components/shifts/ShiftDaySummaryCard";
import { ShiftCashLedger } from "@/components/shifts/ShiftCashLedger";
import { autoCloseWhy, collectDevice, fetchLastUncounted, reportShiftDevice, settleUncounted, type DeviceInfo, type UncountedShift } from "@/lib/shiftWatch";
import { blindResultText, blindStep, fetchShiftCountView, shiftCountCheck } from "@/lib/shiftBlind";

/**
 * «فتح الوردية» (0342, owner 2026-12-09): ONE screen, ONE button that also records attendance.
 * - the count is prefilled with what the system expects — the cashier who acknowledges it is responsible for it;
 * - a difference opens anyway: he says why, the owner is told and decides;
 * - a day off does not stop him: the owner gets a notification (+ Telegram when the plan has it);
 * - one open shift per drawer: a colleague's open shift is TAKEN OVER with one count (his closes on it, the
 *   difference waits for the owner, mine opens with no difference).
 */
export default function ShiftOpen() {
  const { id: branchId = "" } = useParams();
  const nav = useNavigate();
  const loc = useLocation();
  const { user } = useAuth();
  const returnTo = (loc.state as any)?.returnTo as string | undefined;

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [existing, setExisting] = useState<any>(null);
  const [other, setOther] = useState<OpenShiftInfo | null>(null);
  const [offReason, setOffReason] = useState<string | null>(null);
  const [expectedCash, setExpectedCash] = useState(0);
  const [shiftSchedule, setShiftSchedule] = useState<ShiftSchedule | null>(null);
  // 0368 (owner 2026-12-11): the count is ALWAYS typed — never prefilled, never negative
  const [counted, setCounted] = useState("");
  const [notes, setNotes] = useState("");
  const [reason, setReason] = useState<OpeningReason | null>(null);
  const [reasonNote, setReasonNote] = useState("");
  // 0345 «إخفاء المتوقع عن الكاشير»: the expected drawer is not shown; a mismatch asks to count again
  const [blind, setBlind] = useState(false);
  const [prevMismatch, setPrevMismatch] = useState<number | null>(null);
  // 0369: the last shift closed «بدون عدّ» — this count closes it; device + location collected while he counts
  const [unc, setUnc] = useState<UncountedShift | null>(null);
  const device = useRef<Promise<DeviceInfo> | null>(null);
  // 0370 (owner «نفذ» 2026-12-11): his own shift closed «بدون عدّ» — «فاكر» (he types what the drawer held) / «مش فاكر»
  const [recall, setRecall] = useState<"yes" | "no" | null>(null);
  const [recallAmount, setRecallAmount] = useState("");
  const [recallBusy, setRecallBusy] = useState(false);
  const saveRecall = async () => {
    if (!unc) return;
    if (recallAmount.trim() === "" || Number(recallAmount) < 0) return toast.error("اكتب المبلغ الذي كان في الدرج — لا يُقبل رقم سالب");
    setRecallBusy(true);
    try {
      const res = await settleUncounted(unc.id, Number(recallAmount));
      toast[res.state === "open" ? "warning" : "success"](res.state === "open"
        ? `أُغلقت ورديتك السابقة على ${formatEGP(Number(recallAmount))} — ${res.variance < 0 ? "عجز" : "زيادة"} ${formatEGP(Math.abs(res.variance))} وصل للمالك ليقرر`
        : "أُغلقت ورديتك السابقة بلا فرق", { duration: 8000 });
      setExpectedCash(Number(await fetchExpectedOpeningCash(branchId).catch(() => 0)));
      setUnc(null); setRecall(null);
    } catch (e: any) { toast.error(e?.message ?? "تعذّر التسجيل"); } finally { setRecallBusy(false); }
  };
  const shiftDirty = useDirtySnapshot({ counted, notes, reason, reasonNote }, !loading);
  const { markClean } = useUnsavedChanges(shiftDirty, "لم يتم فتح الوردية بعد. هل تريد المغادرة وفقدان ما أدخلته؟");

  const loadOther = async () => {
    const o = await fetchBranchOpenShift(branchId).catch(() => null);
    if (o && !o.mine) { setOther(o); setCounted(""); setPrevMismatch(null); return true; }
    return false;
  };

  useEffect(() => {
    if (!branchId) return;
    (async () => {
      try {
        const [s, scheds, closures, exp, cur, o, view, u] = await Promise.all([
          getOpenShift(branchId),
          fetchSchedules(),
          fetchClosures(branchId),
          fetchExpectedOpeningCash(branchId).catch(() => 0),
          fetchCurrentSchedule(branchId).catch(() => null),
          fetchBranchOpenShift(branchId).catch(() => null),
          fetchShiftCountView(branchId).catch(() => ({ blind: false })),
          fetchLastUncounted(branchId).catch(() => null),
        ]);
        setUnc(u);
        if (!s) device.current = collectDevice();
        setBlind(view.blind);
        setExisting(s);
        setOffReason(offDayReason(scheds[branchId], closures));
        setExpectedCash(Number(exp ?? 0));
        setShiftSchedule(cur);
        setCounted("");
        if (o && !o.mine) setOther(o);
      } catch (e: any) {
        toast.error(e.message ?? "خطأ في قراءة الوردية");
      } finally {
        setLoading(false);
      }
    })();
  }, [branchId, user?.id]);

  const base = other ? Number(other.expected ?? 0) : expectedCash;
  // blind: the screen does not know the difference; after a mismatch the reason is asked
  const diff = blind ? (prevMismatch !== null ? 1 : 0) : counted.trim() === "" ? 0 : openingDiff(Number(counted), base);
  // a difference against a shift closed «بدون عدّ» is booked on THAT shift: no reason asked here
  const problem = unc?.mine && !other && recall !== "no"
    ? (recall === "yes" ? "سجّل أولًا ما كان في الدرج عند القفل" : "أجب أولًا: هل تتذكر ما كان في الدرج؟")
    : openFormProblem({ counted, diff, reason: other || unc ? "takeover" : reason });

  /** blind: ask the server; false = stop here (count again) */
  const blindPass = async (kind: "open" | "takeover"): Promise<{ ok: boolean; matched: boolean }> => {
    if (!blind) return { ok: true, matched: !hasDiff(diff) };
    const n = Number(counted);
    const match = await shiftCountCheck(kind, branchId, null, n);
    const d = blindStep(n, match, prevMismatch);
    if (d.go === false) { setPrevMismatch(d.first); toast.warning(d.message, { duration: 6000 }); return { ok: false, matched: false }; }
    return { ok: true, matched: match };
  };

  const done = (msg: string, warn = false, shiftId?: string) => {
    if (shiftId) void reportShiftDevice(shiftId, "open", device.current ?? undefined);
    markClean();
    if (user) rememberOpen(user.id, branchId, true);
    warn ? toast.warning(msg, { duration: 9000 }) : toast.success(msg);
    nav(returnTo || `/branch/${branchId}/sales/new`, { replace: true });
  };

  const open = async () => {
    if (problem) return toast.error(problem);
    setBusy(true);
    try {
      const pass = await blindPass("open");
      if (!pass.ok) return;
      const withReason = unc ? false : blind ? !pass.matched : hasDiff(diff);
      const row = await openShiftSecure(branchId, Number(counted), notes.trim() || undefined, true, withReason ? reason : null, reasonNote.trim() || null);
      const blindLine = blind ? blindResultText((row as any).expected_opening_cash, Number(counted)) : null;
      if (unc && hasDiff(diff) && !blind) done(`تم فتح الوردية. ${diffWord(diff)} ${formatEGP(Math.abs(diff))} سُجِّل على الوردية المقفولة تلقائيًا وينتظر قرار المالك`, true, row.id);
      else if (blindLine) done(`تم فتح الوردية. ${blindLine}`, true, row.id);
      else if (row.opening_diff_state === "open") done(`تم فتح الوردية وإبلاغ المالك بـ${diffWord(diff)} ${formatEGP(Math.abs(diff))}`, true, row.id);
      else done("تم تسجيل حضورك واستلام العهدة وفتح الوردية", false, row.id);
    } catch (e: any) {
      if (isShiftTakenError(e) && (await loadOther())) toast.error("زميلك ما زال فاتح وردية في هذا الدرج — استلمها منه بعدّ الدرج");
      else if (isMissingAttendanceError(e)) toast.error("لا يمكن تسجيل حضورك تلقائياً — راجع شاشة الحضور");
      else toast.error(e.message ?? "فشل فتح الوردية");
    } finally { setBusy(false); }
  };

  const takeover = async () => {
    if (!other || problem) return toast.error(problem ?? "");
    setBusy(true);
    try {
      const pass = await blindPass("takeover");
      if (!pass.ok) return;
      const taken = await takeoverShift(branchId, Number(counted), notes.trim() || null);
      void reportShiftDevice((taken as any)?.id, "open", device.current ?? undefined);
      if (blind) {
        const old = await fetchClosingDiff(other.id).catch(() => null);
        const line = blindResultText(old?.expected, Number(counted));
        return done(line ? `استلمت الوردية. ${line}` : "استلمت الوردية وفتحت ورديتك", !!line);
      }
      done(hasDiff(diff)
        ? `استلمت الوردية. ${diffWord(diff)} ${formatEGP(Math.abs(diff))} سُجِّل على وردية ${other.cashier_name ?? "زميلك"} وينتظر قرار المالك`
        : "استلمت الوردية وفتحت ورديتك", hasDiff(diff));
    } catch (e: any) { toast.error(e.message ?? "فشل استلام الوردية"); } finally { setBusy(false); }
  };

  if (loading) {
    return <BranchLayout><div className="flex justify-center p-10"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div></BranchLayout>;
  }

  if (existing) {
    return (
      <BranchLayout>
        <PageHeader title="وردية أمين الصندوق" subtitle="لديك وردية مفتوحة بالفعل" />
        <Card className="p-6 max-w-2xl mx-auto space-y-4">
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div><div className="text-muted-foreground">تاريخ الفتح</div><div className="font-semibold">{new Date(existing.opened_at).toLocaleString("ar-EG")}</div></div>
            <div><div className="text-muted-foreground">الرصيد الافتتاحي</div><div className="font-semibold">{formatEGP(existing.opening_cash)}</div></div>
          </div>
          {(existing.opening_diff_state === "open" || existing.opening_diff_state === "fixed" || existing.opening_diff_state === "settled") && (
            <ShiftDiffPanel shiftId={existing.id} />
          )}
          <div className="flex gap-2">
            <Button className="flex-1" onClick={() => nav(`/branch/${branchId}/sales/new`)}>
              <ShoppingCart className="w-4 h-4 me-2" />بدء البيع
            </Button>
            <Button variant="outline" onClick={() => nav(`/branch/${branchId}/shifts/close`)}>إغلاق الوردية</Button>
          </div>
        </Card>
      </BranchLayout>
    );
  }

  const offDay = offReason && (
    <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 flex items-start gap-2" data-testid="shift-offday">
      <AlertTriangle className="w-5 h-5 text-warning shrink-0 mt-0.5" />
      <div className="text-sm">
        <div className="font-bold">اليوم إجازة للفرع — {offReason}</div>
        <div className="text-muted-foreground">يمكنك فتح الوردية، وسيصل إشعار للمالك بأنك فتحت في يوم إجازة.</div>
      </div>
    </div>
  );

  const diffLine = blind ? (
    <div className="rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground" data-testid="shift-blind-note">
      عدّ الدرج واكتب المبلغ الموجود فعلاً. إذا اختلف عن المسجّل سيُطلب منك العدّ مرة أخرى.
      {prevMismatch !== null && <div className="mt-1 font-bold text-destructive" data-testid="shift-recount">المبلغ غير مطابق — عدّ الدرج مرة أخرى. إذا تأكدت اكتب نفس الرقم واضغط الزر.</div>}
    </div>
  ) : (
    <EffectBox testId="shift-effect" note={other
      ? "ورديته تُقفل على ما عددته، وأي فرق يُسجَّل على ورديته وينتظر قرار المالك. ورديتك تبدأ بلا فرق."
      : unc ? (hasDiff(diff) ? "الفرق يُسجَّل على الوردية المقفولة تلقائيًا وينتظر قرار المالك. ورديتك تبدأ بلا فرق." : "العهدة مطابقة — تُقفل الوردية السابقة بلا فرق وتُفتح ورديتك.")
      : hasDiff(diff) ? "تُفتح الوردية والبيع مستمر. يصل إشعار للمالك، والفرق ينتظر قراره." : "العهدة مطابقة — تُفتح الوردية ويُسجَّل حضورك."}>
      <EffectLine label="المتوقع في الدرج" before={formatEGP(base)} warn={base < 0} />
      <EffectLine label="عددت" before={formatEGP(Number(counted) || 0)} />
      <EffectLine label="الفرق" before={hasDiff(diff) ? `${diffWord(diff)} ${formatEGP(Math.abs(diff))}` : "لا يوجد"} warn={hasDiff(diff)} />
    </EffectBox>
  );

  return (
    <BranchLayout>
      <PageHeader title={other ? "استلام وردية زميلك" : "فتح وردية جديدة"} subtitle={other ? "عدّ الدرج مرة واحدة: تُقفل ورديته وتُفتح ورديتك" : "عدّ الدرج وأقر باستلام العهدة — تُفتح الوردية ويُسجَّل حضورك"} />
      <Card className="max-w-xl mx-auto overflow-hidden p-0" data-testid={other ? "shift-takeover" : "shift-open-form"}>
        <Band icon={other ? <Users className="w-5 h-5" /> : <Wallet className="w-5 h-5" />} tone={other ? "warning" : "primary"}
          title={other ? `وردية ${other.cashier_name ?? "زميلك"} ما زالت مفتوحة` : "إقرار استلام العهدة"}
          line={other ? `فُتحت ${formatDateTime(other.opened_at)} — درج واحد = وردية واحدة` : "اكتب المبلغ الموجود في الدرج فعلياً"}>
          <ShellChips items={[
            ...(blind ? [] : [{ label: "المتوقع في الدرج", value: formatEGP(base), testId: "chip-expected" }]),
            ...(shiftSchedule && !other ? [{ label: "الوردية المجدولة", value: `${shiftSchedule.shift_name} (${String(shiftSchedule.start_time).slice(0, 5)} — ${String(shiftSchedule.end_time).slice(0, 5)})` }] : []),
          ]} />
        </Band>
        <div className="px-6 py-5 space-y-5">
          {offDay}
          {unc && !other && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 space-y-2" data-testid="shift-uncounted">
              <div className="font-bold text-sm text-destructive">
                {unc.mine ? "ورديتك السابقة أُغلقت تلقائيًا بدون عدّ" : `وردية ${unc.cashier_name ?? "أمين الصندوق"} السابقة أُغلقت تلقائيًا بدون عدّ`}
              </div>
              <div className="text-xs text-muted-foreground">
                السبب: {autoCloseWhy(unc.reason)}. عدّك الآن يُقفلها: أي فرق بين ما عددته والمتوقع يُسجَّل على تلك الوردية وينتظر قرار المالك، وورديتك تبدأ بلا فرق.
              </div>
              {unc.mine && (
                <div className="rounded-md border bg-background p-3 space-y-2" data-testid="shift-recall">
                  <div className="text-sm font-semibold">كم كان في الدرج عند إغلاق ورديتك؟</div>
                  <div className="flex flex-wrap gap-4 text-sm" role="radiogroup" aria-label="هل تتذكر ما كان في الدرج؟">
                    <label className="flex items-center gap-2 cursor-pointer"><input type="radio" name="recall" checked={recall === "yes"} onChange={() => setRecall("yes")} data-testid="recall-yes" />أتذكر المبلغ</label>
                    <label className="flex items-center gap-2 cursor-pointer"><input type="radio" name="recall" checked={recall === "no"} onChange={() => setRecall("no")} data-testid="recall-no" />لا أتذكر — سأعدّ الدرج الآن</label>
                  </div>
                  {recall === "yes" && (
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="flex-1 min-w-[180px]"><AmountField id="recall-amount" label="المبلغ الذي كان في الدرج" value={recallAmount} onChange={setRecallAmount} testId="recall-amount" /></div>
                      <Button type="button" onClick={saveRecall} disabled={recallBusy} className="h-11" data-testid="recall-save">{recallBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : "سجّل وأغلق الوردية السابقة"}</Button>
                    </div>
                  )}
                  <div className="text-[11px] text-muted-foreground">
                    {recall === "yes" ? "يُغلق ورديتك السابقة على هذا المبلغ، وأي فرق عن المتوقع يصل للمالك. بعدها تعدّ الدرج الآن لتفتح ورديتك."
                      : recall === "no" ? "عدّك الآن يُغلق ورديتك السابقة، وأي فرق يُسجَّل عليها ويصل للمالك. ورديتك الجديدة تبدأ بلا فرق."
                      : "اختر أحد الاختيارين."}
                  </div>
                </div>
              )}
              {unc.mine && (
                <details className="rounded-md border bg-background p-2" open data-testid="shift-uncounted-review">
                  <summary className="cursor-pointer text-sm font-semibold">راجع ما حدث في ورديتك السابقة</summary>
                  <div className="mt-2 space-y-3"><ShiftDaySummaryCard shiftId={unc.id} /><ShiftCashLedger shiftId={unc.id} compact /></div>
                </details>
              )}
            </div>
          )}
          <ShiftPendingCard branchId={branchId} />
          <AmountField id="shift-counted" label="المبلغ الموجود في الدرج فعلياً" value={counted} onChange={setCounted} testId="shift-counted" autoFocus required
            hint="عدّ الدرج واكتب ما فيه فعلًا — لا يُقبل رقم سالب. من يُقر بالمبلغ مسؤول عنه." />
          {diffLine}
          {!blind && base < 0 && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive" data-testid="shift-negative-expected">
              المتوقع في الدرج بالسالب ({formatEGP(base)}) — أي أنه سُجِّل صرف من الدرج أكثر مما كان فيه. اكتب ما في الدرج فعلًا، والفرق يصل للمالك ليراجعه.
            </div>
          )}
          {!other && !unc && (blind ? prevMismatch !== null : hasDiff(diff)) && (
            <ShellField label={blind ? "إذا تأكدت من المبلغ — ما سبب الاختلاف؟" : `يوجد ${diffWord(diff)} ${formatEGP(Math.abs(diff))} — ما السبب؟`} required>
              <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 space-y-2" role="radiogroup" aria-label="سبب الفرق">
                {REASONS.map((r) => (
                  <label key={r.value} className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="radio" name="reason" checked={reason === r.value} onChange={() => setReason(r.value)} />{r.label}
                  </label>
                ))}
                <Textarea rows={2} placeholder="تفاصيل (اختياري)" value={reasonNote} onChange={(e) => setReasonNote(e.target.value)} aria-label="تفاصيل السبب" />
              </div>
            </ShellField>
          )}
          <ShellField label="ملاحظات (اختياري)" htmlFor="shift-notes">
            <Textarea id="shift-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </ShellField>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t px-6 py-3">
          <Button onClick={other ? takeover : open} disabled={busy} className={`h-11 px-6 ${problem ? "opacity-60" : ""}`} data-testid={other ? "takeover-btn" : "shift-open-btn"}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : (<><DoorOpen className="w-4 h-4 me-2" />{other ? "استلم الوردية وافتح ورديتي" : "أقر باستلام العهدة وافتح الوردية"}</>)}
          </Button>
          {problem && <span className="text-xs text-muted-foreground mr-auto" data-testid="shell-problem">{problem}</span>}
        </div>
      </Card>
    </BranchLayout>
  );
}

function Band({ icon, tone, title, line, children }: { icon: ReactNode; tone: "primary" | "warning"; title: string; line: string; children?: ReactNode }) {
  return (
    <div className={`px-6 pt-6 pb-4 border-b ${tone === "warning" ? "bg-warning/5" : "bg-primary/5"}`}>
      <div className="flex items-start gap-3">
        <div className={`shrink-0 rounded-full p-2.5 ${tone === "warning" ? "bg-warning/15 text-warning" : "bg-primary/15 text-primary"}`}>{icon}</div>
        <div className="min-w-0">
          <div className="text-lg font-semibold">{title}</div>
          <div className="text-sm text-muted-foreground mt-0.5">{line}</div>
        </div>
      </div>
      {children}
    </div>
  );
}
