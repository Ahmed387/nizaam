import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, FileDown, Wallet } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/fetchAll";
import { formatEGP } from "@/lib/format";
import { loadAllPaymentMethods, type PaymentMethodOption } from "@/lib/paymentMethods";
import { allowedNow, loadAccountUsage, type AccountUsage } from "@/lib/vesselAccounts";
import { feeByMethod, vesselLines, type VesselAccountRow } from "@/lib/vesselsCard";
import { Button } from "@/components/ui/button";
import { MetricHint } from "@/components/ui/MetricHint";
import { PermCard } from "@/contexts/PermCustomize";
import { PermTable } from "@/components/PermTable";
import { Bar, VesselAccountsPdfDialog } from "./VesselAccountBalances";
import { usePeriodTotals, type PeriodTransaction, type TreasuryChannel, type TreasuryPick } from "./TreasuryMetricsGrid";

/**
 * «الأوعية» (owner 2026-11-30 «الاول»): ONE card instead of three — the vessel cards (دخل / خرج / صافي of the period),
 * «حسابات الأوعية» (balance now + accounts and their sending limits) and «عمولات التحويل» (fees of the period).
 * One row per vessel: الرصيد دلوقتي · دخل · خرج · صافي الفترة · العمولة; ‹ opens its accounts. A vessel with every number
 * 0 is not shown, and shows by itself as soon as one number is not 0 (owner: «اخفي اللي مفيهوش حركة ولما يبقى فيها رقم
 * اظهره»). A click on a row opens its movements, a click on an account its own (0287).
 */
export function VesselsCard({ branchId, channels, periodRows, cashBalance, walletBalances, from, to, loading, onPick, onPickAccount, narrowed }: {
  branchId: string;
  channels: TreasuryChannel[];
  periodRows: PeriodTransaction[];
  cashBalance: number;
  walletBalances: Record<string, number>;
  from?: string; to?: string;
  loading?: boolean;
  onPick?: (p: TreasuryPick) => void;
  onPickAccount?: (a: { method: string; methodLabel: string; accountId: string | null; accountName: string }) => void;
  /** the page is filtered to one vessel / account / kind (a card click): keep the rows that were shown */
  narrowed?: boolean;
}) {
  const { byChannel } = usePeriodTotals(periodRows, channels);
  const [accounts, setAccounts] = useState<VesselAccountRow[]>([]);
  const [usage, setUsage] = useState<AccountUsage[]>([]);
  const [methods, setMethods] = useState<PaymentMethodOption[]>([]);
  const [fees, setFees] = useState<{ payment_method: string | null; amount: number; type: string }[] | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [pdfOpen, setPdfOpen] = useState(false);

  useEffect(() => {
    let off = false;
    (supabase.rpc as any)("vessel_account_balances", { p_branch: branchId }).then(({ data }: any) => { if (!off) setAccounts((data ?? []) as VesselAccountRow[]); });
    loadAccountUsage().then((u) => { if (!off) setUsage(u); });
    loadAllPaymentMethods().then((m) => { if (!off) setMethods(m); });
    return () => { off = true; };
  }, [branchId]);
  useEffect(() => {
    let off = false;
    setFees(null);
    fetchAllRows<any>(() => {
      let q: any = supabase.from("treasury").select("id,payment_method,amount,type").eq("is_fee", true).eq("branch_id", branchId);
      if (from) q = q.gte("transaction_date", from);
      if (to) q = q.lte("transaction_date", to);
      return q.order("id");
    }).then((d) => { if (!off) setFees(d); }).catch(() => { if (!off) setFees([]); });
    return () => { off = true; };
  }, [branchId, from, to]);

  const labels = useMemo(() => Object.fromEntries(methods.map((m) => [m.value, m.label])), [methods]);
  const feeRate = (m: string) => {
    const o = methods.find((x) => x.value === m);
    if (!o || !o.fee_value) return "لا توجد عمولة متسجلة";
    return o.fee_type === "percentage" ? `${o.fee_value}% من المبلغ` : `${formatEGP(o.fee_value)} ثابت للعملية`;
  };
  const lastShown = useRef<Set<string>>(new Set());
  const { shown, hidden, total } = vesselLines({
    channels, period: byChannel, accounts, cashBalance, walletBalances, fees: feeByMethod(fees ?? []), keep: narrowed ? lastShown.current : undefined,
  });
  if (!narrowed && !loading) lastShown.current = new Set(shown.map((v) => v.method));
  const usageById = useMemo(() => new Map(usage.map((u) => [u.id, u])), [usage]);
  const toggle = (m: string) => setOpen((p) => { const n = new Set(p); if (n.has(m)) n.delete(m); else n.add(m); return n; });
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const cell = "px-2 py-2.5 text-center tabular-nums whitespace-nowrap";

  return (
    <PermCard label="الأوعية"><div className="card-elevated p-4 mb-6" data-testid="vessels-card">
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Wallet className="w-5 h-5 text-primary" />
        <h3 className="font-extrabold">الأوعية</h3>
        <span className="text-xs text-muted-foreground">الرصيد الآن، وحركة وعمولات الفترة التي في الفلتر</span>
        {usage.length > 0 && (
          <Button size="sm" variant="outline" className="ms-auto" onClick={() => setPdfOpen(true)}><FileDown className="w-4 h-4 ml-1" /> PDF</Button>
        )}
      </div>
      <div className="overflow-x-auto">
        <PermTable noFilter noResize permTable="vessels" className="w-full text-sm" data-no-row-menu>
          <thead>
            <tr className="border-b border-border text-xs text-muted-foreground">
              <th className="px-2 py-2 text-start font-semibold">الوعاء</th>
              <th className="px-2 py-2 font-semibold">الرصيد الآن</th>
              <th className="px-2 py-2 font-semibold">دخل (+)</th>
              <th className="px-2 py-2 font-semibold">خرج (−)</th>
              <th className="px-2 py-2 font-semibold">صافي الفترة</th>
              <th className="px-2 py-2 font-semibold">العمولة</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr><td colSpan={6} className="p-4 text-center text-muted-foreground">{loading ? "جاري التحميل…" : "لا يوجد ولا وعاء عليه رصيد أو حركة"}</td></tr>
            )}
            {shown.map((v) => {
              const list = accounts.filter((a) => a.payment_method === v.method && a.holder_name);
              const isOpen = open.has(v.method);
              const name = v.label.replace(/^حركة\s+/, "");
              const pick = onPick ? () => onPick({ kind: "channel", method: v.method, label: v.label }) : undefined;
              return (
                <Fragment key={v.method}>
                  <tr className={`border-b border-border ${pick ? "cursor-pointer hover:bg-primary/5" : ""}`} data-testid={`card-channel-${v.method}`}
                    role={pick ? "button" : undefined} tabIndex={pick ? 0 : undefined} onClick={pick}
                    onKeyDown={pick ? (e) => { if (e.key === "Enter") pick(); } : undefined}
                    title={`${v.meaning ?? `الذي دخل وطلع من ${name} في هذه الفترة`} — اضغط ترى حركاته`}>
                    <td className="px-2 py-2.5 font-semibold">
                      <span className="flex items-center gap-1.5">
                        {list.length > 0 ? (
                          <button type="button" aria-expanded={isOpen} data-testid={`vessel-toggle-${v.method}`} onClick={(e) => { stop(e); toggle(v.method); }}
                            title={isOpen ? "أغلق الحسابات" : "افتح وشوف الأرقام الذي جوّا هذا الوعاء"} className="rounded p-0.5 hover:bg-muted">
                            <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? "" : "rotate-90"}`} />
                          </button>
                        ) : <span className="w-5" />}
                        {name}
                        {list.length > 0 && <span className="text-xs font-normal text-muted-foreground">({list.length} حساب)</span>}
                        <span onClick={stop}><MetricHint label={`شرح ${name}`}
                          meaning={v.meaning ?? `«${name}»: رصيده الآن، واللي دخل وطلع منه في الفترة التي فوق، وعمولاته.`}
                          source="حركات خزينة الفرع الذي طريقة دفعها هذا الوعاء، وحسابات الوعاء، وسطور العمولة."
                          formula="صافي الفترة = المقبوضات − المدفوعات — أما الرصيد فمن أول يوم ولا يتغير بالفلتر" /></span>
                      </span>
                    </td>
                    <td className={`${cell} font-bold ${v.balance < 0 ? "text-destructive" : ""}`}>{formatEGP(v.balance)}</td>
                    <td className={`${cell} text-success`}>{formatEGP(v.income)}</td>
                    <td className={`${cell} text-destructive`}>{formatEGP(v.expense)}</td>
                    <td className={`${cell} font-semibold ${v.net < 0 ? "text-destructive" : ""}`}>{formatEGP(v.net)}</td>
                    <td className={cell} title={feeRate(v.method)}>
                      {v.feeCount ? <span><span className="text-destructive">{formatEGP(v.fee)}</span> <span className="text-[11px] text-muted-foreground">({v.feeCount} عملية)</span></span>
                        : <span className="text-muted-foreground">—</span>}
                    </td>
                  </tr>
                  {isOpen && list.map((r) => {
                    const u = r.vessel_account_id ? usageById.get(r.vessel_account_id) : undefined;
                    const left = u ? allowedNow(u) : null;
                    const acc = `${r.holder_name ?? "من غير حساب"}${r.account_number ? ` ${r.account_number}` : ""}`;
                    const pickRow = onPickAccount ? () => onPickAccount({ method: v.method, methodLabel: labels[v.method] ?? name, accountId: r.vessel_account_id, accountName: acc }) : undefined;
                    return (
                      <tr key={r.vessel_account_id ?? `${v.method}-none`} className={`border-b border-border bg-muted/30 ${r.is_active ? "" : "opacity-60"}`}>
                        <td colSpan={6} className="px-8 py-2">
                          <div className={`flex justify-between gap-2 ${pickRow ? "cursor-pointer rounded hover:bg-primary/5" : ""}`} role={pickRow ? "button" : undefined}
                            tabIndex={pickRow ? 0 : undefined} onClick={pickRow} onKeyDown={pickRow ? (e) => { if (e.key === "Enter") pickRow(); } : undefined}
                            data-testid={`vessel-row-${r.vessel_account_id ?? `${v.method}-none`}`} title={pickRow ? "اضغط ترى حركات هذا الرقم" : undefined}>
                            <span className="truncate">{r.holder_name}{r.account_number && <span className="text-xs text-muted-foreground" dir="ltr"> {r.account_number}</span>}</span>
                            <span className={`tabular-nums font-semibold ${Number(r.balance) < 0 ? "text-destructive" : ""}`}>{formatEGP(Number(r.balance))}</span>
                          </div>
                          {u && (u.daily_limit != null || u.monthly_limit != null) && (
                            <div className="mt-1 grid gap-1 md:grid-cols-2">
                              <Bar label="اليوم" sent={Number(u.sent_today)} limit={u.daily_limit} />
                              <Bar label="هذا الشهر" sent={Number(u.sent_month)} limit={u.monthly_limit} />
                              <div className="text-[11px] text-muted-foreground">المسموح يتبعت الآن: <b>{left == null ? "مفتوح" : formatEGP(left)}</b></div>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </Fragment>
              );
            })}
          </tbody>
          {shown.length > 0 && (
            <tfoot>
              <tr className="bg-muted/40 font-bold">
                <td className="px-2 py-2.5">المجموع</td>
                <td className={`${cell} ${total.balance < 0 ? "text-destructive" : ""}`}>{formatEGP(total.balance)}</td>
                <td className={`${cell} text-success`}>{formatEGP(total.income)}</td>
                <td className={`${cell} text-destructive`}>{formatEGP(total.expense)}</td>
                <td className={`${cell} ${total.net < 0 ? "text-destructive" : ""}`}>{formatEGP(total.net)}</td>
                <td className={`${cell} text-destructive`}>{fees === null ? "…" : formatEGP(total.fee)}</td>
              </tr>
            </tfoot>
          )}
        </PermTable>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground" data-testid="vessels-hidden-note">
        {hidden > 0 && `${hidden} ${hidden === 1 ? "وعاء غير ظاهر" : "أوعية غير ظاهرة"} لأن لا يوجد رصيد ولا حركة ولا عمولة — ستظهر تلقائياً بمجرد أن يبقى فيها رقم. `}
        الرصيد هنا للفرع هذا فقط، والليميت على مستوى الشركة كلها لأن الحساب واحد. العمولة يكتبها الذي يعمل العملية، والنقد ليس له عمولة.
      </p>
      <VesselAccountsPdfDialog open={pdfOpen} onOpenChange={setPdfOpen} usage={usage} labels={labels} />
    </div></PermCard>
  );
}
