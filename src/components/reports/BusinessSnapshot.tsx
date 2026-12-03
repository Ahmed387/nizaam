import { useEffect, useState } from "react";
import { PermCard } from "@/contexts/PermCustomize";
import { PermTable } from "@/components/PermTable";
import { TrendingUp, TrendingDown, Boxes, Receipt, Wallet, Scale, HandCoins, Clock } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { rpcErrorText } from "@/lib/rpcError";
import { cairoTodayDay } from "@/lib/cairoDate";
import { formatEGP } from "@/lib/format";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StockMovementReport } from "@/components/reports/StockMovementReport";
import { fetchNetTotals } from "@/lib/ledger";
import { NET_PROFIT_MASK } from "@/lib/netProfitAccess";

type Row = {
  branch_id: string; branch: string; invoices: number; sales: number; returns: number; net_sales: number; cogs: number;
  collected: number; open_credit: number;
  gross_profit: number; expenses: number; net_profit: number | null; stock_value: number; stock_qty: number; stock_items: number;
  sold_ahead_of_stock: number;
  // 0135: the profit lines come from the books (same as the income statement and the distribution)
  operating_profit?: number | null; other_income?: number; count_diff?: number;
  // 0144: sold to / still owed by our own branches («فرع داخلي»)
  internal_sales?: number; internal_open?: number;
};
type Snapshot = { from: string; to: string; net_profit_hidden?: boolean; branches: Row[]; total: Omit<Row, "branch_id" | "branch" | "stock_items" | "sold_ahead_of_stock"> };

/** «هل بنكسب ولا بنخسر؟» + «بضاعة كل فرع تساوي كام؟» — one RPC (owner_business_snapshot), per branch and in total.
 *  Since migration 0135 its profit lines are the books (profit_statement_core): the same net profit as the income
 *  statement and the distribution, with «إيرادات أخرى» and «فروقات الجرد» as their own lines. */
export function BusinessSnapshot({ compact = false, defaultFrom }: { compact?: boolean; defaultFrom?: string }) {
  const today = cairoTodayDay();
  const [from, setFrom] = useState(defaultFrom ?? `${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [data, setData] = useState<Snapshot | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    setErr(null);
    supabase.rpc("owner_business_snapshot" as any, { p_from: from, p_to: to } as any).then(({ data, error }) => {
      if (off) return;
      if (error) { setErr(rpcErrorText(error, "تقرير «هل نربح أم نخسر؟»")); setData(null); } else setData(data as any);
    });
    return () => { off = true; };
  }, [from, to]);

  // owner 2026-11-14: «إجمالي المدين (لنا)» from the accounts' current balance (today), not unpaid invoices of the period
  const [debit, setDebit] = useState<{ all: number | null; byBranch: Record<string, number> }>({ all: null, byBranch: {} });
  useEffect(() => {
    let off = false;
    const ids = (data?.branches ?? []).map((b) => b.branch_id).filter(Boolean) as string[];
    Promise.all([fetchNetTotals(null).catch(() => null), ...ids.map((id) => fetchNetTotals(id).catch(() => null))]).then(([all, ...per]) => {
      if (off) return;
      const byBranch: Record<string, number> = {};
      ids.forEach((id, i) => { byBranch[id] = per[i]?.debit ?? 0; });
      setDebit({ all: all ? all.debit : per.reduce((x, p) => x + (p?.debit ?? 0), 0), byBranch });
    });
    return () => { off = true; };
  }, [data]);

  const t = data?.total as (Snapshot["total"] & { collected?: number; open_credit?: number }) | undefined;
  // 0251: a user without «رؤية صافي الربح» gets net / operating profit as null → «غير مصرح»
  const npHidden = !!data?.net_profit_hidden;
  const winning = (t?.net_profit ?? 0) >= 0;
  const np = (v: number | null | undefined) => (npHidden ? NET_PROFIT_MASK : formatEGP(v ?? 0));

  return (
    <div className="space-y-4">
      {!compact && (
        <div className="flex flex-wrap items-end gap-3">
          <div><Label className="text-xs">من</Label><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="h-9 w-40" /></div>
          <div><Label className="text-xs">إلى</Label><Input type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} className="h-9 w-40" /></div>
          <span className="text-xs text-muted-foreground">الأرقام بتاريخ المستند ومن الدفاتر (نفس قائمة الدخل والتوزيع). المبيعات بدون الضريبة والملغاة غير داخلة.</span>
        </div>
      )}
      {err && <div className="text-sm text-destructive">{err}</div>}

      {/* The verdict */}
      <PermCard label="الشركة كسبانة / خسرانة (صافي الربح)"><div className={`rounded-2xl border p-5 flex flex-wrap items-center justify-between gap-4 ${winning ? "border-success/40 bg-success/5" : "border-destructive/40 bg-destructive/5"}`}>
        <div className="flex items-center gap-3">
          {winning ? <TrendingUp className="w-9 h-9 text-success" /> : <TrendingDown className="w-9 h-9 text-destructive" />}
          <div>
            <div className="text-sm text-muted-foreground">{compact ? "هذا الشهر حتى اليوم" : `من ${from} إلى ${to}`}</div>
            <div className={`text-2xl font-extrabold ${winning ? "text-success" : "text-destructive"}`}>
              {npHidden ? <>صافي الربح: {NET_PROFIT_MASK}</> : <>{winning ? "الشركة كسبانة" : "الشركة خسرانة"} {formatEGP(Math.abs(t?.net_profit ?? 0))}</>}
            </div>
          </div>
        </div>
        <div className="text-xs text-muted-foreground leading-6">
          صافي المبيعات {formatEGP(t?.net_sales ?? 0)} − تكلفة البضاعة المباعة {formatEGP(t?.cogs ?? 0)} = مجمل ربح {formatEGP(t?.gross_profit ?? 0)}<br />
          − مصروفات التشغيل {formatEGP(t?.expenses ?? 0)} = ربح التشغيل {npHidden ? NET_PROFIT_MASK : formatEGP(t?.operating_profit ?? (t?.gross_profit ?? 0) - (t?.expenses ?? 0))}<br />
          + إيرادات أخرى {formatEGP(t?.other_income ?? 0)} + فروقات الجرد {formatEGP(t?.count_diff ?? 0)} = <b className="text-foreground">صافي {np(t?.net_profit)}</b>
        </div>
      </div></PermCard>

      {/* Money: sold vs really received vs still owed */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Kpi icon={<Receipt />} label="المبيعات (صافي)" value={t?.net_sales} hint={`${t?.invoices ?? 0} فاتورة − مردودات ${formatEGP(t?.returns ?? 0)}${(t?.internal_sales ?? 0) > 0.005 ? ` • منها بين الفروع ${formatEGP(t?.internal_sales ?? 0)}` : ""}`} />
        <Kpi icon={<HandCoins />} label="المحصّل فعلاً في اليد" value={t?.collected} hint="نقدي + بنك + محفظة دخلت من العملاء في الفترة، ناقص ما تم رده لهم" />
        <Kpi icon={<Clock />} label="إجمالي المدين (لنا)" value={debit.all ?? undefined} hint="مجموع أرصدة الحسابات المدينة اليوم (حساب جاري) — نفس كارت صفحة العملاء والموردين" />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Kpi icon={<Scale />} label="مجمل الربح" value={t?.gross_profit} hint={t?.net_sales ? `هامش ${(((t.gross_profit || 0) / t.net_sales) * 100).toFixed(1)}%` : undefined} />
        <Kpi icon={<Wallet />} label="مصروفات التشغيل" value={t?.expenses} hint="سندات صرف من تصنيفات «تُخصم من الربح»" />
        <Kpi icon={<Boxes />} label="قيمة البضاعة الآن (بالتكلفة)" value={t?.stock_value} hint={`${(t?.stock_qty ?? 0).toLocaleString("en-US")} قطعة في كل الفروع`} />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Kpi icon={<Scale />} label="ربح التشغيل" value={t?.operating_profit ?? undefined} masked={npHidden} hint="مجمل الربح − المصروفات" />
        <Kpi icon={<HandCoins />} label="إيرادات أخرى" value={t?.other_income} hint="سندات قبض إيرادات وعمولة التحويل الذي دفعها العميل" />
        <Kpi icon={<Boxes />} label="فروقات الجرد" value={t?.count_diff} hint="زيادة الجرد − العجز (سطر تلقائياً تحت الربح)" />
      </div>

      <PermCard label="جدول هل بنكسب لكل فرع"><div className="card-elevated overflow-x-auto">
        <PermTable className="w-full text-sm">
          <thead className="bg-surface-2">
            <tr className="text-xs">
              {["الفرع", "صافي المبيعات", "المحصّل فعلاً", "المدين (لنا)", "تكلفة المباع", "مجمل الربح", "المصروفات", "إيرادات أخرى", "فروقات الجرد", "صافي الربح", "قيمة البضاعة الآن", "عدد القطع"].map((h) => (
                <th key={h} className="px-3 py-2.5 font-extrabold text-center">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(data?.branches ?? []).map((b) => (
              <tr key={b.branch_id} className="border-t border-border/60 text-center tabular-nums">
                <td className="px-3 py-2 text-right font-semibold">{b.branch}</td>
                <td className="px-3 py-2">{formatEGP(b.net_sales)}</td>
                <td className="px-3 py-2 text-success">{formatEGP(b.collected ?? 0)}</td>
                <td className="px-3 py-2 text-success">{formatEGP(debit.byBranch[b.branch_id] ?? 0)}</td>
                <td className="px-3 py-2">{formatEGP(b.cogs)}</td>
                <td className="px-3 py-2">{formatEGP(b.gross_profit)}</td>
                <td className="px-3 py-2">{formatEGP(b.expenses)}</td>
                <td className="px-3 py-2">{formatEGP(b.other_income ?? 0)}</td>
                <td className="px-3 py-2">{formatEGP(b.count_diff ?? 0)}</td>
                <td className={`px-3 py-2 font-extrabold ${npHidden ? "text-muted-foreground" : (b.net_profit ?? 0) >= 0 ? "text-success" : "text-destructive"}`}>{np(b.net_profit)}</td>
                <td className="px-3 py-2 font-bold">{formatEGP(b.stock_value)}
                  {b.sold_ahead_of_stock > 0 && <div className="text-[10px] text-warning">بعد خصم {formatEGP(b.sold_ahead_of_stock)} مباع بالسالب</div>}
                </td>
                <td className="px-3 py-2">{Number(b.stock_qty).toLocaleString("en-US")}</td>
              </tr>
            ))}
          </tbody>
        </PermTable>
      </div></PermCard>
      {!compact && (
        <p className="text-xs text-muted-foreground">
          الربح هنا من الدفاتر: نفس رقم قائمة الدخل وتوزيع الأرباح بالظبط. تكلفة المباع = متوسط تكلفة الصنف في الفرع وقت بيعه، والمردود بيرجّع تكلفته في شهره.
          قيمة البضاعة = الكمية الموجودة × متوسط التكلفة. سداد الموردين وتحويلات الفروع وسلف الموظفين ليست مصروفات وليست محسوبة هنا.
        </p>
      )}
      {!compact && <div className="pt-4 border-t border-border/60"><StockMovementReport from={from} to={to} /></div>}
    </div>
  );
}

function Kpi({ icon, label, value, hint, masked }: { icon: React.ReactNode; label: string; value?: number; hint?: string; masked?: boolean }) {
  const neg = (value ?? 0) < 0;
  return (
    <PermCard label={label}><div className="card-elevated p-4">
      <div className="flex items-center gap-2 text-muted-foreground text-xs [&_svg]:w-4 [&_svg]:h-4">{icon}{label}</div>
      <div className={`text-xl font-extrabold mt-1 tabular-nums ${masked ? "text-muted-foreground" : neg ? "text-destructive" : ""}`}>{masked ? NET_PROFIT_MASK : formatEGP(value ?? 0)}</div>
      {hint && <div className="text-[11px] text-muted-foreground mt-0.5">{hint}</div>}
    </div></PermCard>
  );
}
