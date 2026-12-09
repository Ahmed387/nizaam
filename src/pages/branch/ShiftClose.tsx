import { useEffect, useState } from "react";
import { useUnsavedChanges, useDirtySnapshot } from "@/hooks/useUnsavedChanges";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { rememberOpen } from "@/lib/shiftGate";
import { useAuth } from "@/contexts/AuthContext";
import { BranchLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { Loader2, DoorClosed, CheckCircle2, AlertTriangle, HandCoins } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fetchShiftExpectedCash } from "@/lib/shiftClosingDiff";
import { blindResultText, blindStep, fetchShiftCountView, shiftCountCheck } from "@/lib/shiftBlind";
import { ShiftDaySummaryCard } from "@/components/shifts/ShiftDaySummaryCard";
import { getOpenShift, closeShift, shiftCashSales, shiftPaymentBreakdown, fetchShiftHandovers, fetchHandoverManagers, recordMidShiftHandover, CashierShift, ShiftPaymentLine, ShiftHandover, HandoverManager } from "@/lib/shifts";
import { PAYMENT_METHOD_LABELS } from "@/lib/paymentMethods";
import { formatEGP } from "@/lib/format";

const PREPAID_METHODS = ["credit_balance", "credit_applied"];

export default function ShiftClose() {
  const { id: branchId = "" } = useParams();
  const nav = useNavigate();
  // ?shift=<id> (owner 2026-11-15 «ضيف»): the owner / an admin closes ANOTHER cashier's open shift from «سجل الورديات»;
  // close_cashier_shift allows the shift's cashier or an admin. Without it: the user's own open shift, as before.
  const [sp] = useSearchParams();
  const otherShiftId = sp.get("shift");
  // «قفل الوردية وخروج» (0352, owner 2026-12-09): ?logout=1 → the day summary first, then the count, then close + sign out
  const logout = sp.get("logout") === "1" && !otherShiftId;
  const [step, setStep] = useState<"summary" | "count">(logout ? "summary" : "count");
  const { isAdmin, user, signOut } = useAuth();
  const [cashierName, setCashierName] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [shift, setShift] = useState<CashierShift | null>(null);
  const [serverExpected, setServerExpected] = useState<number | null>(null);
  const [cashSales, setCashSales] = useState<number>(0);
  const [breakdown, setBreakdown] = useState<ShiftPaymentLine[]>([]);
  const [handovers, setHandovers] = useState<ShiftHandover[]>([]);
  const [closingCash, setClosingCash] = useState<number>(0);
  // 0345 «إخفاء المتوقع عن الكاشير»: blind = the box starts empty, no expected / difference on screen
  const [blind, setBlind] = useState(false);
  const [typed, setTyped] = useState("");
  const [prevMismatch, setPrevMismatch] = useState<number | null>(null);
  const [notes, setNotes] = useState("");
  const [autoCheckout, setAutoCheckout] = useState(true);
  // «هل تريد مغادرة الصفحة؟» (owner 2026-12-05): only once something was typed over what the screen filled in
  const closeDirty = useDirtySnapshot({ closingCash, notes }, !loading);
  const { markClean } = useUnsavedChanges(closeDirty, "لم يتم إغلاق الوردية بعد. هل تريد المغادرة وفقدان ما أدخلته؟");
  // تسليم عهدة طارئ (الكاشير بنفسه)
  const [hoOpen, setHoOpen] = useState(false);
  const [hoManagers, setHoManagers] = useState<HandoverManager[]>([]);
  const [hoManagerId, setHoManagerId] = useState("");
  const [hoAmount, setHoAmount] = useState<number>(0);
  const [hoNotes, setHoNotes] = useState("");
  const [hoBusy, setHoBusy] = useState(false);

  const openHandover = async () => {
    setHoAmount(Number(closingCash) || 0);
    setHoNotes("");
    setHoOpen(true);
    try {
      const list = await fetchHandoverManagers(branchId);
      setHoManagers(list.filter((m) => m.id !== shift?.cashier_id));
    } catch (e: any) { toast.error(e.message ?? "تعذر تحميل قائمة المستلمين"); }
  };

  const submitHandover = async () => {
    if (!shift) return;
    if (!hoManagerId) { toast.error("اختر مدير الفرع المستلم للعهدة"); return; }
    setHoBusy(true);
    try {
      await recordMidShiftHandover(shift.id, Number(hoAmount) || 0, hoNotes || undefined, hoManagerId);
      toast.success("تم تسجيل تسليم العهدة وإخطار المدير والأونر");
      setHoOpen(false);
      setHandovers(await fetchShiftHandovers(shift.id).catch(() => []));
    } catch (e: any) {
      toast.error(e.message ?? "فشل تسجيل التسليم");
    } finally { setHoBusy(false); }
  };




  useEffect(() => {
    if (!branchId) return;
    (async () => {
      try {
        let s: CashierShift | null = null;
        if (otherShiftId) {
          if (!isAdmin) { toast.error("إغلاق وردية حد آخر للمالك أو المدير فقط"); nav("/admin/shifts", { replace: true }); return; }
          const { data, error } = await supabase.from("cashier_shifts" as any).select("*").eq("id", otherShiftId).maybeSingle();
          if (error) throw error;
          const row = data as any;
          if (!row || row.status !== "open" || row.branch_id !== branchId) {
            toast.error("هذه الوردية غير مفتوحة");
            nav("/admin/shifts", { replace: true });
            return;
          }
          s = row as CashierShift;
          const { data: prof } = await supabase.from("profiles").select("name").eq("id", row.cashier_id).maybeSingle();
          setCashierName((prof as any)?.name ?? null);
        } else {
          s = await getOpenShift(branchId);
        }
        if (!s) {
          toast.error("لا توجد وردية مفتوحة لك في هذا الفرع");
          nav(`/branch/${branchId}/shifts/open`, { replace: true });
          return;
        }
        setShift(s);
        const [sales, lines, hos, exp, view] = await Promise.all([
          shiftCashSales(s.id),
          shiftPaymentBreakdown(s.id),
          fetchShiftHandovers(s.id).catch(() => []),
          fetchShiftExpectedCash(s.id).catch(() => null),
          otherShiftId ? Promise.resolve({ blind: false }) : fetchShiftCountView(branchId).catch(() => ({ blind: false })),
        ]);
        setBlind(view.blind);
        setCashSales(sales);
        setBreakdown(lines);
        setHandovers(hos);
        // 0343: the same «المتوقع» the server uses for the variance (opening + every cash movement of the shift)
        const e = exp ?? Number(s.opening_cash) + sales;
        setServerExpected(e);
        setClosingCash(e);
      } catch (e: any) {
        toast.error(e.message ?? "خطأ");
      } finally {
        setLoading(false);
      }
    })();
  }, [branchId, nav, otherShiftId, isAdmin]);

  const expected = shift ? (serverExpected ?? Number(shift.opening_cash) + cashSales) : 0;
  const variance = Number(closingCash) - expected;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shift) return;
    if (blind && !typed.trim()) return toast.error("اكتب المبلغ الذي عددته في الدرج");
    setBusy(true);
    try {
      if (blind) {
        const n = Number(typed);
        const d = blindStep(n, await shiftCountCheck("close", branchId, shift.id, n), prevMismatch);
        if (d.go === false) { setPrevMismatch(d.first); toast.warning(d.message, { duration: 6000 }); return; }
      }
      const amount = blind ? Number(typed) : Number(closingCash) || 0;
      const closed = await closeShift(shift.id, amount, notes || undefined, autoCheckout);
      markClean();
      if (!otherShiftId && user) rememberOpen(user.id, branchId, false);   // «الوردية قبل أي حاجة»: the next page asks again
      const v = Number(closed.variance ?? 0);
      const blindLine = blind ? blindResultText((closed as any).expected_cash, amount) : null;
      if (blindLine) toast.warning(`تم إغلاق الوردية. ${blindLine}`, { duration: 9000 });
      else if (blind) toast.success("تم إغلاق الوردية — الصندوق مطابق");
      else if (Math.abs(v) < 0.01) toast.success("تم إغلاق الوردية — الصندوق مطابق");
      else if (v > 0) toast.warning(`تم إغلاق الوردية — زيادة ${formatEGP(v)} — وصلت للمالك وتنتظر قراره`);
      else toast.warning(`تم إغلاق الوردية — عجز ${formatEGP(Math.abs(v))} — وصل للمالك وينتظر قراره`);
      if (logout) { await signOut(); nav("/login", { replace: true }); return; }
      nav(otherShiftId ? "/admin/shifts" : `/branch/${branchId}/dashboard`, { replace: true });
    } catch (e: any) {
      toast.error(e.message ?? "فشل إغلاق الوردية");
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <BranchLayout><div className="flex justify-center p-10"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div></BranchLayout>;
  }
  if (!shift) return null;

  return (
    <BranchLayout>
      <PageHeader title={otherShiftId ? `إغلاق وردية ${cashierName ?? "أمين الصندوق"}` : logout ? (step === "summary" ? "قفل الوردية وخروج — ملخص اليوم" : "قفل الوردية وخروج — عدّ الدرج") : "إغلاق الوردية"}
        subtitle={otherShiftId ? "تغلق وردية كاشير آخر — اكتب النقد الفعلي الذي في الصندوق" : "عدّ النقد الفعلي في الصندوق قبل القفل"} />
      {step === "summary" ? (
        <Card className="p-6 max-w-2xl mx-auto space-y-5" data-testid="close-step-summary">
          <ShiftDaySummaryCard shiftId={shift.id} blind={blind} />
          <div className="flex flex-wrap gap-2 border-t pt-4">
            <Button className="h-11 flex-1" onClick={() => setStep("count")} data-testid="close-next-count">التالي: عدّ الدرج</Button>
            <Button variant="outline" className="h-11" onClick={() => nav(-1)}>رجوع</Button>
          </div>
        </Card>
      ) : (
      <Card className="p-6 max-w-2xl mx-auto space-y-5">
        {!logout && <details className="rounded-lg border p-3 text-sm"><summary className="cursor-pointer font-semibold">ملخص الوردية</summary><div className="mt-3"><ShiftDaySummaryCard shiftId={shift.id} blind={blind} /></div></details>}
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div><div className="text-muted-foreground">فُتحت في</div><div className="font-semibold">{new Date(shift.opened_at).toLocaleString("ar-EG")}</div></div>
          <div><div className="text-muted-foreground">الرصيد الافتتاحي</div><div className="font-semibold">{formatEGP(shift.opening_cash)}</div></div>
          <div><div className="text-muted-foreground">المبيعات النقدية خلال الوردية</div><div className="font-semibold">{formatEGP(cashSales)}</div></div>
          {!blind && <div><div className="text-muted-foreground">المتوقع في الصندوق</div><div className="font-bold text-primary text-lg">{formatEGP(expected)}</div></div>}
        </div>

        <div className="rounded-lg border border-border p-3">
          <div className="font-bold text-sm mb-2">تحصيل الوردية حسب وسيلة الدفع</div>
          {breakdown.length === 0 ? (
            <div className="text-xs text-muted-foreground">لا توجد تحصيلات في هذه الوردية حتى الآن</div>
          ) : (
            <div className="space-y-1.5">
              {breakdown.filter((b) => !PREPAID_METHODS.includes(b.payment_method)).map((b) => (
                <div key={b.payment_method} className="flex items-center justify-between text-sm">
                  <span>
                    {(PAYMENT_METHOD_LABELS as Record<string, string>)[b.payment_method] ?? b.payment_method}
                    <span className="text-muted-foreground text-xs"> ({b.payments_count} عملية)</span>
                  </span>
                  <span className="font-semibold">{formatEGP(b.total)}</span>
                </div>
              ))}
              <div className="flex items-center justify-between text-sm border-t pt-1.5 font-bold">
                <span>إجمالي المقبوض الفعلي</span>
                <span>{formatEGP(breakdown.filter((b) => !PREPAID_METHODS.includes(b.payment_method)).reduce((s, b) => s + b.total, 0))}</span>
              </div>
              {(() => {
                const onAccount = breakdown.filter((b) => PREPAID_METHODS.includes(b.payment_method)).reduce((s, b) => s + b.total, 0);
                return onAccount > 0 ? (
                  <div className="flex items-center justify-between text-sm rounded bg-muted/60 px-2 py-1" title="مبالغ خُصمت من الرصيد المسبق للعميل المودع لدى الإدارة، ولا تمثل نقدية داخل عهدة أمين الصندوق ولا تدخل في الإقفال">
                    <span>للعلم: من تحت حساب العميل <span className="text-[11px] text-muted-foreground">(ليست نقدية في الصندوق)</span></span>
                    <span className="font-semibold">{formatEGP(onAccount)}</span>
                  </div>
                ) : null;
              })()}
              <div className="text-[11px] text-muted-foreground pt-1">
يُحتسب النقد فقط في الصندوق — وتذهب بقية الوسائل إلى محفظتها الخاصة.
              </div>
            </div>
          )}
        </div>

        {handovers.length > 0 && (
          <div className="rounded-lg border border-warning/40 bg-warning/10 p-3">
            <div className="font-bold text-sm mb-2 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-warning" />
              تسليم عهدة طارئ أثناء الوردية
            </div>
            <div className="space-y-1.5">
              {handovers.map((h) => (
                <div key={h.id} className="text-xs flex flex-wrap items-center justify-between gap-2 border-b border-border/50 last:border-0 pb-1.5 last:pb-0">
                  <span>
                    أمين الصندوق <span className="font-semibold">{h.cashier_name ?? "—"}</span> سلّم لمدير الفرع{" "}
                    <span className="font-semibold">{h.manager_name ?? "—"}</span> في {new Date(h.occurred_at).toLocaleString("ar-EG")}
                    {h.notes ? ` — ${h.notes}` : ""}
                  </span>
                  <span className="font-bold">{formatEGP(h.amount)}</span>
                </div>
              ))}
              <div className="text-[11px] text-muted-foreground pt-1">
هذا التسليم إقرار عهدة داخلي — ليس مبيعات ولا مصروفاً، ولا يغيّر المتوقع في الصندوق.
              </div>
            </div>
          </div>
        )}

        {!otherShiftId && <div className="rounded-lg border border-border p-3 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-muted-foreground max-w-sm">
            ظرف طارئ ومضطر تمشي قبل نهاية الوردية؟ سلّم النقد لمدير الفرع وسجّل التسليم — الوردية ستبقى مفتوحة.
          </div>
          <Button type="button" variant="outline" size="sm" onClick={openHandover}>
            <HandCoins className="w-4 h-4 me-2" />تسليم عهدة طارئ
          </Button>
        </div>}


        <form onSubmit={submit} className="space-y-4 pt-2 border-t">
          <div>
            <Label>الرصيد الفعلي في الصندوق (جنيه)</Label>
            <Input
              type="number" min={0} step="0.01" required data-testid="close-counted"
              value={blind ? typed : closingCash}
              onChange={(e) => (blind ? setTyped(e.target.value) : setClosingCash(Number(e.target.value)))}
              className="mt-1.5 text-lg"
              autoFocus
            />
          </div>

          {blind ? (
            <div className="rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground" data-testid="close-blind-note">
              عدّ الدرج واكتب المبلغ الموجود فعلاً. إذا اختلف عن المسجّل سيُطلب منك العدّ مرة أخرى.
              {prevMismatch !== null && <div className="mt-1 font-bold text-destructive">المبلغ غير مطابق — عدّ الدرج مرة أخرى. إذا تأكدت اكتب نفس الرقم واضغط الزر.</div>}
            </div>
          ) : (<>
          <div className={`p-3 rounded-lg border font-semibold flex items-center gap-2 ${
            Math.abs(variance) < 0.01 ? "bg-success/10 border-success text-success"
              : variance > 0 ? "bg-warning/10 border-warning text-warning-foreground"
              : "bg-destructive/10 border-destructive text-destructive"
          }`}>
            {Math.abs(variance) < 0.01
              ? <><CheckCircle2 className="w-5 h-5" />مطابق تماماً</>
              : variance > 0
              ? <><AlertTriangle className="w-5 h-5" />زيادة: {formatEGP(variance)}</>
              : <><AlertTriangle className="w-5 h-5" />عجز: {formatEGP(Math.abs(variance))}</>}
          </div>
          {Math.abs(variance) >= 0.01 && (
            <div className="text-xs text-muted-foreground" data-testid="close-diff-note">
              الفرق يصل للمالك وينتظر قراره (على أمين الصندوق أو على الشركة) — لا يُسجَّل في ملف الموظف إلا بقرار المالك.
            </div>
          )}
          </>)}

          <div>
            <Label>ملاحظات (اختياري)</Label>
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-1.5" placeholder="سبب العجز/الزيادة إن وُجد" />
          </div>

          <label className="flex items-start gap-2 text-sm cursor-pointer rounded-lg border border-border p-3">
            <input type="checkbox" className="mt-1" checked={autoCheckout} onChange={(e) => setAutoCheckout(e.target.checked)} />
            <span>
              <span className="font-semibold">{otherShiftId ? "سجّل انصراف أمين الصندوق تلقائي بتوقيت إغلاق الوردية" : "سجّل انصرافي تلقائي بتوقيت إغلاق الوردية"}</span>
              <span className="block text-xs text-muted-foreground">إذا سجّلت انصرافك يدوياً اليوم فلن يتغير.</span>
            </span>
          </label>

          <Button type="submit" disabled={busy} className="w-full h-11">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : (<><DoorClosed className="w-4 h-4 me-2" />{logout ? "قفل الوردية وتسجيل الخروج" : "إغلاق الوردية"}</>)}
          </Button>
          {logout && <p className="text-center text-xs text-muted-foreground">بعد القفل يتم تسجيل خروجك من النظام.</p>}
        </form>
      </Card>
      )}

      <Dialog open={hoOpen} onOpenChange={(o) => !hoBusy && setHoOpen(o)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>تسليم عهدة طارئ أثناء الوردية</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>مدير الفرع المستلم</Label>
              <Select value={hoManagerId} onValueChange={setHoManagerId}>
                <SelectTrigger className="mt-1.5"><SelectValue placeholder="اختر المستلم" /></SelectTrigger>
                <SelectContent>
                  {hoManagers.map((m) => (
                    <SelectItem key={m.id} value={m.id}>{m.name ?? "—"}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>المبلغ المسلَّم (جنيه)</Label>
              <Input type="number" min={0} step="0.01" className="mt-1.5 text-lg"
                value={hoAmount} onChange={(e) => setHoAmount(Number(e.target.value))} />
            </div>
            <div>
              <Label>سبب المغادرة / ملاحظات</Label>
              <Textarea rows={2} className="mt-1.5" value={hoNotes} onChange={(e) => setHoNotes(e.target.value)} />
            </div>
            <div className="text-xs text-muted-foreground">
              ستبقى الوردية مفتوحة وحساباتها كما هي — هذا إقرار تسليم عهدة داخلي، وسيُرسل إشعار فوري للمدير المستلم وللمالك.
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setHoOpen(false)} disabled={hoBusy}>إلغاء</Button>
            <Button onClick={submitHandover} disabled={hoBusy} className="min-w-[150px]">
              {hoBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : (<><HandCoins className="w-4 h-4 me-2" />تسجيل التسليم</>)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </BranchLayout>
  );
}
