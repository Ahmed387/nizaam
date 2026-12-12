/**
 * «إعدادات المرتبات» (migration 0378, owner «نفذ» 2026-12-12): the Egyptian rates in boxes the owner changes with no
 * programming. A change applies to the next salaries paid — a salary already paid keeps what it was paid with.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FieldHint, FieldTitle } from "@/components/forms/Field";
import { DEFAULT_PAYROLL, fetchPayrollSettings, savePayrollSettings, settingsProblem, type PayrollSettings } from "@/lib/payroll";

type K = Exclude<keyof PayrollSettings, "saved">;
const Box = ({ k, label, unit, hint, s, set, step = "1" }: { k: K; label: string; unit: string; hint?: string; s: PayrollSettings; set: (v: PayrollSettings) => void; step?: string }) => (
  <div className="space-y-1.5">
    <FieldTitle>{label}</FieldTitle>
    <div className="relative">
      <Input type="number" inputMode="decimal" step={step} min={0} value={String(s[k])} data-testid={`ps-${k}`}
        onChange={(e) => set({ ...s, [k]: e.target.value === "" ? 0 : Number(e.target.value) })} className="h-10 pl-14 text-right font-bold tabular-nums" />
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{unit}</span>
    </div>
    {hint && <FieldHint>{hint}</FieldHint>}
  </div>
);

export function PayrollSettingsTab() {
  const [saved, setSaved] = useState<PayrollSettings | null>(null);
  const [s, setS] = useState<PayrollSettings>(DEFAULT_PAYROLL);
  const [busy, setBusy] = useState(false);
  useEffect(() => { fetchPayrollSettings().then((v) => { setSaved(v); setS(v); }).catch((e) => toast.error(e.message)); }, []);
  const changed = !!saved && JSON.stringify({ ...s, saved: 0 }) !== JSON.stringify({ ...saved, saved: 0 });
  const problem = settingsProblem(s);
  const save = async () => {
    setBusy(true);
    try { const v = await savePayrollSettings(s); setSaved(v); setS(v); toast.success("تم حفظ إعدادات المرتبات — تسري على المرتبات التي تُصرف بعد الآن"); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  if (!saved) return <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> جارٍ التحميل…</div>;
  const section = "rounded-xl border bg-card p-4";
  const grid = "grid gap-4 sm:grid-cols-2 xl:grid-cols-4";
  return (
    <div className="space-y-4" data-testid="payroll-settings">
      {!saved.saved && <div className="rounded-lg border border-primary/30 bg-primary/5 px-4 py-2.5 text-sm leading-7">هذه هي النسب الافتراضية حسب القانون المصري. راجعها واضغط «حفظ الإعدادات» لتثبيتها لشركتك.</div>}
      <section className={section}>
        <h3 className="mb-3 text-base font-bold leading-7">التأمينات الاجتماعية (قانون 148 لسنة 2019)</h3>
        <div className={grid}>
          <Box s={s} set={setS} k="ins_employee_pct" label="حصة الموظف" unit="%" step="0.01" hint="تُخصم من مرتب الموظف المؤمَّن عليه" />
          <Box s={s} set={setS} k="ins_company_pct" label="حصة الشركة" unit="%" step="0.01" hint="تكلفة على الشركة — لا تُخصم من الموظف" />
          <Box s={s} set={setS} k="ins_min_wage" label="الحد الأدنى لأجر الاشتراك" unit="ج.م" hint="سنة 2026" />
          <Box s={s} set={setS} k="ins_max_wage" label="الحد الأقصى لأجر الاشتراك" unit="ج.م" hint="سنة 2026 — يتغير كل يناير" />
        </div>
      </section>
      <section className={section}>
        <h3 className="mb-3 text-base font-bold leading-7">الوقت الإضافي والغياب (قانون العمل 14 لسنة 2025)</h3>
        <div className={grid}>
          <Box s={s} set={setS} k="ot_day_pct" label="الساعة الإضافية نهارًا" unit="%+" hint="أجر الساعة + هذه النسبة" />
          <Box s={s} set={setS} k="ot_night_pct" label="الساعة الإضافية ليلًا" unit="%+" hint="أجر الساعة + هذه النسبة" />
          <Box s={s} set={setS} k="month_days" label="أيام الشهر لحساب أجر الساعة" unit="يوم" hint="أجر اليوم = الأساسي ÷ هذا العدد" />
          <Box s={s} set={setS} k="day_hours" label="ساعات اليوم" unit="ساعة" step="0.5" hint="أجر الساعة = أجر اليوم ÷ هذا العدد" />
        </div>
        <p className="mt-3 text-xs leading-6 text-muted-foreground">خصم الغياب يبقى كما هو: يحسبه النظام من الحضور على أيام العمل الفعلية للموظف.</p>
      </section>
      <section className={section}>
        <h3 className="mb-3 text-base font-bold leading-7">الإجازة السنوية</h3>
        <div className={grid}>
          <Box s={s} set={setS} k="leave_first" label="السنة الأولى" unit="يوم" hint="بعد 6 أشهر من التعيين" />
          <Box s={s} set={setS} k="leave_second" label="من السنة الثانية" unit="يوم" />
          <Box s={s} set={setS} k="leave_long" label="بعد 10 سنوات أو فوق 50 سنة" unit="يوم" hint="السن من الرقم القومي" />
          <Box s={s} set={setS} k="leave_disabled" label="ذوو الإعاقة" unit="يوم" />
        </div>
      </section>
      <section className={`${section} flex flex-wrap items-center justify-between gap-3`}>
        <div>
          <h3 className="text-base font-bold leading-7">ضريبة كسب العمل</h3>
          <p className="text-xs leading-6 text-muted-foreground">غير مفعّلة — تُفعَّل بعد مراجعة الشرائح من مصدر رسمي. إلى ذلك الحين لا يُخصم شيء باسمها.</p>
        </div>
        <span className="rounded-full bg-muted px-3 py-1 text-xs font-bold">متوقفة</span>
      </section>
      <div className="flex flex-wrap items-center justify-end gap-3">
        {problem && <span className="text-sm font-semibold text-destructive" data-testid="ps-problem">{problem}</span>}
        {!problem && <span className="text-xs text-muted-foreground">أي تغيير يسري على المرتبات التي تُصرف بعد الحفظ — المرتبات المصروفة لا تتغير.</span>}
        <Button onClick={save} disabled={busy || !!problem || (!changed && !!saved.saved)} data-testid="ps-save">
          {busy ? <Loader2 className="ml-1 h-4 w-4 animate-spin" /> : <Save className="ml-1 h-4 w-4" />} حفظ الإعدادات
        </Button>
      </div>
    </div>
  );
}
