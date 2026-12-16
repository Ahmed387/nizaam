/**
 * «مسير الشهر» (migration 0378, owner «نفذ» 2026-12-12): every monthly employee of a branch in one table — the server's
 * preview (absence from attendance), allowances, overtime hours typed here, recorded bonus / penalty, advance instalment,
 * insurance — and the payslip. Paying goes through `payroll_pay` (the one salary door), one employee at a time:
 * «صرف المسير» pays every chosen one in cash from the branch till; «صرف» on a row opens the full payment window
 * (any vessel, fee, transfer receipt).
 * Day-wage employees are rows too (0386, owner 2026-12-13): their unpaid attended days of the month × the day wage, paid by
 * `payroll_pay_daily` — ONE voucher for those days; no overtime / insurance cells for them.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Banknote, Loader2, Printer, ReceiptText, Users, Wallet, HandCoins, Building2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FieldTitle } from "@/components/forms/Field";
import { FormShell, ShellField } from "@/components/forms/FormShell";
import { PermTable } from "@/components/PermTable";
import { MetricCardWithHint } from "@/components/MetricCardWithHint";
import { PaymentMethodPicker, emptyPaymentValue, type PaymentMethodValue } from "@/components/PaymentMethodPicker";
import { useReview, useReviewBase } from "@/components/review/ReviewBeforeSave";
import { EmployeeLink } from "@/components/employees/EmployeeLink";
import { useReceiptSettings } from "@/components/ThermalReceiptPrint";
import { formatEGP } from "@/lib/format";
import { cairoTodayDay } from "@/lib/cairoDate";
import { rpcErrorText } from "@/lib/rpcError";
import { printHtml } from "@/lib/export";
import { attachPaymentProofs, proofClock } from "@/lib/paymentProofs";
import { PAYMENT_METHOD_LABELS as PML } from "@/lib/paymentMethods";
import {
  dailyDaysText, emptyInput, isDailyRow, leaveEntitlement, monthLabel, normSettings, payslipHtml, PAYSLIP_CSS, paidFigures, r2, rowFigures, runTotals, slipOf,
  type Figures, type Run, type RowInput, type RunRow,
} from "@/lib/payroll";

const rpc = (name: string, args?: Record<string, unknown>) => (supabase.rpc as any)(name, args);
const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
// cells show the number alone (the cards and the window carry «ج.م»): the table fits the page with no scrolling
const money = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const thisMonth = () => cairoTodayDay().slice(0, 7);

export function PayrollRun({ branchId: fixedBranch }: { branchId?: string }) {
  const { branches } = useAuth();
  const companyName = (useReceiptSettings() as any)?.company?.name ?? "";
  const [branch, setBranch] = useState<string>(fixedBranch ?? branches[0]?.id ?? "");
  const [month, setMonth] = useState(thisMonth());
  const [run, setRun] = useState<Run | null>(null);
  const [loading, setLoading] = useState(false);
  const [inputs, setInputs] = useState<Record<string, RowInput>>({});
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [paying, setPaying] = useState<"bulk" | RunRow | null>(null);
  const branchName = branches.find((b) => b.id === branch)?.name ?? "";

  const load = useCallback(async () => {
    if (!branch || !/^\d{4}-\d{2}$/.test(month)) return;
    setLoading(true);
    const { data, error } = await rpc("payroll_run", { p_branch: branch, p_month: month });
    setLoading(false);
    if (error) { setRun(null); return toast.error(rpcErrorText(error)); }
    const got = (data ?? {}) as Partial<Run>; // an empty answer (a database without the run) shows an empty run, never a crash
    const r = { ...(got as Run), rows: Array.isArray(got.rows) ? got.rows : [], settings: normSettings(got.settings) };
    setRun(r);
    // 2026-12-13 check: an employee with no salary (e.g. the owner on the branch list, base 0) is not ticked for «صرف المسير»
    setChosen(new Set(r.rows.filter((x) => !x.paid && (Number(x.base) > 0 || Number((x as any).allowances) > 0)).map((x) => x.employee_id)));
  }, [branch, month]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setInputs({}); }, [branch, month]);

  const s = run?.settings;
  const inputOf = (id: string) => inputs[id] ?? emptyInput();
  const rows = useMemo(() => (run && s ? run.rows.map((r) => {
    const f = r.paid ? paidFigures(r.paid) : rowFigures(r, inputOf(r.employee_id), s);
    return { r, f, company: r.paid ? n(r.paid.insurance_company) : n(r.insurance_company) };
  }) : []), [run, s, inputs]); // eslint-disable-line react-hooks/exhaustive-deps
  const unpaid = rows.filter((x) => !x.r.paid);
  const toPay = unpaid.filter((x) => chosen.has(x.r.employee_id));
  const totals = runTotals(rows);
  const payTotal = r2(toPay.reduce((a, x) => a + x.f.net, 0));

  const setHours = (id: string, k: "otDay" | "otNight", v: string) =>
    setInputs((m) => ({ ...m, [id]: { ...inputOf(id), [k]: Math.max(0, Math.min(300, Number(v) || 0)) } }));

  const printSlips = (list: RunRow[]) => {
    if (!s || !list.length) return;
    const company = companyName;
    const body = list.map((r) => {
      const ent = leaveEntitlement(r.hire_date, r.national_id, `${month}-28`, s);
      return payslipHtml({ company, branch: branchName, month, r, slip: slipOf(r, inputOf(r.employee_id), s), leave: { days: ent.days, used: n(r.leave_used) } });
    }).join("");
    printHtml(`قسائم ${monthLabel(month)}`, `<style>${PAYSLIP_CSS}</style>${body}`);
  };

  if (!branches.length) return null;
  return (
    <div className="space-y-4" data-testid="payroll-run">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <FieldTitle>الشهر</FieldTitle>
            <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="h-10 w-44" data-testid="pr-month" />
          </div>
          {!fixedBranch && (
            <div className="space-y-1.5">
              <FieldTitle>الفرع</FieldTitle>
              <Select value={branch} onValueChange={setBranch}>
                <SelectTrigger className="h-10 w-56" data-testid="pr-branch"><SelectValue /></SelectTrigger>
                <SelectContent>{branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {run && <span className={`mb-2 rounded-full px-3 py-1 text-xs font-bold ${unpaid.length ? "bg-warning/15 text-warning" : "bg-success/15 text-success"}`} data-testid="pr-state">
            {unpaid.length ? `${unpaid.length} لم يُصرف — ${rows.length - unpaid.length} مدفوع` : "المسير مصروف بالكامل"}</span>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => printSlips(rows.map((x) => x.r))} disabled={!rows.length} data-testid="pr-print"><Printer className="ml-1 h-4 w-4" /> طباعة القسائم</Button>
          <Button onClick={() => setPaying("bulk")} disabled={!toPay.length || toPay.some((x) => x.f.net < 0)} data-testid="pr-pay-all">
            <Banknote className="ml-1 h-4 w-4" /> صرف المسير نقدًا ({toPay.length})
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <MetricCardWithHint label="إجمالي الاستحقاقات" value={totals.earnings} icon={<Wallet className="h-5 w-5" />}
          metricHint={{ meaning: "ما يستحقه الموظفون قبل الخصومات", source: "مسير الشهر", formula: "بعد الحضور + البدلات + الإضافي + البونص" }} />
        <MetricCardWithHint label="إجمالي الخصومات" value={totals.deductions} tone="destructive" icon={<HandCoins className="h-5 w-5" />}
          metricHint={{ meaning: "الجزاءات وحصة الموظف في التأمينات وأقساط السلف", source: "مسير الشهر", formula: "جزاءات + تأمينات الموظف + أقساط السلف" }} />
        <MetricCardWithHint label="صافي المصروف للموظفين" value={totals.net} tone="success" icon={<Users className="h-5 w-5" />}
          metricHint={{ meaning: "ما يخرج من الخزينة للموظفين", source: "مسير الشهر", formula: "الاستحقاقات − الخصومات" }} />
        <MetricCardWithHint label="حصة الشركة في التأمينات" value={totals.company} tone="warning" icon={<Building2 className="h-5 w-5" />}
          metricHint={{ meaning: "تكلفة على الشركة تُسدَّد لهيئة التأمينات — لا تُخصم من الموظف", source: "إعدادات المرتبات", formula: "أجر الاشتراك × حصة الشركة" }} />
      </div>

      {loading && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> جارٍ حساب المسير…</div>}
      {run && !rows.length && <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">لا يوجد موظفون في هذا الفرع.</div>}
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <PermTable noFilter style={{ tableLayout: "auto" }}
            className="w-full text-sm [&_td]:!whitespace-nowrap [&_td:nth-child(2)]:!whitespace-normal [&_td]:!px-2 [&_td]:!py-2 [&_td]:!text-center [&_th]:!px-2 [&_th]:!py-2.5 [&_th]:!text-center [&_th]:!leading-5">
            <thead><tr>
              <th className="w-10"><Checkbox checked={unpaid.length > 0 && toPay.length === unpaid.length} aria-label="تحديد الكل"
                onCheckedChange={(v) => setChosen(new Set(v ? unpaid.map((x) => x.r.employee_id) : []))} /></th>
              <th className="!text-right">الموظف</th><th>الأساسي</th><th>خصم الغياب</th><th>البدلات</th><th>الإضافي (ساعات)</th><th>بونص / جزاء</th><th>قسط السلفة</th><th>التأمينات {s?.ins_employee_pct}%</th><th>الصافي (ج.م)</th><th>إجراءات</th>
            </tr></thead>
            <tbody>
              {rows.map(({ r, f }) => {
                const inp = inputOf(r.employee_id);
                const adj = r2(f.bonus - f.penalty);
                return (
                  <tr key={r.employee_id} className="border-t" data-testid={`pr-row-${r.employee_id}`}>
                    <td>{!r.paid && <Checkbox checked={chosen.has(r.employee_id)} aria-label={`اختيار ${r.name}`}
                      onCheckedChange={(v) => setChosen((c) => { const x = new Set(c); v ? x.add(r.employee_id) : x.delete(r.employee_id); return x; })} />}</td>
                    <td className="!text-right min-w-[170px] max-w-[210px]">
                      <div className="font-bold leading-6"><EmployeeLink id={r.employee_id} name={r.name} /></div>
                      <div className="text-[11px] leading-5 text-muted-foreground">
                        {isDailyRow(r) ? <>
                          <span className="rounded bg-success/10 px-1.5 font-semibold text-success">يومية {money(n(r.daily_wage))}</span>
                          {r.counts.not_recorded > 0 && <span className="text-warning"> · {r.counts.not_recorded} يوم غير مسجّل</span>}
                        </> : <>
                          {r.insured ? `مؤمَّن — أجر الاشتراك ${n(r.paid?.insured_wage ?? r.insured_wage).toLocaleString("en-US")}` : "غير مؤمَّن عليه"}
                          {r.counts.absent > 0 && ` · غياب ${r.counts.absent} يوم`}
                        </>}
                      </div>
                    </td>
                    <td className="tabular-nums" data-testid={`pr-base-${r.employee_id}`}>
                      {money(n(r.paid?.base_salary ?? r.base))}
                      {isDailyRow(r) && <div className="text-[11px] font-normal text-muted-foreground">
                        {r.paid ? `${n(r.paid_month?.days)} يوم مصروف` : n(r.days_count) ? dailyDaysText(r) : "لا أيام لم تُصرف"}</div>}
                    </td>
                    <td dir="ltr" className={`tabular-nums ${f.absence ? "text-destructive" : "text-muted-foreground"}`}>{f.absence ? `−${money(f.absence)}` : "—"}</td>
                    <td className="tabular-nums">{f.allowances ? money(f.allowances) : "—"}</td>
                    <td>
                      {r.paid || isDailyRow(r) ? <span className="tabular-nums text-muted-foreground">{f.overtime ? `+${money(f.overtime)}` : "—"}</span> : (
                        <div className="flex flex-col items-center gap-1">
                          <div className="flex items-center gap-1.5">
                            <label className="flex items-center gap-1 text-[11px] text-muted-foreground">نهار
                              <Input type="number" min={0} max={300} step="0.5" inputMode="decimal" value={inp.otDay || ""} placeholder="0" aria-label={`ساعات إضافي نهارًا — ${r.name}`}
                                onChange={(e) => setHours(r.employee_id, "otDay", e.target.value)} className="h-8 w-14 px-1 text-center tabular-nums" data-testid={`pr-otday-${r.employee_id}`} /></label>
                            <label className="flex items-center gap-1 text-[11px] text-muted-foreground">ليل
                              <Input type="number" min={0} max={300} step="0.5" inputMode="decimal" value={inp.otNight || ""} placeholder="0" aria-label={`ساعات إضافي ليلًا — ${r.name}`}
                                onChange={(e) => setHours(r.employee_id, "otNight", e.target.value)} className="h-8 w-14 px-1 text-center tabular-nums" data-testid={`pr-otnight-${r.employee_id}`} /></label>
                          </div>
                          {f.overtime > 0 && <span dir="ltr" className="text-xs font-semibold tabular-nums text-success">+{money(f.overtime)}</span>}
                        </div>
                      )}
                    </td>
                    <td dir="ltr" className={`tabular-nums ${adj > 0 ? "text-success" : adj < 0 ? "text-destructive" : "text-muted-foreground"}`}>{adj ? `${adj > 0 ? "+" : "−"}${money(Math.abs(adj))}` : "—"}</td>
                    <td dir="ltr" className={`tabular-nums ${f.advance ? "text-destructive" : "text-muted-foreground"}`}>{f.advance ? `−${money(f.advance)}` : "—"}</td>
                    <td dir="ltr" className={`tabular-nums ${f.insurance ? "text-destructive" : "text-muted-foreground"}`}>{f.insurance ? `−${money(f.insurance)}` : "—"}</td>
                    <td className="font-extrabold tabular-nums" data-testid={`pr-net-${r.employee_id}`}>{money(f.net)}</td>
                    <td>
                      <div className="flex items-center justify-center gap-1.5">
                        {r.paid ? <span className="rounded-full bg-success/15 px-2.5 py-0.5 text-xs font-bold text-success">مدفوع</span>
                          : <Button size="sm" variant="outline" className="h-8" onClick={() => setPaying(r)} disabled={f.net <= 0} data-testid={`pr-pay-${r.employee_id}`}>صرف</Button>}
                        <Button size="sm" variant="ghost" className="h-8 gap-1 text-primary" onClick={() => printSlips([r])} data-testid={`pr-slip-${r.employee_id}`}>
                          <ReceiptText className="h-4 w-4" /> القسيمة</Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              <tr className="border-t-2 bg-muted/40 font-extrabold">
                <td /><td className="!text-right">الإجمالي ({rows.length} موظف)</td>
                <td className="tabular-nums">{money(r2(rows.reduce((a, x) => a + n(x.r.paid?.base_salary ?? x.r.base), 0)))}</td>
                <td className="tabular-nums">{money(r2(rows.reduce((a, x) => a + x.f.absence, 0)))}</td>
                <td className="tabular-nums">{money(r2(rows.reduce((a, x) => a + x.f.allowances, 0)))}</td>
                <td className="tabular-nums">{money(r2(rows.reduce((a, x) => a + x.f.overtime, 0)))}</td>
                <td dir="ltr" className="tabular-nums">{money(r2(rows.reduce((a, x) => a + x.f.bonus - x.f.penalty, 0)))}</td>
                <td className="tabular-nums">{money(r2(rows.reduce((a, x) => a + x.f.advance, 0)))}</td>
                <td className="tabular-nums">{money(r2(rows.reduce((a, x) => a + x.f.insurance, 0)))}</td>
                <td className="tabular-nums">{money(totals.net)}</td><td />
              </tr>
            </tbody>
          </PermTable>
        </div>
      )}
      <p className="text-xs leading-6 text-muted-foreground">
        الأرقام من النظام: الأساسي والبدلات وحالة التأمين من ملف الموظف · الغياب من الحضور · البونص والجزاء المسجَّلان خلال الشهر · القسط من السلف ·
        التأمينات والإضافي من «إعدادات المرتبات». الإضافي يُكتب هنا بالساعات قبل الصرف. «صرف المسير» يصرف لكل موظف مختار مرتبه نقدًا من خزينة الفرع، كل موظف بسند خاص به.
        الموظف اليومي: أيام الشهر التي حضرها ولم تُصرف بعد × يوميته (نصف اليوم بنصف يومية)، وتُصرف كلها بسند واحد؛ اليوم غير المسجَّل حضوره لا يُصرف حتى يُسجَّل.
      </p>

      {paying === "bulk" && s && (
        <BulkPay rows={toPay} inputs={inputs} month={month} branchId={branch} branchName={branchName} total={payTotal}
          onClose={() => setPaying(null)} onDone={() => { setPaying(null); load(); }} />
      )}
      {paying && paying !== "bulk" && s && (
        <OnePay r={paying} inp={inputOf(paying.employee_id)} f={rows.find((x) => x.r.employee_id === paying.employee_id)!.f}
          month={month} branchId={branch} onClose={() => setPaying(null)} onDone={() => { setPaying(null); load(); }} />
      )}
    </div>
  );
}

/** the one call that pays a row: a monthly salary (`payroll_pay`) or the month's day wages in one voucher (`payroll_pay_daily`) */
const payRow = (r: RunRow, inp: RowInput, month: string, advance: number, pm: PaymentMethodValue | null) => (isDailyRow(r)
  ? rpc("payroll_pay_daily", {
    p_employee: r.employee_id, p_month: month, p_advance_deduct: advance, p_payment_method: pm?.method ?? "cash",
    p_reference_number: pm?.reference_number ?? null, p_transfer_to_account: pm?.transfer_to_account ?? null,
    p_transfer_from_account: pm?.transfer_from_account ?? null, p_notes: `مسير ${monthLabel(month)}`,
  })
  : rpc("payroll_pay", payArgs(r, inp, month, advance, pm)));

const payArgs = (r: RunRow, inp: RowInput, month: string, advance: number, pm: PaymentMethodValue | null) => ({
  p_employee: r.employee_id, p_month: month, p_ot_day: inp.otDay, p_ot_night: inp.otNight, p_bonuses: 0, p_deductions: 0,
  p_advance_deduct: advance, p_payment_method: pm?.method ?? "cash", p_reference_number: pm?.reference_number ?? null,
  p_transfer_to_account: pm?.transfer_to_account ?? null, p_transfer_from_account: pm?.transfer_from_account ?? null,
  p_fee_amount: pm?.fee_amount ?? 0, p_fee_on_customer: !!pm?.fee_on_customer, p_notes: `مسير ${monthLabel(month)}`,
});

function BulkPay({ rows, inputs, month, branchId, branchName, total, onClose, onDone }: {
  rows: { r: RunRow; f: Figures }[]; inputs: Record<string, RowInput>; month: string; branchId: string; branchName: string; total: number;
  onClose: () => void; onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const go = async () => {
    setBusy(true);
    const errs: string[] = [];
    let ok = 0;
    for (const { r, f } of rows) {
      const inp = inputs[r.employee_id] ?? emptyInput();
      const { error } = await payRow(r, inp, month, f.advance, null);
      if (error) errs.push(`${r.name}: ${rpcErrorText(error)}`); else ok++;
      setDone((d) => d + 1);
    }
    setBusy(false);
    if (ok) toast.success(`تم صرف ${ok} مرتب نقدًا من خزينة ${branchName}`);
    if (errs.length) toast.error(errs.join(" — "), { duration: 12000 });
    onDone();
  };
  return (
    <FormShell open onOpenChange={(o) => { if (!o && !busy) onClose(); }} icon={<Banknote className="h-5 w-5" />} tone="warning" busy={busy} testId="pr-bulk"
      title={`صرف مسير ${monthLabel(month)}`} subtitle={`${rows.length} موظف — ${branchName}`}
      primaryLabel={busy ? `جارٍ الصرف ${done} من ${rows.length}` : `صرف ${formatEGP(total)} نقدًا`} onPrimary={go}
      review={{ rows: [{ label: "الشهر", value: monthLabel(month) }, { label: "عدد الموظفين", value: String(rows.length) }, { label: "طريقة الدفع", value: "نقدي من خزينة الفرع" }], amount: total }}
      reviewBranchId={branchId}>
      <ShellField label="الموظفون">
        <div className="max-h-64 divide-y overflow-y-auto rounded-lg border text-sm">
          {rows.map(({ r, f }) => <div key={r.employee_id} className="flex justify-between gap-3 px-3 py-2"><span className="font-semibold">{r.name}</span><span className="tabular-nums">{formatEGP(f.net)}</span></div>)}
        </div>
      </ShellField>
      <p className="text-xs leading-6 text-muted-foreground">كل موظف يُصرف له بسند صرف خاص به من خزينة الفرع نقدًا. لتحويل أو محفظة اضغط «صرف» على صف الموظف.</p>
    </FormShell>
  );
}

function OnePay({ r, inp, f, month, branchId, onClose, onDone }: {
  r: RunRow; inp: RowInput; f: Figures; month: string; branchId: string; onClose: () => void; onDone: () => void;
}) {
  const net = f.net;
  const [pm, setPm] = useState<PaymentMethodValue>(emptyPaymentValue("cash"));
  const [busy, setBusy] = useState(false);
  const review = useReview(branchId);
  const base = useReviewBase(branchId);
  const go = async () => {
    const { validateTransferPayment } = await import("@/lib/paymentMethods");
    const err = net > 0 ? validateTransferPayment(pm) : null;
    if (err) return toast.error(err);
    const ok = await review({ title: `${isDailyRow(r) ? "صرف يوميات" : "صرف مرتب"} ${r.name} — ${monthLabel(month)}`,
      rows: [...base(), { label: "الموظف", value: r.name }, { label: "طريقة الدفع", value: PML[pm.method] ?? pm.method }], amount: net, amountLabel: "الصافي" });
    if (!ok) return;
    setBusy(true);
    const since = proofClock();
    const { error } = await payRow(r, inp, month, f.advance, pm);
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error));
    if (net > 0) await attachPaymentProofs([{ files: pm.proof_files, method: pm.method, amount: net }], since);
    toast.success(isDailyRow(r) ? `تم صرف يوميات ${r.name}` : `تم صرف مرتب ${r.name}`);
    onDone();
  };
  return (
    <FormShell open onOpenChange={(o) => { if (!o && !busy) onClose(); }} icon={<Banknote className="h-5 w-5" />} tone="warning" busy={busy} testId="pr-one"
      title={`${isDailyRow(r) ? "صرف يوميات" : "صرف مرتب"} ${r.name}`} subtitle={monthLabel(month)} primaryLabel={`صرف ${formatEGP(net)}`} onPrimary={go}>
      <div className="rounded-lg bg-primary/5 px-4 py-3 text-sm leading-7">
        {isDailyRow(r)
          ? <>يوميات {monthLabel(month)}: {dailyDaysText(r)} — الصافي بعد البونص والجزاء وقسط السلفة: <b className="tabular-nums">{formatEGP(net)}</b> (سند صرف واحد)</>
          : <>الصافي بعد الغياب والإضافي والتأمينات وقسط السلفة: <b className="tabular-nums">{formatEGP(net)}</b></>}
      </div>
      {net > 0 && <PaymentMethodPicker amount={net} value={pm} onChange={setPm} direction="out" otherSide="الموظف" branchId={branchId} otherFee={!isDailyRow(r)} amountIsParty />}
    </FormShell>
  );
}
