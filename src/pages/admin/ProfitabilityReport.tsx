import { getCairoDayBounds, cairoTodayDay } from "@/lib/cairoDate";
import { PermTable } from "@/components/PermTable";
import { VariantLine } from "@/components/VariantChips";
import { Fragment, useEffect, useMemo, useState } from "react";
import { AdminLayout } from "@/components/layout/Layouts";
import { fin } from "@/lib/financeTerms";
import { PageHeader } from "@/components/layout/AppShell";
import { DataTable } from "@/components/DataTable";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/fetchAll";
import { useAuth } from "@/contexts/AuthContext";
import { formatEGP, formatDateTime } from "@/lib/format";
import { Loader2, TrendingUp, TrendingDown, DollarSign, Wallet, ChevronDown, ChevronLeft, FileText } from "lucide-react";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { lineProfit, isArchiveInvoice, fetchReturnLines, type ReturnLine } from "@/lib/profitEngine";
import { ReportIntro } from "@/components/ReportIntro";
import { StatCard } from "@/components/StatCard";
import { PermCard } from "@/contexts/PermCustomize";
import { generateProfitReport } from "@/utils/generatePDFReport";
import { useBranchScope } from "@/lib/branchScope";
import { useCanViewNetProfit, NET_PROFIT_MASK } from "@/lib/netProfitAccess";

interface Row {
  product_id: string | null;
  product_name: string;
  qty: number;
  gross_qty: number;
  returned_qty: number;
  revenue: number;
  cost: number;
  profit: number;
  margin: number;
  base_unit?: number;
  shipping_unit?: number;
  true_unit?: number;
  cost_unknown?: boolean;
}

interface InvRow {
  invoice_id: string;
  invoice_number: string;
  created_at: string;
  revenue: number;
  cost: number;
  profit: number;
  margin: number;
  has_return: boolean;
  /** a row of a sale return dated in the period (0133: a return counts on its own day) */
  is_return?: boolean;
  was_edited: boolean;
  is_migrated: boolean;
  cost_unknown: boolean;
  original_profit: number;
}



export default function ProfitabilityReport({ embedded }: { embedded?: boolean } = {}) {
  const canViewNetProfit = useCanViewNetProfit();
  const Wrapper: any = embedded ? Fragment : AdminLayout;
  const { tenantId, profile } = useAuth();
  const today = cairoTodayDay();
  const monthAgo = new Date(Date.now() - 30 * 86400e3).toISOString().slice(0, 10);
  const [from, setFrom] = useState(monthAgo);
  const [to, setTo] = useState(today);
  const [branchId, setBranchId] = useState<string>("");
  const [cashierId, setCashierId] = useState<string>("");
  const [categoryId, setCategoryId] = useState<string>("");
  const [branches, setBranches] = useState<any[]>([]);
  const { filterBranches } = useBranchScope();
  const [cashiers, setCashiers] = useState<{ id: string; name: string }[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [productCat, setProductCat] = useState<Record<string, string | null>>({});
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [invRows, setInvRows] = useState<InvRow[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [hideLegacy, setHideLegacy] = useState(false);
  const [hasAnyMigrated, setHasAnyMigrated] = useState(false);

  useEffect(() => {
    if (!tenantId) return;
    supabase.from("branches").select("id, name").eq("tenant_id", tenantId).eq("is_system", false).then(({ data }) => setBranches(filterBranches((data ?? [])) as any) as any);
    supabase.from("categories").select("id, name").eq("tenant_id", tenantId).then(({ data }) => setCategories(data ?? []));
    fetchAllRows<any>(() => supabase.from("products").select("id, category_id").eq("tenant_id", tenantId).order("id")).catch(() => [] as any[]).then((data) => {
      const m: Record<string, string | null> = {};
      (data ?? []).forEach((p: any) => { m[p.id] = p.category_id ?? null; });
      setProductCat(m);
    });
    // Cashiers / branch managers: users with these roles, joined to profiles
    (async () => {
      const { data: roles } = await supabase.from("user_roles").select("user_id, role").in("role", ["cashier", "branch_manager"] as any);
      const ids = Array.from(new Set((roles ?? []).map((r: any) => r.user_id)));
      if (!ids.length) return setCashiers([]);
      const { data: profs } = await supabase.from("profiles").select("id, name").in("id", ids).eq("tenant_id", tenantId);
      setCashiers((profs ?? []) as any);
    })();
  }, [tenantId]);

  const load = async () => {
    setLoading(true);
    // فلترة التاريخ على السيرفر + سحب كل الصفوف على دفعات (PostgREST بيقص عند 1000)
    const build = () => {
      let q = supabase
        .from("invoice_items")
        .select("product_id, product_name, brand, model, color, product_type, capacity, size, quantity, returned_quantity, original_unit_cost, selling_price, unit_cost_at_sale, line_discount, invoice:invoices!inner(id, invoice_number, branch_id, created_at, invoice_date, status, cashier_id, is_migrated, migration_batch_id)")
        .eq("tenant_id", tenantId)
        .neq("invoice.status", "cancelled");
      if (from) q = q.gte("invoice.invoice_date", getCairoDayBounds(from).startIso!);
      if (to) q = q.lte("invoice.invoice_date", getCairoDayBounds(undefined, to).endIso!);
      if (branchId) q = q.eq("invoice.branch_id", branchId);
      return q;
    };
    let data: any[] = [];
    let error: any = null;
    let retLines: ReturnLine[] = [];
    try {
      // the returns dated in the period, on their own day, with the cost that came back (0133)
      [data, retLines] = await Promise.all([
        fetchAllRows<any>(build),
        fetchReturnLines(from || "2000-01-01", to || "2100-12-31", branchId || null),
      ]);
    } catch (e) { error = e; }
    setLoading(false);
    if (error) { console.error(error); return; }

    const filtered = (data ?? []).filter((r: any) => {
      const inv = r.invoice;
      if (!inv || inv.status === "cancelled") return false;
      if (branchId && inv.branch_id !== branchId) return false;
      if (cashierId && inv.cashier_id !== cashierId) return false;
      if (hideLegacy && inv.is_migrated) return false;
      if (categoryId) {
        const cat = r.product_id ? productCat[r.product_id] : null;
        if (cat !== categoryId) return false;
      }
      const d = (inv.invoice_date ?? inv.created_at)?.slice(0, 10);
      if (from && d < from) return false;
      if (to && d > to) return false;
      return true;
    });
    setHasAnyMigrated((data ?? []).some((r: any) => r.invoice?.is_migrated));

    // group by product
    const map = new Map<string, Row>();
    const invMap = new Map<string, InvRow>();
    for (const r of filtered as any[]) {
      const qtyRaw = Number(r.quantity) || 0;
      const retQty = Number(r.returned_quantity) || 0;
      // 0133 — same rule as the card: the sale at its FULL quantity on its day; what came back is a row of the
      // return's own day (below). An archive invoice (before 2026) keeps its cost net of returns.
      const line = { quantity: qtyRaw, returned_quantity: retQty, selling_price: r.selling_price, line_discount: r.line_discount, unit_cost_at_sale: r.unit_cost_at_sale };
      const full = lineProfit(line, { invoiceIsMigrated: !!r.invoice?.is_migrated, fullQuantity: true });
      const archive = isArchiveInvoice(r.invoice ?? {});
      const archCost = archive ? lineProfit(line, { invoiceIsMigrated: !!r.invoice?.is_migrated }).cost : full.cost;
      const lp = { ...full, cost: archCost, profit: full.costUnknown ? 0 : full.revenue - archCost };
      const netQty = lp.netQty;
      const unitSell = Number(r.selling_price) || 0;
      const origCost = Number(r.original_unit_cost ?? r.unit_cost_at_sale ?? 0);
      const costUnknown = lp.costUnknown;
      const revenue = lp.revenue;
      const cost = lp.cost;
      const profit = lp.profit;
      const origRevenue = qtyRaw * unitSell - Number(r.line_discount || 0);
      const origProfit = origRevenue - qtyRaw * origCost;
      const wasEdited = Math.abs(Number(r.unit_cost_at_sale || 0) - origCost) > 0.001;
      const hasReturn = retQty > 0;

      const key = r.product_id ?? r.product_name;
      const prev = map.get(key) ?? { product_id: r.product_id, product_name: r.product_name, brand: r.brand, model: r.model, color: r.color, product_type: r.product_type, capacity: r.capacity, size: r.size, qty: 0, gross_qty: 0, returned_qty: 0, revenue: 0, cost: 0, profit: 0, margin: 0, cost_unknown: true };
      prev.qty += netQty;
      prev.gross_qty += qtyRaw;
      prev.revenue += revenue; prev.cost += cost; prev.profit += profit;
      if (!costUnknown) prev.cost_unknown = false;
      prev.margin = prev.revenue > 0 ? (prev.profit / prev.revenue) * 100 : 0;
      map.set(key, prev);

      const inv = r.invoice;
      const ip: InvRow = invMap.get(inv.id) ?? { invoice_id: inv.id, invoice_number: inv.invoice_number, created_at: inv.invoice_date ?? inv.created_at, revenue: 0, cost: 0, profit: 0, margin: 0, has_return: false, was_edited: false, is_migrated: !!inv.is_migrated, cost_unknown: true, original_profit: 0 };
      ip.revenue += revenue; ip.cost += cost; ip.profit += profit;
      ip.original_profit += origProfit;
      ip.has_return = ip.has_return || hasReturn;
      ip.was_edited = ip.was_edited || wasEdited;
      if (!costUnknown) ip.cost_unknown = false;
      ip.margin = ip.revenue > 0 ? (ip.profit / ip.revenue) * 100 : 0;
      invMap.set(inv.id, ip);
    }

    // the returns of the period: off their product (qty, money, cost back) and one row each in «حسب الفاتورة»
    let cashierInv: Set<string> | null = null;
    if (cashierId && retLines.length) {
      const ids = Array.from(new Set(retLines.map((l) => l.invoice_id)));
      const { data: ci } = await supabase.from("invoices").select("id").in("id", ids).eq("cashier_id", cashierId);
      cashierInv = new Set(((ci ?? []) as any[]).map((x) => x.id));
    }
    for (const l of retLines) {
      if (hideLegacy && l.archive_invoice) continue;
      if (cashierInv && !cashierInv.has(l.invoice_id)) continue;
      if (categoryId && (l.product_id ? productCat[l.product_id] : null) !== categoryId) continue;
      const key = l.product_id ?? l.product_name;
      const prev = map.get(key) ?? { product_id: l.product_id, product_name: l.product_name, qty: 0, gross_qty: 0, returned_qty: 0, revenue: 0, cost: 0, profit: 0, margin: 0, cost_unknown: false } as Row;
      prev.qty -= l.quantity;
      prev.returned_qty += l.quantity;
      prev.revenue -= l.refund; prev.cost -= l.cost; prev.profit -= l.refund - l.cost;
      prev.margin = prev.revenue > 0 ? (prev.profit / prev.revenue) * 100 : 0;
      map.set(key, prev);
      const rk = `ret:${l.return_id}`;
      const rr: InvRow = invMap.get(rk) ?? { invoice_id: l.invoice_id, invoice_number: `${l.return_number} (مرتجع ${l.invoice_number})`, created_at: `${l.return_day}T12:00:00+02:00`, revenue: 0, cost: 0, profit: 0, margin: 0, has_return: true, is_return: true, was_edited: false, is_migrated: l.archive_invoice, cost_unknown: false, original_profit: 0 };
      rr.revenue -= l.refund; rr.cost -= l.cost; rr.profit -= l.refund - l.cost;
      rr.original_profit = rr.profit;
      invMap.set(rk, rr);
    }

    // Enrich rows with batch breakdown (weighted avg of base + shipping share per unit)
    const pids = Array.from(map.keys()).filter((k) => /^[0-9a-f-]{36}$/i.test(k));
    if (pids.length) {
      const { data: batches } = await supabase
        .from("product_batches" as any)
        .select("product_id, quantity_purchased, base_purchase_price, shipping_cost_per_unit, true_unit_cost, cost_price")
        .in("product_id", pids);
      const agg = new Map<string, { qty: number; base: number; ship: number; trueC: number }>();
      (batches ?? []).forEach((b: any) => {
        const q = Number(b.quantity_purchased || 0);
        const a = agg.get(b.product_id) ?? { qty: 0, base: 0, ship: 0, trueC: 0 };
        a.qty += q;
        a.base += q * Number(b.base_purchase_price || b.cost_price || 0);
        a.ship += q * Number(b.shipping_cost_per_unit || 0);
        a.trueC += q * Number(b.true_unit_cost || b.cost_price || 0);
        agg.set(b.product_id, a);
      });
      map.forEach((r, k) => {
        const a = agg.get(k);
        if (a && a.qty > 0) {
          r.base_unit = a.base / a.qty;
          r.shipping_unit = a.ship / a.qty;
          r.true_unit = a.trueC / a.qty;
        }
      });
    }
    setRows(Array.from(map.values()).sort((a, b) => b.profit - a.profit));
    setInvRows(Array.from(invMap.values()).sort((a, b) => b.created_at.localeCompare(a.created_at)));
  };

  useEffect(() => { if (tenantId) load(); /* eslint-disable-next-line */ }, [tenantId, hideLegacy]);
  useRealtimeRefresh(["invoices", "invoice_items", "returns", "return_items"], () => { if (tenantId) load(); });

  // realtime: refresh totals when new invoices/items arrive
  useEffect(() => {
    if (!tenantId) return;
    const ch = supabase
      .channel(`profit-${tenantId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "invoice_items" }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "invoices" }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "product_batches" }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line
  }, [tenantId, from, to, branchId, cashierId, categoryId]);

  const totals = useMemo(() => {
    const revenue = rows.reduce((s, r) => s + r.revenue, 0);
    const cost = rows.reduce((s, r) => s + r.cost, 0);
    const profit = revenue - cost;
    const best = rows.reduce<Row | null>((b, r) => (!b || r.margin > b.margin ? r : b), null);
    const worst = rows.reduce<Row | null>((b, r) => (!b || r.margin < b.margin ? r : b), null);
    return { revenue, cost, profit, best, worst };
  }, [rows]);

  return (
    <Wrapper>
      <PageHeader
        title="تقرير الربحية (Profitability)"
        subtitle={`ربح فعلي محسوب من متوسط التكلفة وقت البيع — ${fin("grossProfit")} و${fin("margin")}`}
        actions={
          <Button
            onClick={() => tenantId && generateProfitReport({
              tenantId,
              branchId: branchId || null,
              branchName: branchId ? (branches.find((b) => b.id === branchId)?.name ?? "—") : "كل الفروع",
              from, to,
              userName: profile?.name ?? "—",
            })}
            disabled={!tenantId}
            className="gap-2"
          >
            <FileText className="w-4 h-4" /> تحميل PDF الربحية
          </Button>
        }
      />
      <ReportIntro
        icon="📊"
        title="تقرير الربحية — المحاسبة الدقيقة"
        purpose="الجواب الرسمي على سؤال: 'كسبت كام فعلاً؟' محسوب بمتوسط تكلفة كل صنف في فرعه، على مستوى كل فاتورة ومنتج."
        shows={[
          "المبيعات (Revenue) − تكلفة البضاعة المباعة (COGS) = صافي الربح (Net Profit) + هامش الربح (Profit Margin) %",
          "ربح كل فاتورة، كل منتج، وكل دفعة شراء (Drill-down)",
          "فلاتر بالفرع، أمين الصندوق، الفئة، والفترة الزمنية",
          "أعلى/أقل 10 منتجات بالهامش (جودة الربح)",
        ]}
        unique="المصدر الرئيسي لحساب الأرباح بدقة؛ كل أرقام الربح في النظام تعتمد عليه."
        accent="info"
      />


      {hasAnyMigrated && (
        <div className="card-elevated p-3 mb-3 border-amber-500/30 bg-amber-500/5 flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm text-amber-700 dark:text-amber-400 flex items-center gap-2">
            ⚠️ <span>بعض السجلات مستوردة من نظام قديم — التكلفة فيها قد تظهر <b>"غير متاح"</b> لأنها تم تسجيلها من غير تكلفة.</span>
          </div>
          <label className="flex items-center gap-2 text-xs cursor-pointer select-none">
            <input type="checkbox" checked={hideLegacy} onChange={(e) => setHideLegacy(e.target.checked)} className="h-4 w-4" />
            <span>إخفاء السجلات القديمة المستوردة</span>
          </label>
        </div>
      )}


      <PermCard label="فلاتر تقرير الربحية">
      <div className="card-elevated p-4 mb-4 grid md:grid-cols-6 gap-3">
        <div><Label className="text-xs">من تاريخ</Label><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><Label className="text-xs">إلى تاريخ</Label><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <div>
          <Label className="text-xs">الفرع</Label>
          <select className="w-full h-9 rounded-md border border-input bg-background px-2 text-sm" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">كل الفروع</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </div>
        <div>
          <Label className="text-xs">أمين الصندوق / البائع</Label>
          <select className="w-full h-9 rounded-md border border-input bg-background px-2 text-sm" value={cashierId} onChange={(e) => setCashierId(e.target.value)}>
            <option value="">الكل</option>
            {cashiers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <Label className="text-xs">فئة المنتج</Label>
          <select className="w-full h-9 rounded-md border border-input bg-background px-2 text-sm" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">الكل</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div className="flex items-end"><Button onClick={load} className="w-full" disabled={loading}>{loading ? <Loader2 className="w-4 h-4 animate-spin" /> : "تشغيل"}</Button></div>
      </div>
      </PermCard>

      <div className="grid md:grid-cols-4 gap-3 mb-4">
        <StatCard label="المبيعات (Revenue)" value={formatEGP(totals.revenue)} icon={<DollarSign />} accent="primary" hint="إجمالي المبيعات بعد المرتجعات" />
        <StatCard label="تكلفة البضاعة المباعة (COGS)" value={formatEGP(totals.cost)} icon={<Wallet />} accent="warning" hint="تكلفة البضاعة المباعة (بمتوسط التكلفة)" />
        <StatCard label="صافي الربح (Net Profit)" value={canViewNetProfit ? formatEGP(totals.profit) : NET_PROFIT_MASK} icon={<TrendingUp />} accent={canViewNetProfit ? (totals.profit >= 0 ? "success" : "destructive") : undefined} hint="الإيراد − التكلفة" />
        <PermCard label="أعلى/أقل هامش">
        <div className={`rounded-2xl p-4 h-full border border-secondary/30 bg-secondary/10 flex flex-col items-center justify-center text-center`}>
          <div className="text-sm font-semibold text-muted-foreground mb-2">أعلى/أقل هامش</div>
          <div className="text-sm font-bold text-success truncate w-full">↑ {totals.best?.product_name ?? "—"} ({totals.best?.margin.toFixed(1) ?? 0}%)</div>
          <div className={`text-sm font-bold truncate w-full mt-1 ${(totals.worst?.margin ?? 0) < 10 ? "text-destructive" : "text-warning"}`}>↓ {totals.worst?.product_name ?? "—"} ({totals.worst?.margin.toFixed(1) ?? 0}%)</div>
        </div>
        </PermCard>
      </div>

      {/* Top / Bottom margin lists — unique to Profitability (margin-quality view, not volume-based like Insights) */}
      {rows.length > 0 && (() => {
        const eligible = rows.filter((r) => !r.cost_unknown && r.qty > 0 && r.revenue > 0);
        const topMargin = [...eligible].sort((a, b) => b.margin - a.margin).slice(0, 10);
        const bottomMargin = [...eligible].sort((a, b) => a.margin - b.margin).slice(0, 10);
        return (
          <div className="grid md:grid-cols-2 gap-4 mb-4">
            <PermCard label="أعلى 10 منتجات بالهامش">
            <div className="card-elevated p-0 overflow-hidden border-r-4 border-success/50 shadow-sm">
              <div className="px-5 py-4 bg-success/10 border-b border-success/20 text-center">
                <h4 className="font-extrabold text-success text-base md:text-lg flex items-center justify-center gap-2"><TrendingUp className="w-5 h-5" /> أعلى 10 منتجات بالهامش</h4>
                <p className="mt-1 text-xs md:text-sm text-success/80">المنتجات الأكثر ربحية نسبةً للإيراد — ركز على دعم مبيعاتها.</p>
              </div>
              <PermTable className="w-full text-sm table-fixed">
                <colgroup>
                  <col className="w-10" />
                  <col />
                  <col className="w-16" />
                  <col className="w-28" />
                  <col className="w-20" />
                </colgroup>
                <thead className="bg-surface-2/60">
                  <tr>
                  <th className="px-2 py-2.5 text-center font-bold text-sm uppercase tracking-wide text-muted-foreground">#</th>
                    <th className="px-3 py-2.5 text-center font-bold text-sm uppercase tracking-wide text-foreground">اسم المنتج</th>
                    <th className="px-2 py-2.5 text-center font-bold text-sm uppercase tracking-wide text-muted-foreground">الكمية</th>
                    <th className="px-3 py-2.5 text-center font-bold text-sm uppercase tracking-wide text-muted-foreground">الربح</th>
                    <th className="px-2 py-2.5 text-center font-bold text-sm uppercase tracking-wide text-muted-foreground">الهامش</th>
                  </tr>
                </thead>
                <tbody>
                  {topMargin.length === 0 && <tr><td colSpan={5} className="text-center py-6 text-muted-foreground">لا يوجد</td></tr>}
                  {topMargin.map((r, i) => (
                    <tr key={r.product_id ?? r.product_name} className={`border-t border-border/50 align-middle hover:bg-success/5 transition-colors ${i % 2 === 1 ? "bg-surface/30" : ""}`}>
                      <td className="px-2 py-3 text-center text-muted-foreground font-semibold tabular-nums">{i + 1}</td>
                      <td className="px-3 py-3 font-semibold text-foreground break-words leading-snug text-center" title={r.product_name}>{r.product_name}<VariantLine attrs={r as any} className="block mt-0.5" /></td>
                      <td className="px-2 py-3 text-center font-bold tabular-nums">{r.qty}</td>
                      <td className="px-3 py-3 text-center whitespace-nowrap text-success font-extrabold tabular-nums">{formatEGP(r.profit)}</td>
                      <td className="px-2 py-3 text-center whitespace-nowrap font-extrabold text-success tabular-nums">{r.margin.toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </PermTable>
            </div>
            </PermCard>
            <PermCard label="أقل 10 منتجات بالهامش">
            <div className="card-elevated p-0 overflow-hidden border-r-4 border-destructive/50 shadow-sm">
              <div className="px-5 py-4 bg-destructive/10 border-b border-destructive/20 text-center">
                <h4 className="font-extrabold text-destructive text-base md:text-lg flex items-center justify-center gap-2"><TrendingDown className="w-5 h-5" /> أقل 10 منتجات بالهامش</h4>
                <p className="mt-1 text-xs md:text-sm text-destructive/80">منتجات بهامش ربح ضعيف — راجع التسعير أو تكلفة الشراء.</p>
              </div>
              <PermTable className="w-full text-sm table-fixed">
                <colgroup>
                  <col className="w-10" />
                  <col />
                  <col className="w-16" />
                  <col className="w-28" />
                  <col className="w-20" />
                </colgroup>
                <thead className="bg-surface-2/60">
                  <tr>
                    <th className="px-2 py-2.5 text-center font-bold text-sm uppercase tracking-wide text-muted-foreground">#</th>
                    <th className="px-3 py-2.5 text-center font-bold text-sm uppercase tracking-wide text-foreground">اسم المنتج</th>
                    <th className="px-2 py-2.5 text-center font-bold text-sm uppercase tracking-wide text-muted-foreground">الكمية</th>
                    <th className="px-3 py-2.5 text-center font-bold text-sm uppercase tracking-wide text-muted-foreground">الربح</th>
                    <th className="px-2 py-2.5 text-center font-bold text-sm uppercase tracking-wide text-muted-foreground">الهامش</th>
                  </tr>
                </thead>
                <tbody>
                  {bottomMargin.length === 0 && <tr><td colSpan={5} className="text-center py-6 text-muted-foreground">لا يوجد</td></tr>}
                  {bottomMargin.map((r, i) => (
                    <tr key={r.product_id ?? r.product_name} className={`border-t border-border/50 align-middle hover:bg-destructive/5 transition-colors ${i % 2 === 1 ? "bg-surface/30" : ""}`}>
                      <td className="px-2 py-3 text-center text-muted-foreground font-semibold tabular-nums">{i + 1}</td>
                      <td className="px-3 py-3 font-semibold text-foreground break-words leading-snug text-center" title={r.product_name}>{r.product_name}<VariantLine attrs={r as any} className="block mt-0.5" /></td>
                      <td className="px-2 py-3 text-center font-bold tabular-nums">{r.qty}</td>
                      <td className={`px-3 py-3 text-center whitespace-nowrap font-extrabold tabular-nums ${r.profit >= 0 ? "text-warning" : "text-destructive"}`}>{formatEGP(r.profit)}</td>
                      <td className={`px-2 py-3 text-center whitespace-nowrap font-extrabold tabular-nums ${r.margin < 10 ? "text-destructive" : "text-warning"}`}>{r.margin.toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </PermTable>
            </div>
            </PermCard>
          </div>
        );
      })()}


      <PermCard label="الربحية حسب المنتج">
      <div className="card-elevated overflow-hidden mb-4">
        <div className="px-5 py-4 border-b border-border bg-gradient-to-b from-surface-2/60 to-transparent text-center">
          <h3 className="font-extrabold text-base md:text-lg">الربحية حسب المنتج</h3>
          <p className="mt-1 text-xs md:text-sm text-muted-foreground max-w-2xl mx-auto">
            كل صف يوضح المنتج وكميته المباعة وإيراده الصافي بعد المرتجعات وتكلفته الحقيقية، مع ربحه وهامشه. اضغط الصف للتفاصيل.
          </p>
        </div>
        <div className="overflow-x-auto">
          <PermTable className="w-full text-xs md:text-sm border-collapse">
            <thead>
              <tr className="bg-surface-2 border-b-2 border-border">
                <th className="px-3 py-3 w-8"></th>
                <th className="px-3 py-3 text-right font-bold uppercase tracking-wider text-foreground/80 border-r border-border/60">اسم المنتج</th>
                <th className="px-3 py-3 text-center font-bold uppercase tracking-wider text-foreground/80 border-r border-border/60">الكمية المباعة</th>
                <th className="px-3 py-3 text-center font-bold uppercase tracking-wider text-foreground/80 border-r border-border/60">المرتجع</th>
                <th className="px-3 py-3 text-center font-bold uppercase tracking-wider text-foreground/80 border-r border-border/60">الصافي</th>
                <th className="px-3 py-3 text-center font-bold uppercase tracking-wider text-foreground/80 border-r border-border/60">الإيراد (صافي)</th>
                <th className="px-3 py-3 text-center font-bold uppercase tracking-wider text-foreground/80 border-r border-border/60">التكلفة</th>
                <th className="px-3 py-3 text-center font-bold uppercase tracking-wider text-foreground/80 border-r border-border/60">الربح (صافي)</th>
                <th className="px-3 py-3 text-center font-bold uppercase tracking-wider text-foreground/80 border-r border-border/60">الهامش %</th>
              </tr>
            </thead>
            <tbody>
              {loading && (<tr><td colSpan={9} className="text-center py-8 text-muted-foreground">جاري التحميل...</td></tr>)}
              {!loading && rows.length === 0 && (<tr><td colSpan={9} className="text-center py-8 text-muted-foreground">لا توجد بيانات</td></tr>)}
              {rows.map((r) => {
                const key = r.product_id ?? r.product_name;
                const open = expanded.has(key);
                const sellUnit = r.qty > 0 ? r.revenue / r.qty : 0;
                const profitUnit = r.qty > 0 ? (r.profit / r.qty) : 0;
                return (
                  <Fragment key={key}>
                    <tr key={key} className={`border-b border-border/60 hover:bg-primary/5 cursor-pointer transition-colors ${expanded.has(key) ? "bg-primary/5" : ""}`} onClick={() => {
                      const n = new Set(expanded); n.has(key) ? n.delete(key) : n.add(key); setExpanded(n);
                    }}>
                      <td className="px-3 py-3">{open ? <ChevronDown className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}</td>
                      <td className="px-3 py-3 font-semibold border-r border-border/40">{r.product_name}<VariantLine attrs={r as any} className="block mt-0.5" /></td>
                      <td className="px-3 py-3 text-center tabular-nums text-muted-foreground border-r border-border/40">{r.gross_qty}</td>
                      <td className="px-3 py-3 text-center tabular-nums border-r border-border/40">{r.returned_qty > 0 ? <span className="text-warning font-bold">{r.returned_qty}</span> : <span className="text-muted-foreground">0</span>}</td>
                      <td className="px-3 py-3 text-center tabular-nums font-bold border-r border-border/40">{r.qty}</td>
                      <td className="px-3 py-3 text-center tabular-nums whitespace-nowrap font-semibold border-r border-border/40">{formatEGP(r.revenue)}</td>
                      <td className="px-3 py-3 text-center tabular-nums whitespace-nowrap border-r border-border/40">
                        {r.cost_unknown
                          ? <span className="text-xs text-muted-foreground italic">غير متاح</span>
                          : formatEGP(r.cost)}
                      </td>
                      <td className={`px-3 py-3 text-center tabular-nums whitespace-nowrap font-extrabold border-r border-border/40 ${r.profit >= 0 ? "text-success" : "text-destructive"}`}>
                        {r.cost_unknown ? <span className="text-muted-foreground italic font-normal">غير متاح</span> : formatEGP(r.profit)}
                      </td>
                      <td className={`px-3 py-3 text-center tabular-nums whitespace-nowrap font-bold border-r border-border/40 ${!r.cost_unknown && r.margin < 10 ? "text-destructive" : ""}`}>
                        {r.cost_unknown ? "—" : `${r.margin.toFixed(1)}%`}
                      </td>
                    </tr>
                    {open && (
                      <tr key={`${key}-d`} className="bg-surface-2/30">
                        <td></td>
                        <td colSpan={8} className="px-4 py-3">
                          <div className="grid md:grid-cols-3 gap-3 text-xs">
                            <div className="flex justify-between border-b border-border/50 pb-1"><span className="text-muted-foreground">سعر الشراء الأساسي/الوحدة</span><b>{formatEGP(r.base_unit ?? 0)}</b></div>
                            <div className="flex justify-between border-b border-border/50 pb-1"><span className="text-muted-foreground">نصيب مصاريف الشحن/الوحدة</span><b className="text-amber-600">+ {formatEGP(r.shipping_unit ?? 0)}</b></div>
                            <div className="flex justify-between border-b border-border/50 pb-1"><span className="text-muted-foreground">التكلفة الحقيقية/الوحدة</span><b className="text-primary">{formatEGP(r.true_unit ?? 0)}</b></div>
                            <div className="flex justify-between border-b border-border/50 pb-1"><span className="text-muted-foreground">متوسط سعر البيع/الوحدة</span><b>{formatEGP(sellUnit)}</b></div>
                            <div className="flex justify-between border-b border-border/50 pb-1"><span className="text-muted-foreground">الربح الحقيقي/الوحدة</span><b className={profitUnit >= 0 ? "text-success" : "text-destructive"}>{formatEGP(profitUnit)}</b></div>
                            <div className="flex justify-between border-b border-border/50 pb-1"><span className="text-muted-foreground">هامش الربح (Profit Margin)</span><b>{r.margin.toFixed(1)}%</b></div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </PermTable>
        </div>
      </div>
      </PermCard>

      <PermCard label="الربحية حسب الفاتورة">
      <div>
      <h3 className="font-bold mt-6 mb-2">حسب الفاتورة</h3>
      <DataTable loading={loading} rows={invRows as any} columns={[
        {
          key: "invoice_number",
          header: "الفاتورة",
          align: "center",
          render: (r: InvRow) => (
            <div className="flex items-center justify-center gap-1 flex-wrap">
              <span>{r.invoice_number}</span>
              {r.is_migrated && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground border border-border" title="مستوردة من نظام قديم">
                  بيانات مستوردة
                </span>
              )}
              {r.was_edited && (
                <span
                  className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 border border-amber-500/30"
                  title={`الربح الأصلي: ${formatEGP(r.original_profit)} ← الربح بعد التعديل: ${formatEGP(r.profit)}`}
                >تم التعديل</span>
              )}
              {r.is_return ? (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-600 border border-blue-500/30" title="المرتجع يتم احتسابه في يومه: أمواله يتم خصمها من الإيراد وتكلفته تعود">مرتجع في الفترة</span>
              ) : r.has_return && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-600 border border-blue-500/30" title="الفاتورة محسوبة كاملة في يومها؛ المرتجع يتم احتسابه في يومه هو">عليها مرتجع</span>
              )}
            </div>
          ),
        },
        { key: "created_at", header: "التاريخ", align: "center", render: (r: InvRow) => <span className="text-xs">{formatDateTime(r.created_at)}</span> },
        { key: "revenue", header: "الإيراد", align: "center", numeric: true, render: (r: InvRow) => formatEGP(r.revenue) },
        { key: "cost", header: "التكلفة", align: "center", numeric: true, render: (r: InvRow) => r.cost_unknown ? <span className="text-xs text-muted-foreground italic">غير متاح</span> : formatEGP(r.cost) },
        { key: "profit", header: "صافي الربح (Net Profit)", align: "center", numeric: true, render: (r: InvRow) => !canViewNetProfit ? <span className="text-muted-foreground italic">{NET_PROFIT_MASK}</span> : r.cost_unknown ? <span className="text-muted-foreground italic">غير متاح</span> : <span className={r.profit >= 0 ? "text-success font-bold" : "text-destructive font-bold bg-destructive/10 px-2 rounded"}>{formatEGP(r.profit)}</span> },
        { key: "margin", header: "الهامش %", align: "center", numeric: true, render: (r: InvRow) => r.cost_unknown ? "—" : `${r.margin.toFixed(1)}%` },

      ]} />
      </div>
      </PermCard>
    </Wrapper>
  );
}

