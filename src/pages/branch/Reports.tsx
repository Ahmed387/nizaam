import { FieldTitle } from "@/components/forms/Field";
import { getCairoDayBounds, cairoTodayDay } from "@/lib/cairoDate";
import { useCanViewNetProfit, NET_PROFIT_MASK } from "@/lib/netProfitAccess";
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { invoiceProfit, fetchReturnLines, returnEffect, type ReturnLine } from "@/lib/profitEngine";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { BranchLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PermPart, usePartVisible } from "@/contexts/PermCustomize";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { StatCard } from "@/components/StatCard";
import { DataTable } from "@/components/DataTable";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/fetchAll";
import { formatEGP, formatDate } from "@/lib/format";
import { exportToExcel } from "@/lib/export";
import { generateProfitReport, generateBranchTabReport, type ReportsTabKey } from "@/utils/generatePDFReport";
import { useAuth } from "@/contexts/AuthContext";
import { FileSpreadsheet, TrendingUp, TrendingDown, ShoppingCart, Wallet, RotateCcw, FileText, CalendarDays } from "lucide-react";
import { fetchSchedules, fetchClosures, countWorkingDays } from "@/lib/branchSchedule";
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid,
  BarChart, Bar, PieChart, Pie, Cell, Legend, LabelList,
} from "recharts";

const CHART_COLORS = ["hsl(var(--primary))", "hsl(var(--success))", "hsl(var(--warning))", "hsl(var(--destructive))", "hsl(var(--accent))", "#8b5cf6", "#06b6d4"];

const today = () => cairoTodayDay();
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

export default function BranchReports() {
  const canViewNetProfit = useCanViewNetProfit();
  const tabOn = usePartVisible("reports");
  const { id: branchId } = useParams<{ id: string }>();
  const { tenantId, profile } = useAuth();
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(today());
  const [loading, setLoading] = useState(false);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [treasury, setTreasury] = useState<any[]>([]);
  // the returns of the period on their own day (0133)
  const [retLines, setRetLines] = useState<ReturnLine[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [returns, setReturns] = useState<any[]>([]);
  const [branchName, setBranchName] = useState("");
  const [workingDays, setWorkingDays] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!branchId) return;
      const [schedules, closures] = await Promise.all([fetchSchedules(), fetchClosures(branchId)]);
      if (cancelled) return;
      setWorkingDays(countWorkingDays(schedules[branchId], closures, from, to));
    })();
    return () => { cancelled = true; };
  }, [branchId, from, to]);



  // Voucher categories that mirror business events already counted elsewhere.
  // We hide them from "expenses" and "treasury cash flow" to prevent double-counting:
  // - customer_return: refund of a sale return (already deducted from sales as net)
  // - supplier_payment: payment for a purchase (already a cost in inventory)
  // - branch_transfer_out: internal money movement (not a real expense)
  const EXCLUDE_KEYS = ["customer_return", "supplier_payment", "branch_transfer_out"];

  const load = async () => {
    if (!branchId) return;
    setLoading(true);
    const fromIso = getCairoDayBounds(from).startIso!;
    const toIso = getCairoDayBounds(undefined, to).endIso!;
    const [b, inv, exp, tr, pr, rt] = await Promise.all([
      supabase.from("branches").select("name").eq("id", branchId).maybeSingle(),
      fetchAllRows<any>(() => supabase.from("invoices").select("*, invoice_items(*)").eq("branch_id", branchId).gte("invoice_date", fromIso).lte("invoice_date", toIso).order("invoice_date", { ascending: false }).order("id")).then((data) => ({ data })),
      fetchAllRows<any>(() => supabase.from("vouchers").select("*, voucher_categories!inner(name, system_key, is_deductible_from_profit)").eq("branch_id", branchId).eq("type", "payment").eq("status", "active").eq("voucher_categories.is_deductible_from_profit", true).gte("voucher_date", from).lte("voucher_date", to).order("id")).then((data) => ({ data })),
      fetchAllRows<any>(() => supabase.from("vouchers" as any).select("id, type, amount, voucher_date, voucher_categories(system_key)").eq("branch_id", branchId).eq("status", "active").gte("voucher_date", from).lte("voucher_date", to).order("id")).then((data) => ({ data })),
      fetchAllRows<any>(() => supabase.from("products").select("*").eq("branch_id", branchId).order("id")).then((data) => ({ data })),
      fetchAllRows<any>(() => supabase.from("returns" as any).select("id, total_refund, created_at, invoice_date").eq("branch_id", branchId).eq("status", "active").gte("invoice_date", fromIso).lte("invoice_date", toIso).order("id")).then((data) => ({ data })),
    ]);
    setBranchName(b.data?.name ?? "");
    setInvoices(inv.data ?? []);
    setExpenses((exp.data ?? [])
      .filter((v: any) => !EXCLUDE_KEYS.includes(v.voucher_categories?.system_key))
      .map((v: any) => ({
        id: v.id, date: v.voucher_date, amount: v.amount,
        type: v.voucher_categories?.name ?? "أخرى",
        description: v.description ?? v.voucher_number,
      })));
    setTreasury((tr.data ?? []).filter((v: any) => !EXCLUDE_KEYS.includes(v.voucher_categories?.system_key)));
    setProducts(pr.data ?? []);
    setReturns(rt.data ?? []);
    try { setRetLines(await fetchReturnLines(from, to, branchId)); } catch (e) { console.warn("sale_return_lines", e); setRetLines([]); }
    setLoading(false);
  };

  useEffect(() => { load(); }, [branchId, from, to]);
  useRealtimeRefresh(["invoices", "invoice_items", "returns", "return_items", "products", "vouchers"], load);

  const activeInv = invoices.filter((i) => i.status === "active");
  // 0133 — same rule as the card: a sale counts at its full quantity on its day, a return on ITS day
  // (its refund off the sales, its cost back off the cost). The bill discount is taken off the invoice.
  const netInvoiceTotal = (i: any) => invoiceProfit(i).revenue;
  const ret = returnEffect(retLines);
  const totalSales = activeInv.reduce((s, i) => s + netInvoiceTotal(i), 0) - ret.revenue;
  const totalCost = activeInv.reduce((s, i) => s + invoiceProfit(i).cost, 0) - ret.cost;
  const grossProfit = totalSales - totalCost;
  const totalExpenses = expenses.reduce((s, e) => s + Number(e.amount), 0);
  const netProfit = grossProfit - totalExpenses;
  const cashIn = treasury.filter((t) => t.type === "receipt").reduce((s, t) => s + Number(t.amount), 0);
  const cashOut = treasury.filter((t) => t.type === "payment").reduce((s, t) => s + Number(t.amount), 0);
  const totalReturns = returns.reduce((s, r: any) => s + Number(r.total_refund ?? 0), 0);

  // stock lookup by product name
  const stockByName: Record<string, number> = {};
  for (const p of products) stockByName[p.name] = Number(p.quantity ?? 0);

  // Top products
  const productMap: Record<string, { name: string; qty: number; revenue: number }> = {};
  for (const inv of activeInv) {
    for (const it of inv.invoice_items) {
      const k = it.product_name;
      if (!productMap[k]) productMap[k] = { name: k, qty: 0, revenue: 0 };
      productMap[k].qty += Number(it.quantity) || 0;
      productMap[k].revenue += Number(it.total ?? 0);
    }
  }
  for (const l of retLines) {
    if (!productMap[l.product_name]) productMap[l.product_name] = { name: l.product_name, qty: 0, revenue: 0 };
    productMap[l.product_name].qty -= l.quantity;
    productMap[l.product_name].revenue -= l.refund;
  }
  const topProducts = Object.values(productMap)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 10)
    .map((p) => ({ ...p, stock: stockByName[p.name] ?? 0 }));

  // Least sold: include all products, showing those with lowest sales (including zero)
  const leastProducts = products
    .map((p) => {
      const sold = productMap[p.name];
      return { name: p.name, qty: sold?.qty ?? 0, revenue: sold?.revenue ?? 0, stock: Number(p.quantity ?? 0) };
    })
    .sort((a, b) => a.qty - b.qty || a.revenue - b.revenue)
    .slice(0, 10);

  // Expenses by type
  const expByType: Record<string, number> = {};
  for (const e of expenses) expByType[e.type] = (expByType[e.type] ?? 0) + Number(e.amount);

  // Low stock
  const lowStock = products.filter((p) => p.quantity <= p.low_stock_alert);

  // daily series (used by both chart tab & PDF)
  const dailyData = (() => {
    const dayMap: Record<string, { date: string; sales: number; profit: number }> = {};
    for (const inv of activeInv) {
      const d = (inv.invoice_date ?? inv.created_at).slice(0, 10);
      if (!dayMap[d]) dayMap[d] = { date: d, sales: 0, profit: 0 };
      dayMap[d].sales += netInvoiceTotal(inv);
      const cost = invoiceProfit(inv).cost;
      dayMap[d].profit += netInvoiceTotal(inv) - cost;
    }
    for (const l of retLines) {
      const d = l.return_day;
      if (!dayMap[d]) dayMap[d] = { date: d, sales: 0, profit: 0 };
      dayMap[d].sales -= l.refund;
      dayMap[d].profit -= l.refund - l.cost;
    }
    return Object.values(dayMap).sort((a, b) => a.date.localeCompare(b.date));
  })();

  const buildTabReport = (tab: ReportsTabKey) => generateBranchTabReport({
    tab,
    branchName,
    userName: profile?.name ?? "—",
    from, to,
    totals: {
      totalSales, totalCost, grossProfit, totalExpenses, netProfit,
      cashIn, cashOut, totalReturns, invoicesCount: activeInv.length,
    },
    daily: dailyData,
    expensesByType: Object.entries(expByType).map(([name, value]) => ({ name, value })),
    topProducts, leastProducts,
    expenses: expenses.map((e) => ({ date: e.date, type: e.type, description: e.description, amount: Number(e.amount) })),
    lowStock: lowStock.map((p: any) => ({ name: p.name, sku: p.sku, quantity: Number(p.quantity), low_stock_alert: Number(p.low_stock_alert) })),
  });


  const exportXlsx = () => {
    exportToExcel(`تقرير-${branchName}-${from}-${to}`, [
      {
        name: "ملخص",
        rows: [
          { البند: "إجمالي المبيعات", القيمة: totalSales },
          { البند: "إجمالي التكلفة", القيمة: totalCost },
          { البند: "إجمالي الربح", القيمة: grossProfit },
          { البند: "إجمالي المصروفات", القيمة: totalExpenses },
          { البند: "صافي الربح", القيمة: netProfit },
          { البند: "وارد للخزينة", القيمة: cashIn },
          { البند: "صادر من الخزينة", القيمة: cashOut },
        ],
      },
      { name: "الفواتير", rows: activeInv.map((i) => ({ رقم: i.invoice_number, التاريخ: i.invoice_date ?? i.created_at, الإجمالي: netInvoiceTotal(i), الخصم: i.discount_amount })) },
      { name: "المنتجات_الأكثر_مبيعاً", rows: topProducts.map((p) => ({ المنتج: p.name, الكمية: p.qty, الإيراد: p.revenue })) },
      { name: "المصروفات", rows: expenses.map((e) => ({ التاريخ: e.date, النوع: e.type, المبلغ: e.amount, الوصف: e.description })) },
      { name: "مخزون_منخفض", rows: lowStock.map((p) => ({ المنتج: p.name, المتوفر: p.quantity, "حد التنبيه": p.low_stock_alert })) },
    ]);
  };


  return (
    <BranchLayout>
      <PageHeader
        title="تقارير الفرع"
        subtitle={`${from} → ${to}`}
        actions={
          <div className="flex gap-2 flex-wrap">
            <Button
              variant="default"
              onClick={() => tenantId && branchId && generateProfitReport({
                tenantId, branchId, branchName, from, to,
                userName: profile?.name ?? "—",
              })}
              disabled={!tenantId || !branchId}
              className="gap-2"
            >
              <FileText className="w-4 h-4" /> تقرير ربحية PDF
            </Button>
            <Button variant="outline" onClick={exportXlsx} className="gap-2"><FileSpreadsheet className="w-4 h-4" /> Excel</Button>
          </div>
        }
      />

      <PermPart page="reports" part="date_filter"><div className="card-elevated p-4 mb-6 flex flex-wrap gap-3 items-end">
        <div><FieldTitle>من</FieldTitle><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1.5" /></div>
        <div><FieldTitle>إلى</FieldTitle><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1.5" /></div>
        {loading && <div className="text-xs text-muted-foreground self-center">جاري التحديث…</div>}
        <div className="flex gap-2 mr-auto">
          <Button size="sm" variant="ghost" onClick={() => { setFrom(today()); setTo(today()); }}>اليوم</Button>
          <Button size="sm" variant="ghost" onClick={() => { setFrom(daysAgo(7)); setTo(today()); }}>آخر 7 أيام</Button>
          <Button size="sm" variant="ghost" onClick={() => { setFrom(daysAgo(30)); setTo(today()); }}>آخر 30 يوم</Button>
        </div>
      </div></PermPart>

      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3 mb-6">
        <PermPart page="reports" part="net_sales"><StatCard label="المبيعات (صافي)" value={formatEGP(totalSales)} icon={<ShoppingCart className="w-4 h-4" />} hint="بعد خصم المرتجعات" /></PermPart>
        <PermPart page="reports" part="returns"><StatCard label="المرتجعات" value={formatEGP(totalReturns)} icon={<RotateCcw className="w-4 h-4" />} accent="warning" hint={`${returns.length} عملية`} /></PermPart>
        <PermPart page="reports" part="gross_profit"><StatCard label="إجمالي الربح" value={formatEGP(grossProfit)} icon={<TrendingUp className="w-4 h-4" />} accent="success" /></PermPart>
        <PermPart page="reports" part="opex"><StatCard label="المصاريف التشغيلية (OPEX)" value={formatEGP(totalExpenses)} icon={<TrendingDown className="w-4 h-4" />} accent="destructive" hint="بدون مرتجعات / مشتريات" /></PermPart>
        <PermPart page="reports" part="net_profit"><StatCard label="صافي الربح (Net Profit)" value={canViewNetProfit ? formatEGP(netProfit) : NET_PROFIT_MASK} icon={<Wallet className="w-4 h-4" />} accent={canViewNetProfit ? (netProfit >= 0 ? "success" : "destructive") : undefined} /></PermPart>
        <PermPart page="reports" part="invoice_count"><StatCard label="عدد الفواتير" value={String(activeInv.length)} icon={<ShoppingCart className="w-4 h-4" />} /></PermPart>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
        <PermPart page="reports" part="working_days"><StatCard label="أيام العمل الفعلية" value={String(workingDays)} icon={<CalendarDays className="w-4 h-4" />} hint="بعد استبعاد الإجازات والإغلاق" /></PermPart>
        <PermPart page="reports" part="avg_sales_day"><StatCard label="متوسط المبيعات / يوم عمل" value={formatEGP(workingDays ? totalSales / workingDays : 0)} icon={<ShoppingCart className="w-4 h-4" />} /></PermPart>
        <PermPart page="reports" part="avg_profit_day"><StatCard label="متوسط الربح / يوم عمل" value={canViewNetProfit ? formatEGP(workingDays ? netProfit / workingDays : 0) : NET_PROFIT_MASK} icon={<Wallet className="w-4 h-4" />} accent={canViewNetProfit ? (netProfit >= 0 ? "success" : "destructive") : undefined} /></PermPart>
        <PermPart page="reports" part="avg_invoices_day"><StatCard label="متوسط الفواتير / يوم عمل" value={(workingDays ? activeInv.length / workingDays : 0).toFixed(1)} icon={<FileText className="w-4 h-4" />} /></PermPart>
      </div>


      <Tabs defaultValue={["tab_charts", "tab_products", "tab_leastsold", "tab_expenses", "tab_lowstock"].map((k, i) => (tabOn(k) ? ["charts", "products", "leastsold", "expenses", "lowstock"][i] : null)).find(Boolean) ?? "charts"}>
        <TabsList>
          <TabsTrigger value="charts">📊 التحليل البصري</TabsTrigger>
          <TabsTrigger value="products">أكثر مبيعاً</TabsTrigger>
          <TabsTrigger value="leastsold">الأقل مبيعاً</TabsTrigger>
          <TabsTrigger value="expenses">سندات الصرف</TabsTrigger>
          <TabsTrigger value="lowstock">مخزون منخفض</TabsTrigger>
        </TabsList>

        <TabsContent value="charts" className="mt-4 space-y-6">
          <div className="flex justify-end">
            <PermPart page="reports" part="pdf_button"><Button size="sm" onClick={() => buildTabReport("charts")} className="gap-2">
              <FileText className="w-4 h-4" /> تقرير تفصيلي PDF
            </Button></PermPart>
          </div>
          {(() => {
            // sales by day
            const dayMap: Record<string, { date: string; sales: number; profit: number }> = {};
            for (const inv of activeInv) {
              const d = (inv.invoice_date ?? inv.created_at).slice(0, 10);
              if (!dayMap[d]) dayMap[d] = { date: d.slice(5), sales: 0, profit: 0 };
              dayMap[d].sales += netInvoiceTotal(inv);
              const cost = invoiceProfit(inv).cost;
              dayMap[d].profit += netInvoiceTotal(inv) - cost;
            }
            const dailyData = Object.values(dayMap).sort((a, b) => a.date.localeCompare(b.date));
            const expensesData = Object.entries(expByType).map(([name, value]) => ({ name, value }));

            return (
              <>
                <div className="grid lg:grid-cols-2 gap-6">
                  <PermPart page="reports" part="chart_daily"><div className="card-elevated p-4">
                    <h4 className="font-bold mb-3 text-base">المبيعات والأرباح اليومية</h4>
                    <ResponsiveContainer width="100%" height={320}>
                      <AreaChart data={dailyData} margin={{ top: 10, right: 24, left: 24, bottom: 8 }}>
                        <defs>
                          <linearGradient id="salesGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="hsl(var(--primary))" stopOpacity={0.5} />
                            <stop offset="95%" stopColor="hsl(var(--primary))" stopOpacity={0.05} />
                          </linearGradient>
                          <linearGradient id="profitGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="hsl(var(--success))" stopOpacity={0.5} />
                            <stop offset="95%" stopColor="hsl(var(--success))" stopOpacity={0.05} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                        <XAxis
                          dataKey="date"
                          tick={{ fontSize: 12, fill: "hsl(var(--foreground))", fontWeight: 500 }}
                          tickMargin={10}
                          axisLine={{ stroke: "hsl(var(--border))" }}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fontSize: 12, fill: "hsl(var(--foreground))", fontWeight: 500 }}
                          tickMargin={12}
                          width={70}
                          axisLine={false}
                          tickLine={false}
                          tickFormatter={(v: number) => v >= 1000 ? `${(v / 1000).toFixed(0)}K` : String(v)}
                        />
                        <Tooltip
                          formatter={(v: any) => formatEGP(Number(v))}
                          contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 10, fontSize: 13, fontWeight: 600 }}
                          labelStyle={{ color: "hsl(var(--foreground))", fontWeight: 700, marginBottom: 4 }}
                        />
                        <Legend wrapperStyle={{ fontSize: 13, fontWeight: 600, paddingTop: 8 }} iconType="circle" />
                        <Area type="monotone" dataKey="sales" name="المبيعات" stroke="hsl(var(--primary))" strokeWidth={2.5} fill="url(#salesGrad)" />
                        <Area type="monotone" dataKey="profit" name="الربح" stroke="hsl(var(--success))" strokeWidth={2.5} fill="url(#profitGrad)" />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div></PermPart>


                  <PermPart page="reports" part="chart_expenses"><div className="card-elevated p-4">
                    <h4 className="font-bold mb-3 text-base">المصروفات حسب النوع</h4>
                    {expensesData.length === 0 ? (
                      <div className="text-center py-12 text-muted-foreground text-sm">لا توجد مصروفات</div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                        <ResponsiveContainer width="100%" height={280}>
                          <PieChart>
                            <Pie
                              data={expensesData}
                              dataKey="value"
                              nameKey="name"
                              cx="50%"
                              cy="50%"
                              outerRadius={100}
                              innerRadius={60}
                              paddingAngle={2}
                              label={false}
                              labelLine={false}
                            >
                              {expensesData.map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} stroke="hsl(var(--card))" strokeWidth={2} />)}
                            </Pie>
                            <Tooltip
                              formatter={(value: any, name: any) => {
                                const total = expensesData.reduce((s, d) => s + d.value, 0);
                                const pct = total ? ((Number(value) / total) * 100).toFixed(1) : "0";
                                return [`${formatEGP(Number(value))} (${pct}%)`, name];
                              }}
                              contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 10, fontSize: 13, fontWeight: 600 }}
                              labelStyle={{ color: "hsl(var(--foreground))", fontWeight: 700, marginBottom: 4 }}
                            />
                          </PieChart>
                        </ResponsiveContainer>
                        <div className="flex flex-col gap-2 max-h-[280px] overflow-y-auto pr-2" dir="rtl">
                          {(() => {
                            const total = expensesData.reduce((s, d) => s + d.value, 0);
                            return expensesData.map((d, i) => {
                              const pct = total ? ((d.value / total) * 100).toFixed(1) : "0";
                              return (
                                <div key={i} className="flex items-center justify-between gap-3 p-2 rounded-lg bg-muted/40 border border-border/50">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span className="w-3 h-3 rounded-full shrink-0" style={{ background: CHART_COLORS[i % CHART_COLORS.length] }} />
                                    <span className="font-semibold text-sm truncate">{d.name}</span>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="text-xs text-muted-foreground font-bold">{pct}%</span>
                                    <span className="text-sm font-bold">{formatEGP(d.value)}</span>
                                  </div>
                                </div>
                              );
                            });
                          })()}
                        </div>
                      </div>
                    )}
                  </div></PermPart>
                </div>

                <PermPart page="reports" part="chart_top10"><div className="card-elevated p-4">
                  <h4 className="font-bold mb-3 text-base">أكثر 10 منتجات إيراداً</h4>
                  {topProducts.length === 0 ? (
                    <div className="text-center py-12 text-muted-foreground text-sm">لا توجد بيانات</div>
                  ) : (
                    <div dir="ltr">
                    <ResponsiveContainer width="100%" height={Math.max(420, topProducts.length * 64)}>
                      <BarChart data={topProducts} layout="vertical" margin={{ top: 12, right: 120, bottom: 12, left: 12 }}>
                        <defs>
                          <linearGradient id="topProductsGradient" x1="0" y1="0" x2="1" y2="0">
                            <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.75} />
                            <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={1} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
                        <XAxis
                          type="number"
                          tick={{ fontSize: 12, fill: "hsl(var(--foreground))", fontWeight: 500 }}
                          tickMargin={10}
                          axisLine={{ stroke: "hsl(var(--border))" }}
                          tickLine={false}
                          tickFormatter={(v: number) => v >= 1000 ? `${(v / 1000).toFixed(0)}K` : String(v)}
                        />
                        <YAxis
                          type="category"
                          dataKey="name"
                          width={260}
                          interval={0}
                          tick={{ fontSize: 13, fill: "hsl(var(--foreground))", fontWeight: 600, textAnchor: "end" }}
                          tickMargin={12}
                          axisLine={false}
                          tickLine={false}
                          tickFormatter={(v: any) => (typeof v === "string" && v.length > 30 ? v.slice(0, 30) + "…" : v)}
                        />
                        <Tooltip
                          formatter={(v: any) => formatEGP(Number(v))}
                          contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 10, fontSize: 13, fontWeight: 600, direction: "rtl" }}
                          labelStyle={{ color: "hsl(var(--foreground))", fontWeight: 700, marginBottom: 4 }}
                          cursor={{ fill: "hsl(var(--muted))", fillOpacity: 0.3 }}
                        />
                        <Bar
                          dataKey="revenue"
                          name="الإيراد"
                          fill="url(#topProductsGradient)"
                          radius={[0, 6, 6, 0]}
                          barSize={22}
                        >
                          <LabelList
                            dataKey="revenue"
                            position="right"
                            offset={10}
                            formatter={(v: number) => formatEGP(Number(v))}
                            style={{ fill: "hsl(var(--foreground))", fontSize: 12, fontWeight: 700 }}
                          />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                    </div>
                  )}
                </div></PermPart>

              </>
            );
          })()}
        </TabsContent>

        <TabsContent value="products" className="mt-4 space-y-3">
          <div className="flex justify-end">
            <PermPart page="reports" part="pdf_button"><Button size="sm" onClick={() => buildTabReport("products")} className="gap-2">
              <FileText className="w-4 h-4" /> تقرير تفصيلي PDF
            </Button></PermPart>
          </div>
          <DataTable permPage="reports" permTable="top" rows={topProducts} loading={loading} empty="لا توجد بيانات"
            columns={[
              { key: "name", header: "المنتج", align: "center", render: (r: any) => <b className="block text-center">{r.name}</b> },
              { key: "qty", header: "الكمية المباعة", align: "center" },
              { key: "stock", header: "المتوفر", align: "center", render: (r: any) => <b className={`block text-center ${r.stock <= 0 ? "text-destructive" : r.stock <= 5 ? "text-warning" : ""}`}>{r.stock}</b> },
              { key: "revenue", header: "الإيراد", align: "center", render: (r: any) => <b className="text-primary block text-center">{formatEGP(r.revenue)}</b> },
            ]} />
        </TabsContent>
        <TabsContent value="leastsold" className="mt-4 space-y-3">
          <div className="flex justify-end">
            <PermPart page="reports" part="pdf_button"><Button size="sm" onClick={() => buildTabReport("leastsold")} className="gap-2">
              <FileText className="w-4 h-4" /> تقرير تفصيلي PDF
            </Button></PermPart>
          </div>
          <DataTable permPage="reports" permTable="least" rows={leastProducts} loading={loading} empty="لا توجد بيانات"
            columns={[
              { key: "name", header: "المنتج", align: "center", render: (r: any) => <b className="block text-center">{r.name}</b> },
              { key: "qty", header: "الكمية المباعة", align: "center", render: (r: any) => <b className="text-destructive">{r.qty}</b> },
              { key: "stock", header: "المتوفر", align: "center", render: (r: any) => <b className={`block text-center ${r.stock <= 0 ? "text-destructive" : r.stock <= 5 ? "text-warning" : ""}`}>{r.stock}</b> },
              { key: "revenue", header: "الإيراد", align: "center", render: (r: any) => <b className="block text-center">{formatEGP(r.revenue)}</b> },
            ]} />
        </TabsContent>
        <TabsContent value="expenses" className="mt-4 space-y-3">
          <div className="flex justify-end">
            <PermPart page="reports" part="pdf_button"><Button size="sm" onClick={() => buildTabReport("expenses")} className="gap-2">
              <FileText className="w-4 h-4" /> تقرير تفصيلي PDF
            </Button></PermPart>
          </div>
          <DataTable permPage="reports" permTable="expenses" rows={Object.entries(expByType).map(([type, amount]) => ({ type, amount }))} empty="لا توجد مصروفات"
            columns={[
              { key: "type", header: "النوع" },
              { key: "amount", header: "المبلغ", render: (r: any) => <b className="text-destructive">{formatEGP(r.amount)}</b> },
            ]} />
        </TabsContent>
        <TabsContent value="lowstock" className="mt-4 space-y-3">
          <div className="flex justify-end">
            <PermPart page="reports" part="pdf_button"><Button size="sm" onClick={() => buildTabReport("lowstock")} className="gap-2">
              <FileText className="w-4 h-4" /> تقرير تفصيلي PDF
            </Button></PermPart>
          </div>
          <DataTable permPage="reports" permTable="lowstock" rows={lowStock} empty="كل المنتجات بمخزون كافي"
            columns={[
              { key: "name", header: "المنتج", align: "center" },
              { key: "quantity", header: "المتوفر", align: "center", render: (r: any) => <b className="text-destructive">{r.quantity}</b> },
              { key: "low_stock_alert", header: "حد التنبيه", align: "center" },
            ]} />
        </TabsContent>
      </Tabs>
    </BranchLayout>
  );
}
