import { addDaysDay, applyCairoRange, cairoStart, cairoTodayDay, monthStartDay } from "@/lib/cairoDate";
import { shownTillTotal } from "@/lib/shownTill";
import { useCallback, useEffect, useState } from "react";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { Link, useParams, useNavigate } from "react-router-dom";

import { BranchLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { MyPartnerAccount } from "@/components/partners/MyPartnerAccount";
import { StatCard } from "@/components/StatCard";
import { PermPart } from "@/contexts/PermCustomize";
import { DataTable } from "@/components/DataTable";
import { invoiceProfit, fetchReturnLines, returnEffect, type ReturnLine } from "@/lib/profitEngine";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/fetchAll";
import { formatEGP, formatDateTime } from "@/lib/format";
import { fetchRecentDocs, RECENT_DOC_KIND_CLASS, type RecentDoc } from "@/lib/recentDocs";
import { DollarSign, Wallet, AlertTriangle, UserPlus, TrendingUp, TrendingDown, Package, ShoppingBag, Target, ShoppingCart, RotateCcw, PackagePlus, ArrowDownCircle, ArrowUpCircle, ArrowLeftRight, FileText, ClipboardList, Undo2, BookmarkPlus, Truck, Paperclip } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { Progress } from "@/components/ui/progress";
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid,
  BarChart, Bar, Legend, PieChart, Pie, Cell,
} from "recharts";
import { ShareBreakdown } from "@/components/charts/RankBars";
import { ActiveReservationsPanel } from "@/components/ActiveReservationsPanel";
import { useCanViewNetProfit, NET_PROFIT_MASK } from "@/lib/netProfitAccess";
import { targetView } from "@/lib/monthTarget";
import { FinancialAmount } from "@/components/FinancialAmount";
import { MetricHint } from "@/components/ui/MetricHint";
import { InvoiceQuickDialog } from "@/components/InvoiceQuickDialog";


const COLORS = ["hsl(var(--primary))", "hsl(var(--success))", "hsl(var(--warning))", "hsl(var(--destructive))", "hsl(var(--accent))"];

export default function BranchDashboard() {
  const canViewNetProfit = useCanViewNetProfit();
  const { id } = useParams<{ id: string }>();
  const nav = useNavigate();
  const { can, isAdmin } = useAuth();
  const [salesToday, setSalesToday] = useState(0);

  const [salesYesterday, setSalesYesterday] = useState(0);
  const [salesMonth, setSalesMonth] = useState(0);
  const [salesLastMonth, setSalesLastMonth] = useState(0);
  const [treasury, setTreasury] = useState(0);
  const [lowStock, setLowStock] = useState<any[]>([]);
  const [newCust, setNewCust] = useState(0);
  const [recent, setRecent] = useState<RecentDoc[]>([]);
  const [openInvoice, setOpenInvoice] = useState<string | null>(null);
  const [salesByDay, setSalesByDay] = useState<any[]>([]);
  const [topProducts, setTopProducts] = useState<any[]>([]);
  const [topCustomers, setTopCustomers] = useState<any[]>([]);
  const [profitToday, setProfitToday] = useState(0);
  const [profitMonth, setProfitMonth] = useState(0);
  const [paymentBreakdown, setPaymentBreakdown] = useState<any[]>([]);
  const [monthlyTarget, setMonthlyTarget] = useState(0);
  const [profitTarget, setProfitTarget] = useState(0);
  const [netProfitMonth, setNetProfitMonth] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    const allRows = (b: () => any) => fetchAllRows<any>(b).then((data) => ({ data })).catch(() => ({ data: [] as any[] }));
    // «اليوم» حسب توقيت القاهرة — مش ساعة الجهاز
    const td = cairoTodayDay();
    const today = cairoStart(td);
    const yDay = addDaysDay(td, -1);
    const mStart = monthStartDay(td);
    const lmStart = monthStartDay(td, -1);
    const lmEnd = addDaysDay(monthStartDay(td), -1);
    const d30 = addDaysDay(td, -29);
    // Every sales figure uses the invoice's accounting day (invoice_date), like the admin dashboard and the
    // profit engine — a back-dated invoice counts on its own day, not on the day it was typed.
    // ONE read of the branch's active invoices with their lines, from the earliest day any card needs
    // (last month's 1st or 30 days back) to today; every card is cut from it below. It used to be six
    // overlapping reads of the same rows (today, yesterday, month, last month, 30 days ×2).
    const INV = "id, total, vat_amount, discount_amount, is_migrated, migration_batch_id, invoice_date, created_at, payment_method, contact_id, contacts:contact_id(name), invoice_items(quantity, total, returned_quantity, net_quantity, selling_price, line_discount, unit_cost_at_sale, cost_price, product_name)";
    const fromDay = lmStart < d30 ? lmStart : d30;
    const cairoDayOf = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });

    const [invRange, wallet, prods, custs, recentDocs, payToday, branchRow, retLines] = await Promise.all([
      allRows(() => applyCairoRange(
        supabase.from("invoices").select(INV).eq("branch_id", id).eq("status", "active").not("is_migrated", "is", true),
        "invoice_date", fromDay, td).order("id")),
      // the branch till = its treasury rows (opening cash included) — same source as the treasury page
      supabase.rpc("get_branch_wallet_balances", { p_branch_id: id! }),
      allRows(() => supabase.from("products").select("id, name, quantity, low_stock_alert").eq("branch_id", id).is("archived_at", null).order("id")),
      supabase.from("contacts").select("id", { count: "exact", head: true }).eq("branch_id", id).in("type", ["customer", "both"]).gte("created_at", today.toISOString()),
      fetchRecentDocs(5, id),
      // money actually collected today in this branch, by method (not the invoice's declared method)
      allRows(() => applyCairoRange(
        supabase.from("invoice_payments").select("id, amount, payment_method, voided_at, reverses_payment_id").eq("branch_id", id),
        "created_at", td, td).order("id")),
      supabase.from("branches").select("monthly_sales_target, monthly_net_profit_target").eq("id", id!).maybeSingle(),
      // the returns of the same days, on their own day (0133 — the card's rule: a return counts in ITS month)
      fetchReturnLines(fromDay, td, id).catch((e) => { console.warn("sale_return_lines", e); return [] as ReturnLine[]; }),
    ]);
    const all = (invRange.data ?? []).map((x: any) => ({ ...x, __day: cairoDayOf(x.invoice_date) }));
    const between = (f: string, t: string) => ({ data: all.filter((x: any) => x.__day >= f && x.__day <= t) });
    const invToday = between(td, td), invYday = between(yDay, yDay), invMonth = between(mStart, td);
    const invLastMonth = between(lmStart, lmEnd), invLast30 = between(d30, td);
    const invAll30 = { data: invLast30.data.filter((x: any) => x.contact_id) };
    const invItemsToday = { data: invToday.data.flatMap((x: any) => x.invoice_items ?? []) };
    const r2 = (v: number) => Math.round(v * 100) / 100;
    const netInvoiceTotal = (inv: any) => {
      const rows = inv.invoice_items ?? [];
      // no lines (rare): the invoice net of VAT, to stay comparable with item-based revenue
      if (!rows.length) return Number(inv.total ?? 0) - Number(inv.vat_amount ?? 0);
      // صافي المبيعات = بعد المرتجعات وبعد خصم الفاتورة ككل
      return invoiceProfit(inv).revenue;
    };
    setMonthlyTarget(Number((branchRow.data as any)?.monthly_sales_target ?? 0));
    // 0251: net-profit target = this month's net profit from the books (same as the income statement); null = not allowed
    const pTarget = Number((branchRow.data as any)?.monthly_net_profit_target ?? 0);
    setProfitTarget(pTarget);
    if (pTarget > 0) {
      supabase.rpc("branch_month_net_profit" as any, { p_branch: id, p_from: mStart, p_to: td } as any)
        .then(({ data, error }) => setNetProfitMonth(error || data === null || data === undefined ? null : Number(data)));
    }

    // net sales of a period = what was sold on its days − what came back on its days
    const retOf = (f: string, t: string) => returnEffect(retLines, (l) => l.return_day >= f && l.return_day <= t);
    const salesOf = (rows: any[], f: string, t: string) => rows.reduce((s, x: any) => s + netInvoiceTotal(x), 0) - retOf(f, t).revenue;
    setSalesToday(r2(salesOf(invToday.data ?? [], td, td)));
    setSalesYesterday(r2(salesOf(invYday.data ?? [], yDay, yDay)));
    setSalesMonth(r2(salesOf(invMonth.data ?? [], mStart, td)));
    setSalesLastMonth(r2(salesOf(invLastMonth.data ?? [], lmStart, lmEnd)));
    const w = Array.isArray(wallet.data) ? (wallet.data as any[])[0] : (wallet.data as any);
    setTreasury(await shownTillTotal(id!, Number(w?.total_balance ?? 0)));
    setLowStock((prods.data ?? []).filter((p: any) => Number(p.low_stock_alert || 0) > 0 && Number(p.quantity || 0) <= Number(p.low_stock_alert)));
    setNewCust(custs.count ?? 0);
    setRecent(recentDocs as RecentDoc[]);

    // gross profit (sales − cost of goods at the sale's own unit cost, after returns and invoice discounts);
    // expenses are not deducted here, so this is «مجمل الربح», not net profit
    const grossOf = (rows: any[], f: string, t: string) => {
      const ret = retOf(f, t);
      return r2(rows.reduce((s, inv: any) => { const p = invoiceProfit(inv); return s + p.revenue - p.cost; }, 0) - (ret.revenue - ret.cost));
    };
    setProfitToday(grossOf(invToday.data ?? [], td, td));
    setProfitMonth(grossOf(invMonth.data ?? [], mStart, td));

    const payMap: Record<string, number> = {};
    (payToday.data ?? []).forEach((x: any) => {
      if (x.voided_at || x.reverses_payment_id) return;
      const k = x.payment_method || "cash";
      payMap[k] = (payMap[k] || 0) + Number(x.amount || 0);
    });
    const METHOD_AR: Record<string, string> = { cash: "نقدي", card: "بطاقة", instapay: "انستاباي", vodafone: "فودافون كاش", vodafone_cash: "فودافون كاش", bank: "تحويل بنكي", bank_transfer: "تحويل بنكي", credit_balance: "من تحت حسابه", credit_applied: "من تحت حسابه", wallet: "محفظة" };
    setPaymentBreakdown(Object.entries(payMap).map(([name, value]) => ({ name: METHOD_AR[name] ?? name, value: r2(value) })));

    const monthNames = ["يناير","فبراير","مارس","أبريل","مايو","يونيو","يوليو","أغسطس","سبتمبر","أكتوبر","نوفمبر","ديسمبر"];
    const dayMap: Record<string, { date: string; displayDate: string; total: number }> = {};
    for (let i = 0; i < 30; i++) {
      const day = addDaysDay(d30, i);              // Cairo calendar day
      const [, mm, dd] = day.split("-").map(Number);
      dayMap[day] = { date: day.slice(5), displayDate: `${dd} ${monthNames[mm - 1]}`, total: 0 };
    }
    (invLast30.data ?? []).forEach((x: any) => {
      const k = x.__day;
      if (k in dayMap) dayMap[k].total += netInvoiceTotal(x);
    });
    for (const l of retLines) if (l.return_day in dayMap) dayMap[l.return_day].total -= l.refund;
    setSalesByDay(Object.values(dayMap).map((d) => ({ date: d.date, displayDate: d.displayDate, total: d.total })));

    const prodMap: Record<string, { name: string; qty: number; revenue: number }> = {};
    (invItemsToday.data ?? []).forEach((it: any) => {
      const qty = Number(it.quantity) || 0;
      // sold today at the full quantity; what came back today is taken off below (return on its day, 0133)
      if (!prodMap[it.product_name]) prodMap[it.product_name] = { name: it.product_name, qty: 0, revenue: 0 };
      prodMap[it.product_name].qty += qty;
      prodMap[it.product_name].revenue += Number(it.total ?? 0);
    });
    for (const l of retLines) {
      if (l.return_day !== td || !prodMap[l.product_name]) continue;
      prodMap[l.product_name].qty -= l.quantity;
      prodMap[l.product_name].revenue -= l.refund;
    }
    setTopProducts(Object.values(prodMap).sort((a, b) => b.revenue - a.revenue).slice(0, 5));

    const custMap: Record<string, { id: string | null; name: string; total: number }> = {};
    (invAll30.data ?? []).forEach((x: any) => {
      const cid = x.contact_id || "__unknown__";
      const name = x.contacts?.name || "غير معروف";
      if (!custMap[cid]) custMap[cid] = { id: x.contact_id ?? null, name, total: 0 };
      custMap[cid].total += netInvoiceTotal(x);
    });
    setTopCustomers(Object.values(custMap).sort((a, b) => b.total - a.total).slice(0, 5));
  }, [id]);

  useEffect(() => { load(); }, [load]);
  useRealtimeRefresh(["invoices", "invoice_items", "shipments", "purchase_returns", "returns", "return_items", "vouchers", "treasury", "products", "contacts", "branches"], load);

  const todayVsYesterday = salesYesterday > 0 ? ((salesToday - salesYesterday) / salesYesterday) * 100 : 0;
  const monthVsLast = salesLastMonth > 0 ? ((salesMonth - salesLastMonth) / salesLastMonth) * 100 : 0;

  const shortcuts = [
    { to: `/branch/${id}/sales/new`, label: "بيع", icon: ShoppingCart, color: "text-success", bg: "bg-success/10" },
    { to: `/branch/${id}/shipments/new`, label: "شراء", icon: PackagePlus, color: "text-primary", bg: "bg-primary/10" },
    { to: `/branch/${id}/invoices?tab=preorders`, label: "طلبات الحجز", icon: BookmarkPlus, color: "text-secondary", bg: "bg-secondary/10" },
    { to: `/branch/${id}/invoices?tab=sale_return`, label: "مرتجع بيع", icon: RotateCcw, color: "text-warning", bg: "bg-warning/10" },
    { to: `/branch/${id}/invoices?tab=purchase_return`, label: "مرتجع شراء", icon: Undo2, color: "text-warning", bg: "bg-warning/10" },
    { to: `/branch/${id}/treasury?tab=receipts`, label: "قبض", icon: ArrowDownCircle, color: "text-success", bg: "bg-success/10" },
    { to: `/branch/${id}/treasury?tab=payments`, label: "صرف", icon: ArrowUpCircle, color: "text-destructive", bg: "bg-destructive/10" },
    { to: `/branch/${id}/transfers`, label: "تحويل مخازن", icon: ArrowLeftRight, color: "text-primary", bg: "bg-primary/10" },
    { to: `/branch/${id}/invoices?tab=quote`, label: "عرض أسعار", icon: FileText, color: "text-secondary", bg: "bg-secondary/10" },
    { to: `/branch/${id}/inventory?tab=count`, label: "جرد الفرع", icon: ClipboardList, color: "text-primary", bg: "bg-primary/10" },
    { to: `/branch/${id}/inventory?tab=adjustments`, label: "تسوية مخزون", icon: ClipboardList, color: "text-warning", bg: "bg-warning/10" },
    { to: `/branch/${id}/shipments`, label: "فواتير الشراء", icon: Truck, color: "text-primary", bg: "bg-primary/10" },
    ...(isAdmin || can("attachments.view")
      ? [{ to: `/branch/${id}/attachments`, label: "المرفقات", icon: Paperclip, color: "text-accent-foreground", bg: "bg-accent/10" }]
      : []),
  ];


  return (
    <BranchLayout>
      <PageHeader title="لوحة الفرع" />
      <MyPartnerAccount />
      <h2 className="text-2xl font-extrabold mb-4 mt-1">نظرة عامة على نشاط اليوم</h2>

      {/* Active reservations (real-time) */}
      <PermPart page="dashboard" part="reservations">{id && <div className="mb-6"><ActiveReservationsPanel branchId={id} /></div>}</PermPart>



      {/* Quick actions */}
      <PermPart page="dashboard" part="quick_actions">
      <div className="card-elevated p-4 mb-6">
        <h3 className="font-bold mb-3 text-sm text-muted-foreground">إجراءات سريعة</h3>
        <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-3">
          {shortcuts.map((s) => (
            <a key={s.label} href={s.to} target="_blank" rel="noopener noreferrer"
              className="flex flex-col items-center gap-2 p-3 rounded-lg border border-border hover:border-primary hover:shadow-md transition-all group">
              <div className={`w-11 h-11 rounded-full ${s.bg} flex items-center justify-center group-hover:scale-110 transition-transform`}>
                <s.icon className={`w-5 h-5 ${s.color}`} />
              </div>
              <span className="text-[11px] font-semibold text-center leading-tight">{s.label}</span>
            </a>
          ))}
        </div>
      </div>
      </PermPart>


      {/* KPI Cards with comparisons */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <PermPart page="dashboard" part="sales_today">
        <div className="card-elevated p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="flex items-center gap-1 text-base font-bold text-foreground">مبيعات اليوم <MetricHint meaning="صافي مبيعات الفرع اليوم بتوقيت القاهرة: البيع محسوب كامل في يومه، والمرتجع يتم خصمه في يومه هو (مثل الكارت والدفاتر)." source="فواتير اليوم النشطة وبنودها (الكمية كاملة) وخصم الفاتورة، ومرتجعات اليوم من sale_return_lines." formula="مبيعات اليوم بالكمية كاملة − خصم الفواتير − أموال مرتجعات اليوم" /></span>
            <DollarSign className="w-6 h-6 text-success" />
          </div>
           <FinancialAmount value={salesToday} size="lg" className="justify-start font-extrabold" />
          <div className="text-sm mt-2 flex items-center gap-1 font-semibold">
            {todayVsYesterday >= 0 ? <TrendingUp className="w-4 h-4 text-success" /> : <TrendingDown className="w-4 h-4 text-destructive" />}
            <span className={todayVsYesterday >= 0 ? "text-success" : "text-destructive"}>
              {todayVsYesterday >= 0 ? "+" : ""}{todayVsYesterday.toFixed(1)}%
            </span>
            <span className="text-muted-foreground">vs أمس</span>
          </div>
        </div>
        </PermPart>

        <PermPart page="dashboard" part="sales_month">
        <div className="card-elevated p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="flex items-center gap-1 text-base font-bold text-foreground">مبيعات الشهر <MetricHint meaning="صافي مبيعات الفرع من أول الشهر حتى الآن: البيع في يومه كامل، والمرتجع في يومه هو." source="فواتير الشهر النشطة وبنودها وخصم الفاتورة، ومرتجعات الشهر من sale_return_lines." formula="مبيعات الشهر بالكمية كاملة − خصم الفواتير − أموال مرتجعات الشهر" /></span>
            <ShoppingBag className="w-6 h-6 text-primary" />
          </div>
           <FinancialAmount value={salesMonth} size="lg" className="justify-start font-extrabold" />
          <div className="text-sm mt-2 flex items-center gap-1 font-semibold">
            {monthVsLast >= 0 ? <TrendingUp className="w-4 h-4 text-success" /> : <TrendingDown className="w-4 h-4 text-destructive" />}
            <span className={monthVsLast >= 0 ? "text-success" : "text-destructive"}>
              {monthVsLast >= 0 ? "+" : ""}{monthVsLast.toFixed(1)}%
            </span>
            <span className="text-muted-foreground">vs الشهر السابق</span>
          </div>
        </div>
        </PermPart>

        <PermPart page="dashboard" part="gross_profit_today">
        <div className="card-elevated p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="flex items-center gap-1 text-base font-bold text-foreground">مجمل ربح اليوم <MetricHint meaning="ربح البضاعة اليوم قبل المصروفات (غير صافي ربح): البيع كامل في يومه، ومرتجع اليوم يخصم أمواله ويُرجع تكلفته." source="فواتير اليوم (بتاريخ الفاتورة) وبنودها: unit_cost_at_sale وخصم الفاتورة، ومرتجعات اليوم بتكلفتها (sale_return_lines)." formula="(مبيعات اليوم − تكلفتها) − (أموال مرتجعات اليوم − التكلفة التي عادت)" /></span>
            <TrendingUp className="w-6 h-6 text-success" />
          </div>
           <FinancialAmount value={canViewNetProfit ? profitToday : NET_PROFIT_MASK} currency={canViewNetProfit} size="lg" className={`justify-start font-extrabold ${canViewNetProfit ? (profitToday >= 0 ? "text-success" : "text-destructive") : "text-muted-foreground"}`} />
          <div className="text-sm mt-2 font-semibold text-muted-foreground">
            هامش: {canViewNetProfit ? `${salesToday > 0 ? ((profitToday / salesToday) * 100).toFixed(1) : 0}%` : "---"}
          </div>
        </div>
        </PermPart>

        <PermPart page="dashboard" part="till_balance">
        <div className="card-elevated p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="flex items-center gap-1 text-base font-bold text-foreground">رصيد الخزينة <MetricHint meaning="رصيد خزينة الفرع الآن (كل الطرق)، شامل النقدية الافتتاحية." source="حركات treasury للفرع — نفس مصدر صفحة الخزينة وفحص الرصيد." formula="Σ الوارد − Σ المنصرف" /></span>
            <Wallet className="w-6 h-6 text-primary" />
          </div>
           <FinancialAmount value={treasury} size="lg" className="justify-start font-extrabold" />
          <div className="text-sm mt-2 font-semibold text-muted-foreground">
            {newCust} عميل جديد اليوم
          </div>
        </div>
        </PermPart>
      </div>


      <PermPart page="dashboard" part="month_target">
      {(() => {
        const v = targetView(salesMonth, monthlyTarget);
        if (!v) return null;
        return (
          <div className="card-elevated p-5 mb-6">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Target className={`w-5 h-5 ${v.onTrack ? "text-success" : "text-warning"}`} />
                <h3 className="font-bold">هدف مبيعات الشهر</h3>
              </div>
              <div className="text-sm text-muted-foreground">
                {formatEGP(salesMonth)} <span className="mx-1">/</span> <b>{formatEGP(monthlyTarget)}</b>
              </div>
            </div>
            <Progress value={v.pct} className="h-3" />
            <div className="flex items-center justify-between mt-3 text-sm">
              <span className={v.onTrack ? "text-success font-bold" : "text-warning font-bold"}>{v.pct.toFixed(1)}% من الهدف</span>
              <span className="font-bold text-foreground">
                {v.reached ? "🎉 تم تحقيق الهدف!" : `متبقي ${formatEGP(v.remaining)} مبيعات لتحقيق الهدف`}
              </span>
            </div>
          </div>
        );
      })()}
      </PermPart>

      <PermPart page="dashboard" part="month_profit_target">
      {profitTarget > 0 && (() => {
        if (netProfitMonth === null) {
          return (
            <div className="card-elevated p-5 mb-6 flex items-center justify-between">
              <div className="flex items-center gap-2"><Target className="w-5 h-5 text-muted-foreground" /><h3 className="font-bold">هدف صافي ربح الشهر</h3></div>
              <span className="text-sm text-muted-foreground">{NET_PROFIT_MASK}</span>
            </div>
          );
        }
        const v = targetView(netProfitMonth, profitTarget)!;
        return (
          <div className="card-elevated p-5 mb-6">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Target className={`w-5 h-5 ${v.onTrack ? "text-success" : "text-warning"}`} />
                <h3 className="font-bold">هدف صافي ربح الشهر</h3>
              </div>
              <div className="text-sm text-muted-foreground">
                <span className={netProfitMonth < 0 ? "text-destructive" : ""}>{formatEGP(netProfitMonth)}</span> <span className="mx-1">/</span> <b>{formatEGP(profitTarget)}</b>
              </div>
            </div>
            <Progress value={v.pct} className="h-3" />
            <div className="flex items-center justify-between mt-3 text-sm">
              <span className={v.onTrack ? "text-success font-bold" : "text-warning font-bold"}>{v.pct.toFixed(1)}% من الهدف</span>
              <span className="font-bold text-foreground">
                {v.reached ? "🎉 تم تحقيق الهدف!" : `متبقي ${formatEGP(v.remaining)} صافي ربح لتحقيق الهدف`}
              </span>
            </div>
            <div className="text-[11px] text-muted-foreground mt-1">صافي الربح من الدفاتر — نفس رقم قائمة الدخل (بعد التكلفة والمصروفات).</div>
          </div>
        );
      })()}
      </PermPart>


      {/* Charts row */}
      <div className="grid lg:grid-cols-3 gap-6 mb-6">
        <PermPart page="dashboard" part="sales_chart">
        <div className="card-elevated p-4 lg:col-span-2">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-bold text-base">المبيعات آخر 30 يوم</h3>
            <div className="flex items-center gap-4 text-xs">
              <div className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-primary" /><span className="text-muted-foreground font-semibold">إجمالي يومي</span></div>
              {salesByDay.length > 0 && (
                <div className="text-muted-foreground">
                  متوسط: <b className="text-foreground">{formatEGP(salesByDay.reduce((s, d) => s + Number(d.total || 0), 0) / salesByDay.length)}</b>
                </div>
              )}
            </div>
          </div>
          <ResponsiveContainer width="100%" height={300}>
            <AreaChart data={salesByDay} margin={{ top: 10, right: 16, bottom: 6, left: 8 }}>
              <defs>
                <linearGradient id="grad1" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.55} />
                  <stop offset="60%" stopColor="hsl(var(--primary))" stopOpacity={0.18} />
                  <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
              <XAxis
                dataKey="displayDate"
                tick={{ fontSize: 12, fill: "hsl(var(--muted-foreground))", fontWeight: 600 }}
                tickMargin={10}
                axisLine={{ stroke: "hsl(var(--border))" }}
                tickLine={false}
                interval="preserveStartEnd"
                minTickGap={24}
              />
              <YAxis
                tick={{ fontSize: 12, fill: "hsl(var(--muted-foreground))", fontWeight: 600 }}
                tickMargin={10}
                axisLine={false}
                tickLine={false}
                width={56}
                tickFormatter={(v: number) => v >= 1000 ? `${(v / 1000).toFixed(0)}K` : String(v)}
              />
              <Tooltip
                contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 10, fontSize: 13, fontWeight: 600, boxShadow: "0 8px 24px rgba(0,0,0,0.08)" }}
                labelStyle={{ color: "hsl(var(--foreground))", fontWeight: 700, marginBottom: 4 }}
                formatter={(v: any) => [formatEGP(Number(v)), "إجمالي المبيعات"]}
                labelFormatter={(label: string) => `📅 ${label}`}
                cursor={{ stroke: "hsl(var(--primary))", strokeWidth: 1, strokeDasharray: "4 4" }}
              />
              <Area
                type="monotone"
                dataKey="total"
                stroke="hsl(var(--primary))"
                fill="url(#grad1)"
                strokeWidth={2.75}
                activeDot={{ r: 6, strokeWidth: 2, stroke: "hsl(var(--card))" }}
                dot={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
        </PermPart>

        <PermPart page="dashboard" part="collections">
        <div className="card-elevated p-4">
          <h3 className="font-bold mb-3">تحصيلات اليوم حسب الطريقة</h3>
          {paymentBreakdown.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground text-sm">لا توجد مبيعات اليوم</div>
          ) : (
            <ShareBreakdown
              items={paymentBreakdown.map((p: any) => ({ name: p.name, value: Number(p.value) }))}
              format={(v) => formatEGP(v)}
            />

          )}
        </div>
        </PermPart>
      </div>

      {/* Top products & customers */}
      <div className="grid lg:grid-cols-2 gap-6 mb-6">
        <PermPart page="dashboard" part="top_products">
        <div className="card-elevated p-4">
          <h3 className="font-bold mb-4 flex items-center gap-2"><Package className="w-4 h-4 text-primary" /> أكثر المنتجات مبيعاً اليوم</h3>
          {topProducts.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground text-sm">لا توجد بيانات</div>
          ) : (
            <div className="space-y-3">
              {(() => {
                const max = Math.max(...topProducts.map((p: any) => Number(p.revenue) || 0), 1);
                const medals = ["bg-warning/15 text-warning border-warning/40", "bg-muted text-foreground border-border", "bg-orange-500/15 text-orange-600 border-orange-500/40"];
                return topProducts.map((p: any, i: number) => {
                  const pct = (Number(p.revenue) / max) * 100;
                  const medal = medals[i] ?? "bg-primary/10 text-primary border-primary/30";
                  return (
                    <div key={p.name + i} className="group">
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className={`w-7 h-7 rounded-full border font-extrabold text-xs flex items-center justify-center shrink-0 ${medal}`}>{i + 1}</div>
                          <span className="font-semibold text-sm truncate" title={p.name}>{p.name}</span>
                        </div>
                        <span className="font-extrabold text-sm tabular-nums text-success shrink-0" dir="ltr">{formatEGP(Number(p.revenue))}</span>
                      </div>
                      <div className="h-2.5 rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-l from-primary to-primary/60 transition-all group-hover:from-primary group-hover:to-primary"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          )}
        </div>
        </PermPart>

        <PermPart page="dashboard" part="top_customers">
        <div className="card-elevated p-4">
          <h3 className="font-bold mb-3 flex items-center gap-2"><UserPlus className="w-4 h-4 text-primary" /> أكثر العملاء شراءً (30 يوم)</h3>
          {topCustomers.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground text-sm">لا توجد بيانات</div>
          ) : (
            <div className="space-y-2">
              {topCustomers.map((c, i) => (
                <div
                  key={c.id ?? c.name}
                  onClick={() => c.id && nav(`/branch/${id}/contacts/${c.id}`)}
                  className={`flex items-center justify-between p-2 rounded transition-colors ${c.id ? "cursor-pointer hover:bg-surface-2" : "opacity-70"}`}
                  role={c.id ? "button" : undefined}
                  title={c.id ? "عرض تفاصيل العميل" : undefined}
                >
                  <div className="flex items-center gap-3">
                    <div className="w-7 h-7 rounded-full bg-primary/10 text-primary text-xs font-bold flex items-center justify-center">{i + 1}</div>
                    <span className="font-medium text-sm">{c.name}</span>
                  </div>
                  <span className="font-bold text-success">{formatEGP(c.total)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        </PermPart>
      </div>

      {/* Recent invoices & low stock */}
      <div className="grid lg:grid-cols-2 gap-6">
        <PermPart page="dashboard" part="recent_moves">
        <div>
          <h3 className="font-bold mb-3 text-lg">آخر الحركات</h3>
          <DataTable rows={recent} empty="لا توجد حركات" onRowClick={(r: RecentDoc) => (r.kind === "sale" ? setOpenInvoice(r.id) : nav(r.path))} columns={[
            { key: "kind", header: "النوع", render: (r: RecentDoc) => <span className={`px-2 py-0.5 rounded-full border text-xs font-semibold ${RECENT_DOC_KIND_CLASS[r.kind]}`}>{r.kindLabel}</span> },
            { key: "number", header: "رقم", render: (r: RecentDoc) => <button type="button" className="font-mono text-primary hover:underline" onClick={(e) => { e.stopPropagation(); if (r.kind === "sale") setOpenInvoice(r.id); else nav(r.path); }}>{r.number}</button> },
            { key: "party", header: "الطرف", render: (r: RecentDoc) => r.contact_id ? <button type="button" className="hover:underline hover:text-primary" onClick={(e) => { e.stopPropagation(); nav(`/branch/${id}/contacts/${r.contact_id}/statement`); }}>{r.party}</button> : r.party },
            { key: "amount", header: "المبلغ", render: (r: RecentDoc) => formatEGP(r.amount) },
            { key: "created_at", header: "الوقت", render: (r: RecentDoc) => formatDateTime(r.created_at) },
          ]} />
          <PermPart page="dashboard" part="invoice_quick">{id && <InvoiceQuickDialog invoiceId={openInvoice} branchId={id} onClose={() => setOpenInvoice(null)} />}</PermPart>
        </div>
        </PermPart>

        <PermPart page="dashboard" part="stock_alerts">
        <div>
          <h3 className="font-bold mb-3 flex items-center gap-2"><AlertTriangle className="w-4 h-4 text-warning" /> تنبيهات المخزون ({lowStock.length})</h3>
          <DataTable rows={lowStock} empty="كل المنتجات بمخزون كافٍ ✓"
            columns={[
              { key: "name", header: "المنتج", render: (r: any) => <span className="font-semibold">{r.name}</span> },
              { key: "quantity", header: "المتاح", render: (r: any) => <span className={r.quantity === 0 ? "text-destructive font-bold" : "text-warning font-bold"}>{r.quantity}</span> },
              { key: "low_stock_alert", header: "الحد التنبيهي" },
            ]} />
        </div>
        </PermPart>
      </div>
    </BranchLayout>
  );
}
