import { FieldTitle } from "@/components/forms/Field";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { AmountField, FormShell, ShellField } from "@/components/forms/FormShell";
import { Ban, Gift } from "lucide-react";
import { DateTimeBoxes } from "@/components/forms/DateTimeBoxes";
import { useEffect, useState } from "react";
import { feeQuestionCheck } from "@/lib/feeQuestion";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PaymentMethodPicker, emptyPaymentValue, type PaymentMethodValue } from "@/components/PaymentMethodPicker";
import { formatEGP } from "@/lib/format";
import { cairoTodayDay } from "@/lib/cairoDate";
import { rpcErrorText } from "@/lib/rpcError";
import { toast } from "sonner";
import { useReview, useReviewBase, reviewBeforeSave } from "@/components/review/ReviewBeforeSave";
import { PAYMENT_METHOD_LABELS as PML } from "@/lib/paymentMethods";
import { attachPaymentProofs, proofClock } from "@/lib/paymentProofs";
import { usePayrollAvailable } from "@/lib/payroll";

/** What `employee_salary_preview` returns (migration 0074) — the server is the only place the absence deduction is computed. */
export interface SalaryPreview {
  employee_id: string; name: string; month: string;
  base: number; work_days: number; paid_days: number; daily_rate: number;
  counts: { present: number; absent: number; leave: number; half_day: number; hourly: number; not_recorded: number; day_off_worked?: number };
  attendance_deduction: number; attendance_amount: number;
  /** 0269: أيام إجازة اشتغلها واتحسبتله (أجر يوم لكل يوم) + اليوم اللي المصروف بيتسجل فيه في الحسابات. */
  extra_days?: number; extra_amount?: number; expense_date?: string;
  advance_due: number; advance_remaining: number;
  paid: any | null;
  /** بونص / جزاء مسجَّل خلال الشهر (0081) — بيتضاف للمرتب لما يتصرف. */
  adjustments?: { bonus: number; penalty: number; items: AdjustmentItem[] };
}

export interface AdjustmentItem { id: string; date: string; kind: "bonus" | "penalty"; amount: number; reason: string; salary_id: string | null }

export async function fetchSalaryPreview(employeeId: string, month: string): Promise<SalaryPreview> {
  const { data, error } = await supabase.rpc("employee_salary_preview" as any, { p_employee_id: employeeId, p_month: month } as any);
  if (error) throw new Error(rpcErrorText(error, "حساب المرتب من الحضور"));
  return data as unknown as SalaryPreview;
}

const n = (v: unknown) => Number(v ?? 0) || 0;
const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * صرف مرتب: الأساسي − خصم الغياب (محسوب على السيرفر) + بونص − خصم − قسط السلف = الصافي.
 * الإجازة حالة بس ومدفوعة. اليوم اللي مفيهوش تسجيل = يوم عادي مدفوع.
 */
export function PaySalaryDialog({ employee, month: initialMonth, monthEditable = false, onClose, onDone, edit }: {
  employee: { id: string; name: string; branch_id?: string | null; user_id?: string | null };
  month: string; monthEditable?: boolean; onClose: () => void; onDone: () => void;
  /** 0395 «تعديل» (owner ت2): the paid salary — the same window, only its vessel / numbers / fee change */
  edit?: any;
}) {
  const { user, profile } = useAuth();
  const review = useReview(employee.branch_id ?? null);
  const reviewBase = useReviewBase(employee.branch_id ?? null);
  const [month, setMonth] = useState(initialMonth);
  const [pv, setPv] = useState<SalaryPreview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [bonus, setBonus] = useState("0");
  const [extraDed, setExtraDed] = useState("0");
  const [advDed, setAdvDed] = useState("0");
  const [notes, setNotes] = useState("");
  const [pm, setPm] = useState<PaymentMethodValue>(emptyPaymentValue());
  const [saving, setSaving] = useState(false);
  const [editWhy, setEditWhy] = useState("");
  const [editReady, setEditReady] = useState(false);
  useEffect(() => { if (edit) savedMoney(edit.id, "salary").then(({ pm }) => { setPm(pm); setEditReady(true); }); }, [edit?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveEdit = async () => {
    if (!edit) return;
    if (!editWhy.trim()) return toast.error("اكتب سبب التعديل");
    const { validateTransferPayment } = await import("@/lib/paymentMethods");
    const pErr = validateTransferPayment(pm) ?? feeQuestionCheck([{ method: pm.method, mode: pm.fee_mode }]);
    if (pErr) return toast.error(pErr);
    if (!(await reviewBeforeSave({ title: `تعديل صرف مرتب ${edit.month} — ${employee.name}`, amount: n(edit.net_salary),
      rows: [{ label: "طريقة الدفع", value: PML[pm.method as keyof typeof PML] ?? pm.method },
        pm.fee_amount > 0 && { label: "العمولة", value: `${formatEGP(pm.fee_amount)} — ${pm.fee_on_customer ? "على الموظف (إيراد)" : "علينا (مصروف)"}` },
        { label: "سبب التعديل", value: editWhy.trim() }].filter(Boolean) as any,
      note: "الحركة القديمة تتلغي في يومها وتتسجل الجديدة في نفس اليوم." }))) return;
    setSaving(true);
    const { error } = await supabase.rpc("edit_salary_payment" as any, {
      p_salary_id: edit.id, p_payment_method: pm.method, p_reference_number: pm.reference_number ?? null,
      p_transfer_to_account: pm.transfer_to_account ?? null, p_transfer_from_account: pm.transfer_from_account ?? null,
      p_fee_amount: pm.fee_amount || 0, p_fee_on_customer: !!pm.fee_on_customer, p_reason: editWhy.trim(),
    } as any);
    setSaving(false);
    if (error) return toast.error(rpcErrorText(error, "تعديل صرف المرتب"));
    toast.success("تم تعديل صرف المرتب");
    onDone();
  };
  // 0378: allowances, overtime and insurance — the same door as «مسير الشهر» once the server side is there
  const payrollOn = usePayrollAvailable();
  const [otDay, setOtDay] = useState("");
  const [otNight, setOtNight] = useState("");
  const [parts, setParts] = useState<{ allowances: number; overtime_amount: number; insured: boolean; insured_wage: number | null; insurance_employee: number } | null>(null);
  useEffect(() => {
    if (!payrollOn) { setParts(null); return; }
    let off = false;
    const t = setTimeout(() => {
      (supabase.rpc as any)("payroll_parts", { p_employee: employee.id, p_ot_day: n(otDay), p_ot_night: n(otNight) })
        .then(({ data }: any) => { if (!off && data) setParts({ allowances: n(data.allowances), overtime_amount: n(data.overtime_amount), insured: !!data.insured, insured_wage: data.insured_wage, insurance_employee: n(data.insurance_employee) }); });
    }, 250);
    return () => { off = true; clearTimeout(t); };
  }, [payrollOn, employee.id, otDay, otNight]);
  const allow = n(parts?.allowances), ot = n(parts?.overtime_amount), insEmp = n(parts?.insurance_employee);

  useEffect(() => {
    if (!/^\d{4}-\d{2}$/.test(month)) { setPv(null); return; }
    let off = false;
    setErr(null); setPv(null);
    fetchSalaryPreview(employee.id, month)
      .then((p) => { if (!off) setPv(p); })
      .catch((e) => { if (!off) setErr(e.message); });
    return () => { off = true; };
  }, [employee.id, month]);

  const afterAttendance = n(pv?.attendance_amount);
  const recBonus = n(pv?.adjustments?.bonus);
  const recPenalty = n(pv?.adjustments?.penalty);
  const gross = r2(afterAttendance + recBonus - recPenalty + n(bonus) - n(extraDed) + allow + ot - insEmp);
  const required = r2(Math.min(n(pv?.advance_due), Math.max(0, gross)));
  useEffect(() => { if (pv) setAdvDed(String(required)); }, [pv, required]);
  const adv = n(advDed);
  const net = r2(gross - adv);

  const submit = async () => {
    if (!pv) return;
    if (pv.paid) return toast.error("مرتب هذا الشهر تم صرفه بالفعل — لو يوجد خطأ ألغِ الصرف الأول");
    if (n(bonus) < 0 || n(extraDed) < 0 || adv < 0) return toast.error("لا يوجد قيم بالسالب");
    if (gross <= 0) return toast.error("إجمالي المرتب يجب أن يكون أكبر من صفر");
    if (adv + 0.009 < required) return toast.error(`يجب أن تخصم قسط السلف المستحق: ${formatEGP(required)}`);
    if (adv > n(pv.advance_remaining) + 0.009) return toast.error("خصم السلف أكبر من رصيد السلف");
    if (adv > gross + 0.009) return toast.error("خصم السلف أكبر من المرتب");
    const { validateTransferPayment } = await import("@/lib/paymentMethods");
    const pErr = net > 0 ? validateTransferPayment(pm) ?? feeQuestionCheck([{ method: pm.method, mode: pm.fee_mode }]) : null;
    if (pErr) return toast.error(pErr);
    const ok = await review({
      title: `صرف مرتب ${employee.name} — ${month}`,
      rows: [...reviewBase(),
        { label: "الموظف", value: employee.name }, { label: "الشهر", value: month },
        { label: "بعد الحضور والغياب", value: formatEGP(afterAttendance) },
        recBonus > 0 && { label: "بونص مسجل", value: formatEGP(recBonus) },
        recPenalty > 0 && { label: "جزاء مسجل", value: formatEGP(recPenalty) },
        n(bonus) > 0 && { label: "بونص الآن", value: formatEGP(n(bonus)) },
        n(extraDed) > 0 && { label: "خصم الآن", value: formatEGP(n(extraDed)) },
        adv > 0 && { label: "قسط السلف", value: formatEGP(adv) },
        net > 0 && { label: "طريقة الدفع", value: PML[pm.method] ?? pm.method },
        { label: "ملاحظات", value: notes.trim() }],
      amount: net, amountLabel: "الصافي",
      effects: adv > 0 ? [{ label: "سلف الموظف", before: n(pv.advance_remaining), after: r2(n(pv.advance_remaining) - adv) }] : [],
    });
    if (!ok) return;
    setSaving(true);
    const since = proofClock();
    const { data: salaryId, error } = parts ? await (supabase.rpc as any)("payroll_pay", {
      p_employee: employee.id, p_month: month, p_ot_day: n(otDay), p_ot_night: n(otNight), p_bonuses: n(bonus), p_deductions: n(extraDed), p_advance_deduct: adv,
      p_payment_method: pm.method, p_reference_number: pm.reference_number ?? null,
      p_transfer_to_account: pm.transfer_to_account ?? null, p_transfer_from_account: pm.transfer_from_account ?? null,
      p_fee_amount: pm.fee_amount ?? 0, p_fee_on_customer: !!pm.fee_on_customer, p_notes: notes.trim() || null,
    }) : await supabase.rpc("pay_employee_salary" as any, {
      p_employee_id: employee.id, p_month: month, p_bonuses: n(bonus), p_deductions: n(extraDed), p_advance_deduct: adv,
      p_payment_method: pm.method, p_reference_number: pm.reference_number ?? null,
      p_transfer_to_account: pm.transfer_to_account ?? null, p_transfer_from_account: pm.transfer_from_account ?? null,
      p_fee_amount: pm.fee_amount ?? 0, p_fee_on_customer: !!pm.fee_on_customer, p_notes: notes.trim() || null,
    } as any);
    setSaving(false);
    if (error) return toast.error(error.message);
    if (net > 0) await attachPaymentProofs([{ files: pm.proof_files, method: pm.method, amount: net }], since);
    try {
      const { logAudit } = await import("@/lib/roles");
      await logAudit({ userId: user!.id, userName: profile?.name ?? "", branchId: employee.branch_id ?? null, action: "CREATE", entity: "salary",
        entityId: salaryId as unknown as string, details: { employee: employee.name, month, net, absence: pv.attendance_deduction, recorded_bonus: recBonus, recorded_penalty: recPenalty, bonus: n(bonus), deduction: n(extraDed), advance: adv, method: pm.method } } as any);
      if (employee.user_id) {
        const parts = [`صافي: ${formatEGP(net)}`, `أساسي: ${formatEGP(pv.base)}`];
        if (pv.attendance_deduction > 0) parts.push(`خصم غياب: ${formatEGP(pv.attendance_deduction)}`);
        if (recBonus > 0) parts.push(`بونص مسجَّل: ${formatEGP(recBonus)}`);
        if (recPenalty > 0) parts.push(`جزاءات: ${formatEGP(recPenalty)}`);
        if (n(bonus) > 0) parts.push(`بونص: ${formatEGP(n(bonus))}`);
        if (n(extraDed) > 0) parts.push(`خصم: ${formatEGP(n(extraDed))}`);
        if (adv > 0) parts.push(`قسط سلف: ${formatEGP(adv)}`);
        const { notify } = await import("@/lib/notifications");
        await notify({ userId: employee.user_id, title: `💰 تم صرف مرتبك لشهر ${month}`, body: parts.join(" — "), type: "salary_paid",
          link: "/profile", relatedEntity: "salary", relatedEntityId: salaryId as unknown as string });
      }
    } catch { /* audit / notification never block the payment */ }
    toast.success("تم صرف المرتب");
    onDone();
  };

  const c = pv?.counts;
  const Row = ({ label, value, tone = "", sign = "" }: { label: React.ReactNode; value: number; tone?: string; sign?: string }) => (
    <div className="flex justify-between gap-3 py-1"><span>{label}</span><b className={`tabular-nums ${tone}`}>{sign}{formatEGP(value)}</b></div>
  );

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{edit ? `تعديل صرف مرتب ${employee.name}` : `صرف مرتب ${employee.name}`}</DialogTitle></DialogHeader>
        {edit ? (
          <div className="space-y-3 text-sm" data-testid="salary-edit">
            <div>
              <FieldTitle>الشهر</FieldTitle>
              <Input type="month" value={edit.month} disabled className="mt-1.5" />
            </div>
            <div className="rounded-lg bg-primary/10 p-3">
              <div className="flex justify-between border-border text-base"><span className="font-bold">الصافي اللي اتصرف</span><b className="tabular-nums text-primary">{formatEGP(n(edit.net_salary))}</b></div>
              <div className="text-[11px] text-muted-foreground mt-1">المبلغ نفسه بيتغير بـ«إلغاء الصرف» وصرف الشهر تاني — هنا الوعاء والعمولة بس.</div>
            </div>
            {editReady && n(edit.net_salary) > 0 && <PaymentMethodPicker amount={n(edit.net_salary)} value={pm} onChange={setPm} direction="out" otherSide="الموظف" branchId={employee.branch_id ?? undefined} otherFee amountIsParty />}
            <div>
              <FieldTitle>سبب التعديل *</FieldTitle>
              <Textarea rows={2} value={editWhy} onChange={(e) => setEditWhy(e.target.value)} className="mt-1.5" />
            </div>
          </div>
        ) : (
        <div className="space-y-3 text-sm">
          <div>
            <FieldTitle>الشهر</FieldTitle>
            <Input type="month" value={month} disabled={!monthEditable} onChange={(e) => setMonth(e.target.value)} className="mt-1.5" />
          </div>
          {err && <div className="text-destructive">{err}</div>}
          {!pv && !err && <div className="text-muted-foreground">يحسب من الحضور...</div>}
          {pv?.paid && (
            <div className="rounded-lg border border-success/40 bg-success/10 p-3">
              مرتب هذا الشهر تم صرفه بالفعل ({formatEGP(n(pv.paid.net_salary))}). لو يوجد خطأ: «إلغاء الصرف» من جدول المرتبات وبعدين اصرف مرة أخرى.
            </div>
          )}
          {pv && !pv.paid && (
            <>
              <div className="rounded-lg bg-surface-2 p-3">
                <Row label="الأساسي" value={pv.base} />
                <Row label={<>خصم الغياب <span className="text-[11px] text-muted-foreground">
                  ({c!.absent} غياب{c!.half_day ? ` • ${c!.half_day} نص يوم` : ""}{c!.hourly ? ` • ${c!.hourly} بالساعة` : ""} من {pv.work_days} يوم شغل — اليوم بـ {formatEGP(pv.daily_rate)})</span></>}
                  value={pv.attendance_deduction} tone="text-destructive" sign="− " />
                <div className="text-[11px] text-muted-foreground pb-1">
                  حضر {c!.present} • إجازة {c!.leave} (مدفوعة) • من غير تسجيل {c!.not_recorded} (يتم احتساب أيام عادية)
                </div>
                {n(pv.extra_amount) > 0 && <Row label={<>أيام إجازة اشتغلها <span className="text-[11px] text-muted-foreground">({n(pv.extra_days)} يوم × {formatEGP(pv.daily_rate)})</span></>}
                  value={n(pv.extra_amount)} tone="text-success" sign="+ " />}
                <div className="border-t border-border mt-1 pt-1"><Row label="المستحق بالحضور" value={pv.attendance_amount} /></div>
              </div>

              {(pv.adjustments?.items?.length ?? 0) > 0 && (
                <div className="rounded-lg border border-border p-3">
                  <div className="font-bold mb-1">بونص وجزاءات مسجَّلة على الشهر (ستُحتسب تلقائياً)</div>
                  {pv.adjustments!.items.map((a) => (
                    <div key={a.id} className="flex justify-between gap-3 py-0.5 text-xs">
                      <span>{a.date} — {a.kind === "bonus" ? "بونص" : "جزاء"}: {a.reason}</span>
                      <b className={`tabular-nums ${a.kind === "bonus" ? "text-success" : "text-destructive"}`}>{a.kind === "bonus" ? "+ " : "− "}{formatEGP(n(a.amount))}</b>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <FieldTitle>بونص / حافز إضافي (+)</FieldTitle>
                  <Input type="number" min={0} value={bonus} onChange={(e) => setBonus(e.target.value)} className="mt-1.5" />
                </div>
                <div>
                  <FieldTitle>خصم إضافي (−)</FieldTitle>
                  <Input type="number" min={0} value={extraDed} onChange={(e) => setExtraDed(e.target.value)} className="mt-1.5" />
                </div>
              </div>
              {parts && (
                <div className="grid grid-cols-2 gap-3" data-testid="salary-overtime">
                  <div>
                    <FieldTitle>ساعات إضافي نهارًا</FieldTitle>
                    <Input type="number" min={0} max={300} step="0.5" value={otDay} onChange={(e) => setOtDay(e.target.value)} placeholder="0" className="mt-1.5" />
                  </div>
                  <div>
                    <FieldTitle>ساعات إضافي ليلًا</FieldTitle>
                    <Input type="number" min={0} max={300} step="0.5" value={otNight} onChange={(e) => setOtNight(e.target.value)} placeholder="0" className="mt-1.5" />
                  </div>
                </div>
              )}
              <div>
                <FieldTitle>قسط السلف (المستحق إجباري {formatEGP(required)} — رصيد السلف {formatEGP(pv.advance_remaining)})</FieldTitle>
                <Input type="number" min={required} value={advDed} onChange={(e) => setAdvDed(e.target.value)} className="mt-1.5" />
              </div>
              <div>
                <FieldTitle>سبب البونص / الخصم (اختياري)</FieldTitle>
                <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-1.5" />
              </div>

              <div className="rounded-lg bg-primary/10 p-3">
                <Row label="الأساسي" value={pv.base} />
                {pv.attendance_deduction > 0 && <Row label="خصم الغياب" value={pv.attendance_deduction} tone="text-destructive" sign="− " />}
                {n(pv.extra_amount) > 0 && <Row label="أيام إجازة اشتغلها" value={n(pv.extra_amount)} tone="text-success" sign="+ " />}
                {allow > 0 && <Row label="البدلات" value={allow} tone="text-success" sign="+ " />}
                {ot > 0 && <Row label="الإضافي" value={ot} tone="text-success" sign="+ " />}
                {insEmp > 0 && <Row label={<>تأمينات — حصة الموظف <span className="text-[11px] text-muted-foreground">(من أجر اشتراك {formatEGP(n(parts?.insured_wage))})</span></>} value={insEmp} tone="text-destructive" sign="− " />}
                {recBonus > 0 && <Row label="بونص مسجَّل" value={recBonus} tone="text-success" sign="+ " />}
                {recPenalty > 0 && <Row label="جزاءات مسجَّلة" value={recPenalty} tone="text-destructive" sign="− " />}
                {n(bonus) > 0 && <Row label="بونص إضافي" value={n(bonus)} tone="text-success" sign="+ " />}
                {n(extraDed) > 0 && <Row label="خصم إضافي" value={n(extraDed)} tone="text-destructive" sign="− " />}
                {adv > 0 && <Row label="قسط السلف" value={adv} tone="text-warning" sign="− " />}
                <div className="flex justify-between border-t border-border mt-1 pt-2 text-base"><span className="font-bold">الصافي الذي سيخرج من الخزينة</span><b className="tabular-nums text-primary">{formatEGP(net)}</b></div>
              </div>
              {pv.expense_date && pv.expense_date < cairoTodayDay() && <div className="text-[11px] text-muted-foreground" data-testid="salary-expense-date">
                مصروف المرتب سيتم تسجيله في الحسابات يوم {pv.expense_date} (آخر يوم في شهره) — والفلوس ستظهر من الخزينة اليوم.
              </div>}
              {net > 0 && <PaymentMethodPicker amount={net} value={pm} onChange={setPm} direction="out" otherSide="الموظف" branchId={employee.branch_id ?? undefined} otherFee amountIsParty />}
            </>
          )}
        </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>إغلاق</Button>
          {edit
            ? <Button onClick={saveEdit} disabled={saving || !editReady}>{saving ? "جاري الحفظ..." : "حفظ التعديل"}</Button>
            : <Button onClick={submit} disabled={saving || !pv || !!pv.paid}>{saving ? "جاري الصرف..." : "صرف المرتب"}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** إلغاء صرف مرتب: الفلوس بترجع الخزنة بسند عكسي، قسط السلف يرجع على الموظف، والقيد يتعكس. الصف بيفضل ظاهر «ملغي». */
export function CancelSalaryDialog({ salary, onClose, onDone }: { salary: any; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (!reason.trim()) return toast.error("اكتب سبب الإلغاء");
    if (!(await reviewBeforeSave({ title: "إلغاء صرف مرتب", rows: [{ label: "السبب", value: reason.trim() }], amount: n(salary.net_salary ?? salary.amount),
      note: "الأموال ترجع الخزينة بسند عكسي، وقسط السلف يرجع على الموظف." }))) return;
    setSaving(true);
    const { error } = await supabase.rpc("cancel_salary_payment" as any, { p_salary_id: salary.id, p_reason: reason.trim() } as any);
    setSaving(false);
    if (error) return toast.error(error.message);
    toast.success("تم إلغاء الصرف — الأموال عادت الخزينة وقسط السلف عاد على الموظف");
    onDone();
  };
  return (
    <FormShell open onOpenChange={(o) => { if (!o) onClose(); }} busy={saving} tone="warning" icon={<Ban className="h-5 w-5" />} testId="cancel-salary"
      title={`إلغاء صرف مرتب ${salary.month}`} subtitle={formatEGP(n(salary.net_salary))}
      description={`سيعود ${formatEGP(n(salary.net_salary))} للخزينة بسند عكسي${n(salary.advance_deduct) > 0 ? `، و${formatEGP(n(salary.advance_deduct))} قسط السلف سيعود على الموظف` : ""}. الصرف القديم يبقى في السجل «ملغي»، وبعدها يمكنك صرف الشهر مرة أخرى.`}
      primaryLabel="إلغاء الصرف" onPrimary={submit} problem={reason.trim() ? null : "اكتب سبب الإلغاء"} showProblem={false}>
      <ShellField label="سبب الإلغاء" required><CancelReasonChips value={reason} onChange={setReason} /><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1.5" /></ShellField>
    </FormShell>
  );
}

/** إلغاء سلفة موظف (migration 0138): الصرف بيتلغي في يومه (السند «ملغي» + حركة عكسية في الخزنة + القيد يتعكس).
 *  السلفة اللي اتخصم منها من مرتب مش بتتلغي — الغي المرتب الأول. مفيش تعديل ولا حذف: إلغاء + سلفة جديدة. */
export function CancelAdvanceDialog({ advance, onClose, onDone }: { advance: any; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (!reason.trim()) return toast.error("اكتب سبب الإلغاء");
    if (!(await reviewBeforeSave({ title: "إلغاء سلفة", rows: [{ label: "السبب", value: reason.trim() }], amount: n(advance.amount),
      note: "تعود للخزينة بحركة عكسية في نفس يوم الصرف، وسند الصرف يصبح «ملغي»." }))) return;
    setSaving(true);
    const { error } = await supabase.rpc("cancel_employee_advance" as any, { p_advance_id: advance.id, p_reason: reason.trim() } as any);
    setSaving(false);
    if (error) return toast.error(rpcErrorText(error, "إلغاء السلفة"));
    toast.success("أُلغيت السلفة — الأموال عادت الخزينة في يوم الصرف");
    onDone();
  };
  return (
    <FormShell open onOpenChange={(o) => { if (!o) onClose(); }} busy={saving} tone="warning" icon={<Ban className="h-5 w-5" />} testId="cancel-advance"
      title={`إلغاء سلفة ${formatEGP(n(advance.amount))}`}
      description={`سيعود ${formatEGP(n(advance.amount))} للخزينة بحركة عكسية في نفس يوم الصرف، وسند الصرف يصبح «ملغي». السلفة تبقى في السجل «ملغية». لو المبلغ خطأ: ألغِها وسجّل سلفة جديدة.`}
      primaryLabel="إلغاء السلفة" onPrimary={submit} problem={reason.trim() ? null : "اكتب سبب الإلغاء"} showProblem={false}>
      <ShellField label="سبب الإلغاء" required><CancelReasonChips value={reason} onChange={setReason} /><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1.5" /></ShellField>
    </FormShell>
  );
}

/** تسجيل بونص أو جزاء على موظف — مفيش فلوس بتتحرك دلوقتي؛ بيتضاف / يتخصم من مرتب الشهر لما يتصرف. */
export function AdjustmentDialog({ employee, kind: initialKind = "bonus", onClose, onDone }: {
  employee: { id: string; name: string }; kind?: "bonus" | "penalty"; onClose: () => void; onDone: () => void;
}) {
  const [kind, setKind] = useState<"bonus" | "penalty">(initialKind);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(() => cairoTodayDay());
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (!(n(amount) > 0)) return toast.error("اكتب مبلغ أكبر من صفر");
    if (!reason.trim()) return toast.error("اكتب السبب");
    if (!(await reviewBeforeSave({ title: `${kind === "bonus" ? "بونص" : "جزاء"} — ${employee.name}`,
      rows: [{ label: "اليوم", value: date }, { label: "الموظف", value: employee.name }, { label: "السبب", value: reason.trim() }], amount: n(amount),
      note: kind === "bonus" ? "لا تتحرك أموال الآن — يُضاف لمرتب الشهر وقت الصرف." : "لا تتحرك أموال الآن — يُخصم من مرتب الشهر وقت الصرف." }))) return;
    setSaving(true);
    const { error } = await supabase.rpc("add_employee_adjustment" as any, {
      p_employee_id: employee.id, p_kind: kind, p_amount: n(amount), p_reason: reason.trim(), p_date: date || null,
    } as any);
    setSaving(false);
    if (error) return toast.error(rpcErrorText(error, "تسجيل البونص / الجزاء"));
    toast.success(kind === "bonus" ? "تم تسجيل البونص — سيتم إضافة للمرتب وقت الصرف" : "تم تسجيل الجزاء — سيتم خصم من المرتب وقت الصرف");
    onDone();
  };
  return (
    <FormShell open onOpenChange={(o) => { if (!o) onClose(); }} busy={saving} tone={kind === "bonus" ? "success" : "warning"} icon={<Gift className="h-5 w-5" />} testId="adjustment"
      title={`بونص / جزاء — ${employee.name}`}
      description="لا تخرج أموال الآن. عند صرف مرتب هذا الشهر يُضاف البونص أو يُخصم الجزاء داخل نفس الصرف، فيظهر في سند الصرف والخزينة ومصروف المرتبات والتقارير."
      primaryLabel="تسجيل" onPrimary={submit}
      problem={!(n(amount) > 0) ? "اكتب مبلغًا أكبر من صفر" : !reason.trim() ? "اكتب السبب" : null} showProblem={amount !== ""}>
      <div className="grid grid-cols-2 gap-2">
        {([["bonus", "بونص (+)"], ["penalty", "جزاء (−)"]] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setKind(k)} aria-pressed={kind === k}
            className={`rounded-lg border-2 px-3 py-2 text-sm font-semibold transition ${kind === k ? (k === "bonus" ? "border-success bg-success/10 text-success" : "border-destructive bg-destructive/10 text-destructive") : "border-border bg-background hover:border-primary/40"}`}>{l}</button>
        ))}
      </div>
      <section className="grid gap-4 sm:grid-cols-2">
        <AmountField id="adj-amount" required value={amount} onChange={setAmount} />
        <DateTimeBoxes date={date} onDate={setDate} max="9999-12-31" testId="salary-moment" note="التاريخ يحدد شهر المرتب" />
      </section>
      <ShellField label="السبب" required><Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></ShellField>
    </FormShell>
  );
}

export async function cancelAdjustment(id: string, reason: string) {
  const { error } = await supabase.rpc("cancel_employee_adjustment" as any, { p_id: id, p_reason: reason } as any);
  if (error) throw new Error(rpcErrorText(error, "إلغاء البونص / الجزاء"));
}

/** 0395 (owner 2026-12-16 «تعديل» للمرتب والسلفة): the money row of a salary / an advance as it was saved — vessel, numbers and fee
 *  (on the employee = our income, on us = our expense), read from its till rows (reference_id = the operation). */
export async function savedMoney(refId: string, category: "salary" | "advance"): Promise<{ pm: PaymentMethodValue; amount: number }> {
  const { data } = await supabase.from("treasury").select("id, category, type, amount, payment_method, reference_number, transfer_to_account, transfer_from_account, created_at")
    .eq("reference_id", refId).in("category", [category, "transfer_fee"]).order("created_at", { ascending: false });
  const rows = (data ?? []) as any[];
  const ids = rows.map((r) => r.id);
  const { data: vs } = ids.length ? await supabase.from("vouchers").select("treasury_id, status").in("treasury_id", ids) : { data: [] as any[] };
  const { data: rev } = ids.length ? await supabase.from("treasury").select("reference_id").eq("category", "إلغاء سند").in("reference_id", ids) : { data: [] as any[] };
  const dead = new Set([...(vs ?? []).filter((v: any) => v.status === "cancelled").map((v: any) => v.treasury_id), ...(rev ?? []).map((r: any) => r.reference_id)]);
  const live = rows.filter((r) => !dead.has(r.id));
  const main = live.find((r) => r.category === category && r.type === "expense");
  const fees = live.filter((r) => r.category === "transfer_fee");
  const fee = fees.reduce((s, r) => s + n(r.amount), 0);
  const onEmp = fees.some((r) => r.type === "income");
  return {
    amount: n(main?.amount),
    pm: { ...emptyPaymentValue(), method: (main?.payment_method ?? "cash") as any, reference_number: main?.reference_number ?? undefined,
      transfer_to_account: main?.transfer_to_account ?? undefined, transfer_from_account: main?.transfer_from_account ?? undefined,
      fee_mode: fee > 0 ? (onEmp ? "other_fixed" : "fixed") : (main?.payment_method && main.payment_method !== "cash" ? "none" : undefined),
      fee_value: fee > 0 ? String(fee) : "" },
  };
}
