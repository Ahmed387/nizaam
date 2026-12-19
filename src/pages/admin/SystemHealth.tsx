import { useEffect, useRef, useState } from "react";
import { PermTable } from "@/components/PermTable";
import { AdminLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { IntegrityAuditPanel } from "@/components/IntegrityAuditPanel";
import { StaffBehaviorAuditPanel } from "@/components/StaffBehaviorAuditPanel";
import { BackgroundJobsCard } from "@/components/BackgroundJobsCard";
import { GlReconciliationPanel } from "@/components/GlReconciliationPanel";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Loader2, CheckCircle2, XCircle, RefreshCcw, AlertTriangle, TrendingUp, Wallet, Radio, Lightbulb } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import { fetchProfitWindow } from "@/lib/profitEngine";
import { OrphanedBatchesCheck } from "@/components/OrphanedBatchesCheck";
import { SystemAuditWidgets } from "@/components/SystemAuditWidgets";
import { PartnerContributionAlerts } from "@/components/PartnerContributionAlerts";
import { checkedText } from "@/lib/systemChecks";



type Health = any;
type PartnerNet = { id: string; name: string; tenant_id: string; capital_pct: number; operating_pct: number; net_share: number };

const fmt = (n: any) => Number(n || 0).toLocaleString("en-EG", { maximumFractionDigits: 2 });

const POLL_MS = 30_000;

function StatusPill({ ok, label }: { ok: boolean; label?: string }) {
  return ok ? (
    <Badge className="bg-success/15 text-success border-success/30 gap-1"><CheckCircle2 className="w-3 h-3" />{label ?? "تمام"}</Badge>
  ) : (
    <Badge className="bg-destructive/15 text-destructive border-destructive/30 gap-1"><XCircle className="w-3 h-3" />{label ?? "توجد مشكلة"}</Badge>
  );
}

// Friendly "how to fix" text per issue key
type IssueItem = { title: string; how: string };

export default function SystemHealth() {
  const [data, setData] = useState<Health | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [netByTenant, setNetByTenant] = useState<Record<string, number>>({});
  const [partnerNets, setPartnerNets] = useState<PartnerNet[]>([]);
  const [lastRun, setLastRun] = useState<Date | null>(null);
  const [anomalyRunning, setAnomalyRunning] = useState(false);
  const [anomalyCount, setAnomalyCount] = useState<number | null>(null);
  const runningRef = useRef(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // «فحص دلوقتي»: ask the background job, then read again every 5 s until the new result lands (≤ 3 min)
  const runNow = async () => {
    setPending(true);
    const { error } = await supabase.rpc("system_health_request" as any);
    if (error) { setPending(false); toast({ title: "لم نستطع نطلب الفحص", description: error.message, variant: "destructive" }); return; }
    const start = Date.now();
    const asked = new Date();
    while (Date.now() - start < 180_000) {
      await new Promise((r) => setTimeout(r, 5_000));
      const { data } = await supabase.rpc("system_health_get" as any);
      const d = data as any;
      if (d && !d.pending && d.checked_at && new Date(d.checked_at).getTime() >= asked.getTime() - 60_000) { await load(true); return; }
    }
    setPending(false);
  };

  const runAnomalies = async () => {
    setAnomalyRunning(true);
    const { data: n, error } = await supabase.rpc("detect_anomalies" as any);
    setAnomalyRunning(false);
    if (error) {
      toast({ title: "لم نستطع نفحص الحركات", description: error.message, variant: "destructive" });
      return;
    }
    setAnomalyCount(Number(n || 0));
  };


  const loadPartnerNet = async () => {
    const from = new Date("2020-01-01");
    const to = new Date();
    const prevFrom = new Date("2019-01-01");
    const prevTo = new Date("2019-12-31");
    const { data: partners } = await supabase
      .from("equity_partners")
      .select("id, name, tenant_id, capital_share, operating_share, is_active")
      .eq("is_active", true);
    const tenantIds = Array.from(new Set((partners ?? []).map((p: any) => p.tenant_id)));
    const nets: Record<string, number> = {};
    await Promise.all(
      tenantIds.map(async (tid) => {
        try {
          const w = await fetchProfitWindow({ tenantId: tid, range: { from, to, prevFrom, prevTo } as any });
          nets[tid] = w.totals.net;
        } catch { nets[tid] = 0; }
      })
    );
    setNetByTenant(nets);
    setPartnerNets(
      (partners ?? []).map((p: any) => ({
        id: p.id,
        name: p.name,
        tenant_id: p.tenant_id,
        capital_pct: Number(p.capital_share) * 100,
        operating_pct: Number(p.operating_share) * 100,
        net_share: (nets[p.tenant_id] ?? 0) * Number(p.operating_share),
      }))
    );
  };

  const load = async (silent = false) => {
    if (runningRef.current) return;
    runningRef.current = true;
    if (!silent) setLoading(true);
    setErr(null);
    try {
      // saved result of the background run (0233): system_health_check takes ≈ 9 s live, over the 8 s limit
      const [{ data, error }] = await Promise.all([
        supabase.rpc("system_health_get" as any),
        loadPartnerNet(),
      ]);
      if (error) {
        setErr(error.message);
        if (!silent) toast({ title: "الفحص وقع", description: error.message, variant: "destructive" });
      } else {
        const d = data as any;
        setData(d?.result ?? null);
        setSavedAt(d?.checked_at ?? null);
        setPending(!!d?.pending);
        setErr(d?.error ?? null);
        setLastRun(new Date());
      }
    } finally {
      runningRef.current = false;
      setLoading(false);
    }
  };

  // Initial + realtime
  useEffect(() => {
    load();

    // Realtime: refetch when any accounting-affecting table changes
    const channel = supabase
      .channel("system-health-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "journal_entries" }, () => load(true))
      .on("postgres_changes", { event: "*", schema: "public", table: "journal_entry_lines" }, () => load(true))
      .on("postgres_changes", { event: "*", schema: "public", table: "invoices" }, () => load(true))
      .on("postgres_changes", { event: "*", schema: "public", table: "treasury" }, () => load(true))
      .on("postgres_changes", { event: "*", schema: "public", table: "partner_transactions" }, () => load(true))
      .on("postgres_changes", { event: "*", schema: "public", table: "equity_partners" }, () => load(true))
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shares = (data?.partner_shares ?? []) as any[];
  const tb = (data?.trial_balance ?? []) as any[];
  const pb = (data?.partner_balance_match ?? []) as any[];
  const inv = data?.invoices ?? {};
  const orphans = data?.orphans ?? {};
  const tenants = (data?.tenants ?? []) as any[];
  const profits = (data?.partner_profit_snapshot ?? []) as any[];
  const cashRec = (data?.cash_reconciliation ?? []) as any[];

  // Issues in colloquial Arabic + explicit "اعمل إيه"
  const issues: IssueItem[] = [
    ...shares.filter(s => !s.ok).map(s => ({
      title: `نسب الشركاء في الشركة ${s.tenant_id?.slice(0,8)} لا تساوي 100% (رأس المال: ${s.capital_pct}%، التشغيل: ${s.operating_pct}%)`,
      how: "أي: ادخل على «إدارة الشركاء» وعدّل النسب حتى مجموع رأس المال = 100% ومجموع التشغيل = 100%.",
    })),
    ...tb.filter(t => !t.ok).map(t => ({
      title: `ميزان المراجعة غير متوازن —يوجد فرق ${fmt(t.diff)} جنيه بين المدين والدائن`,
      how: "أي: انتقل إلى «القيود اليومية» وابحث عن آخر قيد تم تسجيله، فغالباً يوجد قيد ناقص الطرف. وإن لم تعرف السبب فتواصل مع الدعم الفني.",
    })),
    ...pb.filter(p => !p.ok).map(p => ({
      title: `رصيد الشريك ${p.name} في الجدول (${fmt(p.stored_balance)}) لا يساوي مجموع حركاته (${fmt(p.computed_from_tx)})`,
      how: "أي: ادخل صفحة الشريك واعمل «إعادة حساب الرصيد» — لو المشكلة فضلت، معناها توجد حركة ناقصة أو مكررة، افتح كشف حساب الشريك وراجع الحركات.",
    })),
    ...cashRec.filter(c => !c.ok).map(c => ({
      title: `🚨 فرق في النقد! الخزينة الفعلية معها (${fmt(c.physical_cash)}) والدفاتر تقول (${fmt(c.gl_cash)}) — الفرق ${fmt(c.diff)} جنيه`,
      how: "أي: هذا أخطر تنبيه. افتح «ملخص الخزائن» وراجع آخر الحركات، وقارنها بالقيود في الأستاذ العام حساب 1100. غالباً توجد حركة نقدية تم تسجيلها في مكان من غير الآخر.",
    })),
    ...(Number(orphans.orphan_invoice_items||0) > 0 ? [{
      title: `يوجد ${orphans.orphan_invoice_items} عناصر فواتير ليس لها فاتورة أصلية (يتيمة)`,
      how: "أي: هذه بيانات قديمة تُركت بالخطأ، تواصل مع الدعم الفني لتنظيفها.",
    }] : []),
    ...(Number(orphans.orphan_journal_lines||0) > 0 ? [{
      title: `يوجد ${orphans.orphan_journal_lines} سطور قيود يومية ليس لها قيد أصلي`,
      how: "أي: نفس ما فوق، هذه بيانات محتاجة تنظيف من الدعم.",
    }] : []),
    ...(Number(orphans.orphan_payments||0) > 0 ? [{
      title: `يوجد ${orphans.orphan_payments} دفعات ليس لها فاتورة`,
      how: "أي: راجع صفحة الدفعات ودور على الدفعات التي غير مربوطة بفاتورة، وإما تربطها أو تحذفها.",
    }] : []),
    ...(Number(orphans.orphan_partner_tx||0) > 0 ? [{
      title: `يوجد ${orphans.orphan_partner_tx} حركات شركاء ليس لها شريك`,
      how: "أي: تواصل مع الدعم لأن بيانات قديمة محتاجة تنظيف.",
    }] : []),
    ...(Number(orphans.products_without_tenant||0) > 0 ? [{
      title: `يوجد ${orphans.products_without_tenant} منتجات غير مربوطة بشركة`,
      how: "أي: ادخل على المخزون وراجع هذه المنتجات، وإما تعدّلها أو تحذفها.",
    }] : []),
    ...(Number(inv.overpaid_invoices||0) > 0 ? [{
      title: `يوجد ${inv.overpaid_invoices} فواتير مدفوعة أكثر من قيمتها`,
      how: "أي: افتح «الفواتير» وفلتر على المدفوعة زيادة، وارجع للعميل الأموال الزيادة أو صحح المبلغ المسجّل.",
    }] : []),
    ...(Number(inv.negative_total||0) > 0 ? [{
      title: `يوجد ${inv.negative_total} فواتير إجماليها بالسالب`,
      how: "أي: هذا خطأ منطقي، افتح هذه الفواتير وصحح الكميات والأسعار.",
    }] : []),
  ];

  return (
    <AdminLayout>
      <div dir="rtl" className="text-right space-y-4">
        <PageHeader
          title="فحص النظام"
          subtitle="يراجع لك كل شيء تلقائي: الحسابات، الخزينة، الشركاء، الفواتير — لحظة بلحظة"
          actions={
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="gap-1.5 border-success/40 bg-success/5 text-success">
                <Radio className="w-3 h-3 animate-pulse" />
                تحديث تلقائي
              </Badge>
              <span className="text-xs text-muted-foreground">{pending ? "الفحص نشط في الخلفية…" : checkedText(savedAt)}</span>
              <Button size="sm" variant="outline" onClick={runNow} disabled={loading || pending}>
                {loading || pending ? <Loader2 className="w-4 h-4 animate-spin ml-2" /> : <RefreshCcw className="w-4 h-4 ml-2" />}
                فحص الآن
              </Button>
            </div>
          }
        />

        {/* Automatic integrity checks of the unified ledger, documents, till, stock and journal (Step 6C) */}
        <BackgroundJobsCard />
        <IntegrityAuditPanel />
        <StaffBehaviorAuditPanel />
        <GlReconciliationPanel />

        {/* Intro */}
        <div className="rounded-2xl border border-primary/30 bg-primary/5 p-4 flex items-start gap-3">
          <Lightbulb className="w-5 h-5 text-primary shrink-0 mt-0.5" />
          <div className="text-sm leading-relaxed">
            <div className="font-bold text-primary mb-1">ماذا تفعل هذه الصفحة؟</div>
            <p className="text-muted-foreground">
يفحص النظام نفسه تلقائياً كل فترة، ويبلغك إذا وُجد خطأ في الحسابات أو الخزينة أو أرصدة الشركاء.
              لو لقيت أي مشكلة، هتكتبهالك بالتفصيل و<span className="font-semibold text-foreground">ستخبرك ماذا تفعل لحلها</span>.
              يحدث التحديث تلقائيًا كل نصف دقيقة، وكذلك بمجرد حدوث أي حركة في الفواتير أو القيود أو الخزينة.
            </p>
          </div>
        </div>

        {err && <Card><CardContent className="p-4 text-destructive">توجد مشكلة في الفحص: {err}</CardContent></Card>}

        <PartnerContributionAlerts mode="monthly" />

        <SystemAuditWidgets />


        {/* Summary */}
        <Card className={issues.length === 0 ? "border-success/40" : "border-warning/50"}>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>الملخص العام</CardTitle>
            {loading && !data ? <Loader2 className="w-4 h-4 animate-spin" /> :
              <StatusPill ok={issues.length === 0} label={issues.length === 0 ? "كله تمام 👌" : `${issues.length} مشكلة محتاجة انتباه`} />}
          </CardHeader>
          <CardContent>
            {issues.length === 0 ? (
              <div className="text-success text-sm flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5" />
                <span className="font-semibold">مبروك — النظام نشط مثل الفل ولا يوجد أي مشاكل.</span>
              </div>
            ) : (
              <ul className="space-y-3">
                {issues.map((it, i) => (
                  <li key={i} className="rounded-lg border border-warning/30 bg-warning/5 p-3">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-5 h-5 text-warning shrink-0 mt-0.5" />
                      <div className="space-y-1.5 flex-1">
                        <div className="font-semibold text-sm">{it.title}</div>
                        <div className="text-xs text-muted-foreground leading-relaxed">{it.how}</div>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {/* Partner shares */}
        <Card>
          <CardHeader>
            <CardTitle>1. نسب الشركاء</CardTitle>
            <p className="text-xs text-muted-foreground mt-1">يجب مجموع نسب كل شركة = 100% (رأس مال + تشغيل).</p>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <PermTable className="w-full text-sm">
              <thead className="bg-muted/40"><tr className="text-right"><th className="p-2">الشركة</th><th className="p-2">رأس المال</th><th className="p-2">التشغيل</th><th className="p-2">عدد الشركاء</th><th className="p-2">الحالة</th></tr></thead>
              <tbody>
                {shares.map((s, i) => (
                  <tr key={i} className="border-t">
                    <td className="p-2 font-mono text-xs">{s.tenant_id?.slice(0,8)}…</td>
                    <td className="p-2 font-mono">{s.capital_pct}%</td>
                    <td className="p-2 font-mono">{s.operating_pct}%</td>
                    <td className="p-2">{s.partners_count}</td>
                    <td className="p-2"><StatusPill ok={s.ok} /></td>
                  </tr>
                ))}
                {shares.length === 0 && <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">لا يوجد شركاء حتى الآن</td></tr>}
              </tbody>
            </PermTable>
          </CardContent>
        </Card>

        {/* Trial balance */}
        <Card>
          <CardHeader>
            <CardTitle>2. ميزان المراجعة</CardTitle>
            <p className="text-xs text-muted-foreground mt-1">في المحاسبة الصح: المدين يجب أن يساوي الدائن. لو يوجد فرق يبقى يوجد قيد خطأ.</p>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <PermTable className="w-full text-sm">
              <thead className="bg-muted/40"><tr className="text-right"><th className="p-2">الشركة</th><th className="p-2">مدين</th><th className="p-2">دائن</th><th className="p-2">الفرق</th><th className="p-2">القيود</th><th className="p-2">الحالة</th></tr></thead>
              <tbody>
                {tb.map((t, i) => (
                  <tr key={i} className="border-t">
                    <td className="p-2 font-mono text-xs">{t.tenant_id?.slice(0,8)}…</td>
                    <td className="p-2 font-mono">{fmt(t.debits)}</td>
                    <td className="p-2 font-mono">{fmt(t.credits)}</td>
                    <td className={`p-2 font-mono ${Number(t.diff)!==0 ? "text-destructive" : ""}`}>{fmt(t.diff)}</td>
                    <td className="p-2">{t.entries}</td>
                    <td className="p-2"><StatusPill ok={t.ok} /></td>
                  </tr>
                ))}
                {tb.length === 0 && <tr><td colSpan={6} className="p-4 text-center text-muted-foreground">لا توجد قيود مرحّلة حتى الآن</td></tr>}
              </tbody>
            </PermTable>
          </CardContent>
        </Card>

        {/* Cash Reconciliation — CRITICAL */}
        <Card className={cashRec.some(c => !c.ok) ? "border-destructive border-2 shadow-lg shadow-destructive/20" : "border-success/40"}>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <Wallet className={`w-5 h-5 ${cashRec.some(c => !c.ok) ? "text-destructive animate-pulse" : "text-success"}`} />
              3. مطابقة النقد (الخزينة الفعلية مع الدفاتر)
            </CardTitle>
            {cashRec.length > 0 && (
              <StatusPill ok={cashRec.every(c => c.ok)} label={cashRec.every(c => c.ok) ? "متطابق ✓" : "يوجد فرق!"} />
            )}
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <div className="p-3 text-xs text-muted-foreground bg-muted/20 border-b">
              الأموال التي في الخزينة على أرض الواقع يجب أن تكون هي نفسها الذي مسجلة في دفتر الأستاذ (حساب النقدية 1100 + حساب البنك والمحافظ 1110). أي فرق أي توجد حركة تم تسجيلها في مكان ونسينا نسجلها في الآخر.
            </div>
            <PermTable className="w-full text-sm">
              <thead className="bg-muted/40">
                <tr className="text-right">
                  <th className="p-2">الشركة</th>
                  <th className="p-2">الدفاتر (1100 + 1110)</th>
                  <th className="p-2">الخزينة الفعلية</th>
                  <th className="p-2">الفرق</th>
                  <th className="p-2">الحالة</th>
                </tr>
              </thead>
              <tbody>
                {cashRec.map((c, i) => (
                  <tr key={i} className={`border-t ${!c.ok ? "bg-destructive/5" : ""}`}>
                    <td className="p-2 font-mono text-xs">{c.tenant_id?.slice(0, 8)}…</td>
                    <td className="p-2 font-mono">{fmt(c.gl_cash)}</td>
                    <td className="p-2 font-mono">{fmt(c.physical_cash)}</td>
                    <td className={`p-2 font-mono font-bold ${!c.ok ? "text-destructive" : "text-success"}`}>{fmt(c.diff)}</td>
                    <td className="p-2"><StatusPill ok={c.ok} /></td>
                  </tr>
                ))}
                {cashRec.length === 0 && (
                  <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">لا توجد بيانات نقدية حتى الآن</td></tr>
                )}
              </tbody>
            </PermTable>
          </CardContent>
        </Card>

        {/* Partner balances */}
        <Card>
          <CardHeader>
            <CardTitle>4. أرصدة الشركاء (تطابق مع الحركات)</CardTitle>
            <p className="text-xs text-muted-foreground mt-1">الرصيد المخزّن للشريك يجب أن يطابق مجموع حركاته (مساهمات - مسحوبات + أرباح).</p>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <PermTable className="w-full text-sm">
              <thead className="bg-muted/40"><tr className="text-right"><th className="p-2">الشريك</th><th className="p-2">الرصيد المسجّل</th><th className="p-2">المحسوب من الحركات</th><th className="p-2">الفرق</th><th className="p-2">الحالة</th></tr></thead>
              <tbody>
                {pb.map((p, i) => {
                  const diff = Number(p.stored_balance) - Number(p.computed_from_tx);
                  return (
                    <tr key={i} className="border-t">
                      <td className="p-2">{p.name}</td>
                      <td className="p-2 font-mono">{fmt(p.stored_balance)}</td>
                      <td className="p-2 font-mono">{fmt(p.computed_from_tx)}</td>
                      <td className={`p-2 font-mono ${diff!==0?"text-destructive":""}`}>{fmt(diff)}</td>
                      <td className="p-2"><StatusPill ok={p.ok} /></td>
                    </tr>
                  );
                })}
                {pb.length === 0 && <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">لا يوجد شركاء حتى الآن</td></tr>}
              </tbody>
            </PermTable>
          </CardContent>
        </Card>

        {/* Invoices + orphans */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card>
            <CardHeader>
              <CardTitle>5. الفواتير — سليمة ولا فيها مشكلة</CardTitle>
              <p className="text-xs text-muted-foreground mt-1">لو توجد فواتير مدفوعة زيادة أو إجمالي بالسالب، يجب أن تتراجع.</p>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex justify-between"><span>عدد الفواتير النشطة</span><span className="font-mono">{inv.total_active_invoices ?? 0}</span></div>
              <div className="flex justify-between"><span>مدفوعة أكثر من قيمتها</span><span className={`font-mono ${Number(inv.overpaid_invoices||0)>0?"text-destructive":"text-success"}`}>{inv.overpaid_invoices ?? 0}</span></div>
              <div className="flex justify-between"><span>إجماليها بالسالب</span><span className={`font-mono ${Number(inv.negative_total||0)>0?"text-destructive":"text-success"}`}>{inv.negative_total ?? 0}</span></div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>6. بيانات يتيمة</CardTitle>
              <p className="text-xs text-muted-foreground mt-1">أي رقم أكبر من صفر معناه توجد بيانات قديمة محتاجة تنظيف.</p>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {Object.entries(orphans as any).map(([k, v]: any) => (
                <div key={k} className="flex justify-between">
                  <span className="text-xs">{k}</span>
                  <span className={`font-mono ${Number(v)>0?"text-destructive":"text-success"}`}>{v}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>

        {/* Tenants overview */}
        <Card>
          <CardHeader>
            <CardTitle>7. نظرة سريعة على الشركات</CardTitle>
            <p className="text-xs text-muted-foreground mt-1">كل شركة مسجّلة في النظام وأرقامها الأساسية.</p>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <PermTable className="w-full text-sm">
              <thead className="bg-muted/40"><tr className="text-right"><th className="p-2">الشركة</th><th className="p-2">الفروع</th><th className="p-2">الشركاء</th><th className="p-2">الفواتير النشطة</th><th className="p-2">القيود المرحّلة</th></tr></thead>
              <tbody>
                {tenants.map((t: any) => (
                  <tr key={t.id} className="border-t">
                    <td className="p-2">{t.name}</td>
                    <td className="p-2">{t.active_branches}</td>
                    <td className="p-2">{t.active_partners}</td>
                    <td className="p-2">{t.active_invoices}</td>
                    <td className="p-2">{t.posted_entries}</td>
                  </tr>
                ))}
              </tbody>
            </PermTable>
          </CardContent>
        </Card>

        {/* Partner profit snapshot */}
        <Card>
          <CardHeader>
            <CardTitle>8. أرباح الشركاء — الأرقام تفصيلي</CardTitle>
            <p className="text-xs text-muted-foreground mt-1">ما كل شريك ضعه، سحبه، جاله أرباح، ورصيده الآن.</p>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <PermTable className="w-full text-sm">
              <thead className="bg-muted/40"><tr className="text-right"><th className="p-2">الشريك</th><th className="p-2">نسبة التشغيل</th><th className="p-2">مساهمات</th><th className="p-2">مسحوبات</th><th className="p-2">أرباح موزّعة</th><th className="p-2">الرصيد الآن</th></tr></thead>
              <tbody>
                {profits.map((p: any) => (
                  <tr key={p.id} className="border-t">
                    <td className="p-2">{p.name}</td>
                    <td className="p-2 font-mono">{Number(p.operating_pct).toFixed(2)}%</td>
                    <td className="p-2 font-mono">{fmt(p.contributions)}</td>
                    <td className="p-2 font-mono">{fmt(p.drawings)}</td>
                    <td className="p-2 font-mono">{fmt(p.profits_distributed)}</td>
                    <td className="p-2 font-mono">{fmt(p.current_balance)}</td>
                  </tr>
                ))}
              </tbody>
            </PermTable>
          </CardContent>
        </Card>

        {/* Partner net profit share */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><TrendingUp className="w-5 h-5 text-primary" />9. حصة كل شريك من صافي الربح</CardTitle>
            <p className="text-xs text-muted-foreground mt-1">لو الشركة عملت مكسب، هذا الذي كل شريك مستحقه فعلياً.</p>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <PermTable className="w-full text-sm">
              <thead className="bg-muted/40">
                <tr className="text-right">
                  <th className="p-2">الشريك</th>
                  <th className="p-2">الشركة</th>
                  <th className="p-2">نسبة رأس المال</th>
                  <th className="p-2">نسبة التشغيل</th>
                  <th className="p-2">صافي ربح الشركة</th>
                  <th className="p-2">حصة الشريك</th>
                </tr>
              </thead>
              <tbody>
                {partnerNets.length === 0 && (
                  <tr><td colSpan={6} className="p-4 text-center text-muted-foreground">لا يوجد شركاء نشطين</td></tr>
                )}
                {partnerNets.map((p) => {
                  const tenantNet = netByTenant[p.tenant_id] ?? 0;
                  return (
                    <tr key={p.id} className="border-t">
                      <td className="p-2 font-medium">{p.name}</td>
                      <td className="p-2 font-mono text-xs text-muted-foreground">{p.tenant_id?.slice(0, 8)}…</td>
                      <td className="p-2 font-mono">{p.capital_pct.toFixed(2)}%</td>
                      <td className="p-2 font-mono">{p.operating_pct.toFixed(2)}%</td>
                      <td className={`p-2 font-mono ${tenantNet < 0 ? "text-destructive" : ""}`}>{fmt(tenantNet)}</td>
                      <td className={`p-2 font-mono font-bold ${p.net_share < 0 ? "text-destructive" : "text-success"}`}>
                        {fmt(p.net_share)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </PermTable>
            <div className="p-3 text-xs text-muted-foreground border-t bg-muted/20">
              حصة الشريك = صافي ربح الشركة × نسبة التشغيل. صافي الربح = المبيعات − التكلفة − المصاريف.
            </div>
          </CardContent>
        </Card>

        <OrphanedBatchesCheck />

        <Card>
          <CardHeader>
            <CardTitle>كشف الحركات الغريبة (Anomalies)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              يبحث عن أي حركة غير معتادة (خصم كبير، سعر أقل من التكلفة، حركة خزينة غير طبيعية) ويرسل إليك إشعارًا بها.
              يعمل تلقائي كل يوم، وتقدر تشغّله الآن من هنا.
            </p>
            <div className="flex items-center gap-3">
              <Button size="sm" variant="outline" onClick={runAnomalies} disabled={anomalyRunning}>
                {anomalyRunning ? <Loader2 className="w-4 h-4 animate-spin ml-2" /> : <RefreshCcw className="w-4 h-4 ml-2" />}
                افحص الحركات الآن
              </Button>
              {anomalyCount !== null && (
                <span className={`text-sm font-semibold ${anomalyCount > 0 ? "text-warning" : "text-success"}`}>
                  {anomalyCount > 0 ? `لقينا ${anomalyCount} حركة محتاجة مراجعة` : "لا يوجد أي حركة غريبة ✓"}
                </span>
              )}
            </div>
          </CardContent>
        </Card>

        <div className="flex items-center justify-between text-xs text-muted-foreground pt-2">
          <span>يحدث التحديث تلقائيًا كل 30 ثانية، وكذلك بمجرد حدوث حركة في النظام.</span>
          {lastRun && <span>آخر فحص: {lastRun.toLocaleTimeString("ar-EG")}</span>}
        </div>
      </div>
    </AdminLayout>
  );
}
