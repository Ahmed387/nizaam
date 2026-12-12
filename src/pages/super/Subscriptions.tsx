/**
 * Platform owner → «الاشتراكات» (migration 0334, owner 2026-12-05 «عاوز ابقي شايف مجموع الاشتراكات للشركات كام وباجمالي كام»):
 * how many companies have a running paid subscription (per plan, monthly / yearly), what was collected in a period / this month /
 * this year / ever, the payments of the period and the subscriptions ending in the next 30 days with the owner's phone.
 * Reads `super_subscription_totals(from, to)` only (super admin).
 */
import { FieldTitle } from "@/components/forms/Field";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { SuperAdminLayout } from "@/components/layout/SuperAdminLayout";
import { PageHeader } from "@/components/layout/AppShell";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Loader2, RefreshCw } from "lucide-react";
import { PermTable } from "@/components/PermTable";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { rpcErrorText } from "@/lib/rpcError";
import { statusLabel } from "@/lib/plans";
import { cycleLabel, methodLabel } from "@/lib/subscriptionPay";

interface Totals {
  from: string; to: string; active: number;
  by_plan: { plan: string; monthly: number; yearly: number; count: number }[];
  period_total: number; period_count: number; month_total: number; year_total: number; all_total: number;
  payments: { id: string; number: string; tenant: string; tenant_id: string; plan: string; cycle: string; starts_on: string; ends_on: string;
    amount: number; method: string; to_account: string | null; reference: string | null; paid_at: string; status: string }[];
  upcoming: { tenant_id: string; tenant: string; plan: string; cycle: string; ends_on: string; days_left: number; renew_amount: number;
    status: string; owner: string | null; phone: string | null }[];
}

const money = (n: number | null | undefined) => Number(n ?? 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
const monthStart = () => `${today().slice(0, 8)}01`;
const when = (iso: string) => new Date(iso).toLocaleString("ar-EG", { timeZone: "Africa/Cairo", dateStyle: "short", timeStyle: "short" });

function Card({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card-elevated p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-2xl font-extrabold tabular-nums">{value}</div>
      {sub && <div className="text-xs text-muted-foreground mt-1">{sub}</div>}
    </div>
  );
}

export default function SuperSubscriptions() {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [t, setT] = useState<Totals | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    const { data, error } = await (supabase.rpc as any)("super_subscription_totals", { p_from: from || null, p_to: to || null });
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error));
    setT(data as Totals);
  }, [from, to]);
  useEffect(() => { load(); }, [load]);

  return (
    <SuperAdminLayout>
      <PageHeader title="الاشتراكات" subtitle="عدد الشركات المشتركة وإجمالي ما تم تحصيله" />
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <div><FieldTitle>من</FieldTitle><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><FieldTitle>إلى</FieldTitle><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <Button variant="outline" onClick={load} disabled={busy}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} تحديث</Button>
      </div>
      {!t ? <Loader2 className="w-6 h-6 animate-spin" /> : (
        <div className="grid gap-5" data-testid="sub-totals">
          <div className="grid gap-3 grid-cols-2 md:grid-cols-5">
            <Card label="شركات مشتركة الآن" value={String(t.active)} sub="اشتراك مدفوع لم ينتهِ" />
            <Card label="المحصّل في الفترة" value={`${money(t.period_total)} ج.م`} sub={`${t.period_count} دفعة — ${t.from} ← ${t.to}`} />
            <Card label="المحصّل هذا الشهر" value={`${money(t.month_total)} ج.م`} />
            <Card label="المحصّل هذا العام" value={`${money(t.year_total)} ج.م`} />
            <Card label="الإجمالي منذ البداية" value={`${money(t.all_total)} ج.م`} />
          </div>

          <section className="card-elevated p-4">
            <h2 className="font-extrabold mb-2">الشركات حسب الباقة</h2>
            {t.by_plan.length === 0 ? <div className="text-sm text-muted-foreground">لا توجد اشتراكات مدفوعة حالياً.</div> : (
              <PermTable permTable="sub_by_plan" className="w-full text-sm"><thead><tr className="text-muted-foreground"><th className="text-right p-1">الباقة</th><th className="p-1">شهري</th><th className="p-1">سنوي</th><th className="p-1">الإجمالي</th></tr></thead>
                <tbody>{t.by_plan.map((r) => <tr key={r.plan} className="border-t"><td className="p-1 font-bold">{r.plan}</td><td className="p-1 text-center tabular-nums">{r.monthly}</td><td className="p-1 text-center tabular-nums">{r.yearly}</td><td className="p-1 text-center tabular-nums font-bold">{r.count}</td></tr>)}</tbody>
              </PermTable>
            )}
          </section>

          <section className="card-elevated p-4" data-testid="sub-upcoming">
            <h2 className="font-extrabold mb-2">تنتهي خلال 30 يوماً</h2>
            {t.upcoming.length === 0 ? <div className="text-sm text-muted-foreground">لا يوجد.</div> : (
              <PermTable permTable="sub_upcoming" className="w-full text-sm"><thead><tr className="text-muted-foreground"><th className="text-right p-1">الشركة</th><th className="p-1">الباقة</th><th className="p-1">تنتهي</th><th className="p-1">متبقٍ</th><th className="p-1">مبلغ التجديد</th><th className="p-1">صاحب الشركة</th><th className="p-1">الحالة</th></tr></thead>
                <tbody>{t.upcoming.map((u) => (
                  <tr key={u.tenant_id} className="border-t">
                    <td className="p-1 font-bold"><Link className="underline" to={`/super/tenants/${u.tenant_id}`}>{u.tenant}</Link></td>
                    <td className="p-1 text-center">{u.plan} ({cycleLabel(u.cycle)})</td>
                    <td className="p-1 text-center tabular-nums">{u.ends_on}</td>
                    <td className={`p-1 text-center tabular-nums ${u.days_left <= 5 ? "text-destructive font-bold" : ""}`}>{u.days_left} يوم</td>
                    <td className="p-1 text-center tabular-nums">{money(u.renew_amount)}</td>
                    <td className="p-1 text-center">{u.owner ?? "—"} {u.phone ? <span dir="ltr">{u.phone}</span> : null}</td>
                    <td className="p-1 text-center"><Badge variant="outline">{statusLabel(u.status)}</Badge></td>
                  </tr>))}</tbody>
              </PermTable>
            )}
          </section>

          <section className="card-elevated p-4" data-testid="sub-payments-list">
            <h2 className="font-extrabold mb-2">دفعات الفترة</h2>
            {t.payments.length === 0 ? <div className="text-sm text-muted-foreground">لا توجد دفعات في الفترة.</div> : (
              <PermTable permTable="sub_payments" className="w-full text-sm"><thead><tr className="text-muted-foreground"><th className="text-right p-1">الرقم</th><th className="p-1">الشركة</th><th className="p-1">الباقة</th><th className="p-1">الفترة</th><th className="p-1">المبلغ</th><th className="p-1">الطريقة</th><th className="p-1">وقت الدفع</th><th className="p-1">الحالة</th></tr></thead>
                <tbody>{t.payments.map((p) => (
                  <tr key={p.id} className={`border-t ${p.status === "cancelled" ? "opacity-60" : ""}`}>
                    <td className="p-1" dir="ltr">{p.number}</td>
                    <td className="p-1 text-center"><Link className="underline" to={`/super/tenants/${p.tenant_id}`}>{p.tenant}</Link></td>
                    <td className="p-1 text-center">{p.plan} ({cycleLabel(p.cycle)})</td>
                    <td className="p-1 text-center tabular-nums">{p.starts_on} ← {p.ends_on}</td>
                    <td className="p-1 text-center tabular-nums font-bold">{money(p.amount)}</td>
                    <td className="p-1 text-center">{methodLabel(p.method)}{p.to_account ? <> على <span dir="ltr">{p.to_account}</span></> : null}</td>
                    <td className="p-1 text-center">{when(p.paid_at)}</td>
                    <td className="p-1 text-center">{p.status === "cancelled" ? "ملغاة" : "سارية"}</td>
                  </tr>))}</tbody>
              </PermTable>
            )}
          </section>
        </div>
      )}
    </SuperAdminLayout>
  );
}
