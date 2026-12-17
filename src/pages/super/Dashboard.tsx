import { useEffect, useMemo, useState } from "react";
import { PermTable } from "@/components/PermTable";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { SuperAdminLayout } from "@/components/layout/SuperAdminLayout";
import { PageHeader } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Loader2, AlertOctagon, CheckCircle2, Power, Wallet, CalendarClock, Building2, GitBranch, AlertTriangle, Send, HeartPulse } from "lucide-react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { MetricCardWithHint } from "@/components/MetricCardWithHint";
import { PlatformTelegramCard } from "@/components/super/PlatformTelegramCard";
import { PlatformAnnouncementsCard } from "@/components/super/PlatformAnnouncementsCard";
import { rpcErrorText } from "@/lib/rpcError";
import { formatEGP } from "@/lib/format";
import {
  attentionItems, lastLoginText, monthChangePct, monthLabel, subscriptionStatusText,
  type PlatformOverview, type OverviewTenant,
} from "@/lib/platformOverview";

const DT = (iso: string | null) => (iso ? new Date(iso).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" }) : "—");

/**
 * Platform owner home (owner 2026-12-17): subscriptions, usage counts and health only —
 * no sales or profit of any company (RPC super_platform_overview, 0402).
 */
export default function SuperDashboard() {
  const [ov, setOv] = useState<PlatformOverview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | "active" | "suspended">("all");

  const load = async () => {
    const { data, error } = await (supabase.rpc as any)("super_platform_overview");
    if (error) setErr(rpcErrorText(error)); else { setOv(data as PlatformOverview); setErr(null); }
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  const toggleSuspend = async (t: OverviewTenant) => {
    const suspending = !t.is_suspended;
    const { error } = await supabase.from("tenants").update({
      is_suspended: suspending,
      suspended_at: suspending ? new Date().toISOString() : null,
    }).eq("id", t.id);
    if (error) return toast.error(error.message);
    toast.success(suspending ? "تم الإيقاف" : "تم التفعيل");
    load();
  };

  const tenants = ov?.tenants ?? [];
  const attention = useMemo(() => attentionItems(tenants), [tenants]);
  const real = tenants.filter((t) => !t.is_test);
  const filtered = tenants.filter((t) => (filter === "active" ? !t.is_suspended : filter === "suspended" ? t.is_suspended : true));
  const change = ov ? monthChangePct(ov.month_total, ov.prev_month_total) : null;
  const chart = (ov?.chart ?? []).map((c) => ({ name: monthLabel(c.month), total: Number(c.total) }));

  return (
    <SuperAdminLayout>
      <PageHeader title="نظرة عامة على المنصة" subtitle="الاشتراكات والاستخدام وصحة النظام — بدون أرقام مبيعات أو أرباح الشركات" />
      {loading ? (
        <div className="flex items-center justify-center py-20"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>
      ) : err || !ov ? (
        <div className="card-elevated p-6 text-center text-destructive">{err ?? "تعذّر تحميل البيانات"}</div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
            <MetricCardWithHint label="تحصيل هذا الشهر" value={Number(ov.month_total)} icon={<Wallet />} tone="success"
              footer={change === null ? "الشهر الماضي: " + formatEGP(Number(ov.prev_month_total)) : `${change >= 0 ? "+" : ""}${change}% عن الشهر الماضي`}
              metricHint={{ meaning: "اشتراكات الشركات المدفوعة هذا الشهر.", source: "مدفوعات الاشتراكات المسجلة في المنصة.", formula: "Σ الدفعات النشطة من أول الشهر (توقيت القاهرة)" }} />
            <MetricCardWithHint label="الدخل الشهري المتوقع" value={Number(ov.expected_monthly)} icon={<CalendarClock />}
              metricHint={{ meaning: "المتوقع تحصيله شهريًا من الاشتراكات السارية.", source: "اشتراكات الشركات المدفوعة والسارية.", formula: "Σ سعر الباقة الشهري (السنوي ÷ 12) للشركات غير الموقوفة وغير التجريبية" }} />
            <MetricCardWithHint label="الشركات" value={real.length} currency={false} icon={<Building2 />}
              footer={`${ov.new_tenants_month} جديدة هذا الشهر • ${real.filter((t) => t.is_suspended).length} موقوفة`}
              metricHint={{ meaning: "عدد الشركات الحقيقية على المنصة.", source: "جدول الشركات.", formula: "كل الشركات ما عدا التجريبية" }} />
            <MetricCardWithHint label="اشتراكات تحتاج متابعة" value={Number(ov.expiring_7) + Number(ov.expired)} currency={false} icon={<AlertTriangle />} tone="warning"
              footer={`${ov.expiring_7} تنتهي خلال 7 أيام • ${ov.expired} منتهية`}
              metricHint={{ meaning: "اشتراكات قاربت على الانتهاء أو انتهت.", source: "اشتراكات الشركات.", formula: "عدد ما ينتهي خلال 7 أيام + عدد ما انتهى" }} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
            <div className="card-elevated p-4 lg:col-span-2" data-testid="attention">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-bold flex items-center gap-2"><AlertTriangle className="w-4 h-4 text-warning" /> يحتاج انتباهك</h3>
                {Number(ov.pending_branch_requests) > 0 && (
                  <Button size="sm" variant="outline" asChild>
                    <Link to="/super/branch-requests"><GitBranch className="w-3.5 h-3.5 ml-1" /> {ov.pending_branch_requests} طلب فرع بانتظار الرد</Link>
                  </Button>
                )}
              </div>
              {attention.length === 0 ? (
                <div className="text-sm text-muted-foreground py-4 text-center">كل الشركات بخير، لا شيء يحتاج تدخلك ✅</div>
              ) : (
                <ul className="divide-y max-h-80 overflow-y-auto">
                  {attention.map((a, i) => (
                    <li key={i} className="py-2 flex items-center justify-between gap-2 text-sm">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${a.severity === "high" ? "bg-destructive" : a.severity === "medium" ? "bg-warning" : "bg-muted-foreground"}`} />
                        <Link to={`/super/tenants/${a.tenantId}`} className="font-semibold hover:underline truncate">{a.tenantName}</Link>
                        <span className="text-muted-foreground">{a.text}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="card-elevated p-4" data-testid="health">
              <h3 className="font-bold flex items-center gap-2 mb-3"><HeartPulse className="w-4 h-4 text-primary" /> صحة النظام</h3>
              <ul className="space-y-2 text-sm">
                <li className="flex justify-between"><span>بوت التليجرام</span>
                  {ov.health.bot_ok_at && !ov.health.bot_error ? <span className="text-success">يعمل</span> : <span className="text-destructive">{ov.health.bot_error ? "به مشكلة" : "غير مُجهّز"}</span>}</li>
                <li className="flex justify-between"><span>رسائل بانتظار الإرسال</span><span>{ov.health.tg_waiting}</span></li>
                <li className="flex justify-between"><span>رسائل فشلت</span><span className={ov.health.tg_failed ? "text-destructive" : ""}>{ov.health.tg_failed}</span></li>
                <li className="flex justify-between"><span>آخر تقرير يومي أُرسل</span><span>{DT(ov.health.last_daily_report)}</span></li>
                {ov.health.last_daily_error && <li className="text-xs text-destructive">آخر خطأ في التقرير اليومي: {ov.health.last_daily_error}</li>}
              </ul>
            </div>
          </div>

          <div className="card-elevated p-4 mb-6">
            <h3 className="font-bold mb-3">تحصيل الاشتراكات — آخر 12 شهر</h3>
            <div className="h-56" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chart}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} width={60} />
                  <Tooltip formatter={(v: any) => formatEGP(Number(v))} />
                  <Bar dataKey="total" name="التحصيل" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <PlatformAnnouncementsCard />
          <PlatformTelegramCard />

          <div className="card-elevated p-4">
            <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
              <h3 className="font-bold">كل الشركات</h3>
              <div className="flex gap-1">
                {(["all", "active", "suspended"] as const).map((f) => (
                  <Button key={f} size="sm" variant={filter === f ? "default" : "outline"} onClick={() => setFilter(f)}>
                    {f === "all" ? "الكل" : f === "active" ? "النشطة" : "الموقوفة"}
                  </Button>
                ))}
                <Button size="sm" variant="outline" asChild><Link to="/super/tenants">إدارة شاملة</Link></Button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <PermTable className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="text-right px-3 py-2">الشركة</th>
                    <th className="text-right px-3 py-2">الباقة</th>
                    <th className="text-right px-3 py-2">الاشتراك</th>
                    <th className="text-right px-3 py-2">آخر دخول</th>
                    <th className="text-right px-3 py-2">المستخدمين</th>
                    <th className="text-right px-3 py-2">الفروع</th>
                    <th className="text-right px-3 py-2">تليجرام</th>
                    <th className="text-right px-3 py-2">جهّز شركتك</th>
                    <th className="text-right px-3 py-2">الحالة</th>
                    <th className="text-right px-3 py-2">إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((t) => (
                    <tr key={t.id} className="border-t">
                      <td className="px-3 py-2">
                        <Link to={`/super/tenants/${t.id}`} className="font-semibold hover:underline">{t.name}</Link>
                        {t.is_test && <Badge variant="outline" className="mr-1 text-[10px]">تجريبية</Badge>}
                        <div className="text-xs text-muted-foreground" dir="ltr">{t.slug}</div>
                      </td>
                      <td className="px-3 py-2">{t.plan ?? "—"}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div>{subscriptionStatusText(t)}</div>
                        {t.ends_on && !t.unlimited && <div className="text-xs text-muted-foreground">حتى {new Date(t.ends_on).toLocaleDateString("ar-EG")}</div>}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">{lastLoginText(t.last_login)}</td>
                      <td className="px-3 py-2 tabular-nums">{t.users}{t.max_users ? ` / ${t.max_users}` : ""}</td>
                      <td className="px-3 py-2 tabular-nums">{t.branches}{t.max_branches ? ` / ${t.max_branches}` : ""}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {t.tg_owner ? <span className="text-success inline-flex items-center gap-1"><Send className="w-3 h-3" /> مربوط</span> : <span className="text-muted-foreground">غير مربوط</span>}
                        {t.tg_group && <div className="text-xs text-muted-foreground">+ المجموعة</div>}
                      </td>
                      <td className="px-3 py-2 tabular-nums">{t.setup ? `${t.setup.done} من ${t.setup.total}` : "—"}</td>
                      <td className="px-3 py-2">
                        {t.is_suspended
                          ? <Badge className="bg-destructive text-destructive-foreground"><AlertOctagon className="w-3 h-3 ml-1" /> موقوفة</Badge>
                          : <Badge className="bg-success text-success-foreground"><CheckCircle2 className="w-3 h-3 ml-1" /> نشطة</Badge>}
                      </td>
                      <td className="px-3 py-2">
                        <Button size="sm" variant={t.is_suspended ? "default" : "outline"}
                          className={t.is_suspended ? "bg-success text-success-foreground hover:bg-success/90" : "text-destructive border-destructive/40"}
                          onClick={() => toggleSuspend(t)}>
                          <Power className="w-3.5 h-3.5 ml-1" /> {t.is_suspended ? "تفعيل" : "إيقاف"}
                        </Button>
                      </td>
                    </tr>
                  ))}
                  {filtered.length === 0 && (
                    <tr><td colSpan={10} className="text-center py-8 text-muted-foreground">لا توجد شركات</td></tr>
                  )}
                </tbody>
              </PermTable>
            </div>
          </div>
        </>
      )}
    </SuperAdminLayout>
  );
}
