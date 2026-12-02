import type { TreasuryDetail } from "@/lib/treasuryVessels";
import { useMemo } from "react";
import { PermCard } from "@/contexts/PermCustomize";
import { ArrowDownCircle, ArrowUpCircle, ChevronDown, Landmark, Scale } from "lucide-react";
import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { FinancialAmount } from "@/components/FinancialAmount";
import { MetricHint } from "@/components/ui/MetricHint";

export interface PeriodTransaction {
  type: "income" | "expense" | string;
  payment_method: string | null;
  amount: number | string;
}

export interface TreasuryChannel {
  method: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  color: string;
  /** what the card shows, in words (owner 2026-11-26: «مفيش فيها اي توضيح») */
  meaning?: string;
}

/** 0287: a click on a card opens its movements (owner 2026-11-26 «اي كارت … يدخلني علي تفاصيل الكارت») */
export type TreasuryPick = TreasuryDetail;

/** a whole card is a button; the (i) inside keeps its own click */
function Clickable({ onPick, title, children, testId }: { onPick?: () => void; title: string; children: React.ReactNode; testId?: string }) {
  if (!onPick) return <>{children}</>;
  return (
    <div role="button" tabIndex={0} title={title} data-testid={testId} aria-label={title}
      className="cursor-pointer rounded-xl transition hover:ring-2 hover:ring-primary/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      onClick={onPick} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(); } }}>
      {children}
    </div>
  );
}
const stop = (e: React.SyntheticEvent) => e.stopPropagation();

interface Totals { income: number; expense: number; net: number }

const emptyTotals = (): Totals => ({ income: 0, expense: 0, net: 0 });

/** Memoized selector: period totals overall and per channel from the filtered movements. */
export function usePeriodTotals(rows: PeriodTransaction[], channels: TreasuryChannel[]) {
  return useMemo(() => {
    const overall = emptyTotals();
    const byChannel = new Map<string, Totals>(channels.map((c) => [c.method, emptyTotals()]));
    const known = new Set(channels.map((c) => c.method));
    for (const r of rows) {
      const amt = Number(r.amount) || 0;
      const key = known.has(String(r.payment_method)) ? String(r.payment_method) : "other";
      const bucket = byChannel.get(key) ?? emptyTotals();
      if (r.type === "income") { overall.income += amt; bucket.income += amt; }
      else { overall.expense += amt; bucket.expense += amt; }
      byChannel.set(key, bucket);
    }
    overall.net = overall.income - overall.expense;
    byChannel.forEach((t) => { t.net = t.income - t.expense; });
    return { overall, byChannel };
  }, [rows, channels]);
}

interface Props {
  cumulativeBalance: number;
  /** the balance when the period starts; null = still loading / unknown (the card is not drawn) */
  openingBalance?: number | null;
  periodRows: PeriodTransaction[];
  channels: TreasuryChannel[];
  loading?: boolean;
  lowThresholdAlert?: React.ReactNode;
  onPick?: (p: TreasuryPick) => void;
  /** owner 2026-11-30: the filter sits right under the balance card */
  afterBalance?: React.ReactNode;
  /** false = the vessel cards are not drawn here (the branch till shows them in the one «الأوعية» card) */
  showChannels?: boolean;
  /** each vessel with its balance now: the arrow beside the balance title picks which ones the big number adds up (default: the cash drawer) */
  vesselBalances?: { value: string; label: string; balance: number }[];
}

export function TreasuryMetricsGrid({ cumulativeBalance, openingBalance, periodRows, channels, loading, lowThresholdAlert, onPick, afterBalance, showChannels = true, vesselBalances }: Props) {
  const [picked, setPicked] = useState<string[]>(["cash"]);
  const choices = vesselBalances ?? [];
  const allPicked = choices.length > 0 && choices.every((c) => picked.includes(c.value));
  const chosen = choices.filter((c) => picked.includes(c.value));
  const shownBalance = !choices.length || allPicked ? cumulativeBalance : Math.round(chosen.reduce((t, c) => t + c.balance, 0) * 100) / 100;
  const heroLabel = !choices.length || allPicked ? "رصيد الخزنة دلوقتي (كل الأوعية)"
    : chosen.length === 1 ? `رصيد الخزنة — ${chosen[0].label}${chosen[0].value === "cash" ? " (الدرج)" : ""}` : chosen.length === 0 ? "رصيد الخزنة — لا وعاء" : `رصيد الخزنة — ${chosen.length} أوعية`;
  const toggle = (v: string) => setPicked((p) => (p.includes(v) ? p.filter((x) => x !== v) : [...p, v]));
  const pick = (p: TreasuryPick) => (onPick ? () => onPick(p) : undefined);
  const { overall, byChannel } = usePeriodTotals(periodRows, channels);

  return (
    <div className="space-y-4 mb-6" dir="rtl">
      {/* 1. Global cumulative balance — independent of filters */}
      <PermCard label="رصيد الخزنة دلوقتي (كل الأوعية)"><Clickable onPick={pick({ kind: "balance" })} title="اضغط تشوف كل حركات الخزنة من أول يوم" testId="card-balance"><div className="card-elevated p-6 text-center">
        <div className="text-sm text-muted-foreground mb-1 flex items-center justify-center gap-1 flex-wrap">
          {heroLabel}
          {choices.length > 0 && (
            <span onClick={stop} onKeyDown={stop}>
              <Popover>
                <PopoverTrigger asChild>
                  <button type="button" data-testid="balance-vessels" aria-label="اختيار الأوعية اللي يتحسب رصيدها" className="inline-flex h-6 w-6 items-center justify-center rounded-md border bg-background hover:bg-muted"><ChevronDown className="h-4 w-4" /></button>
                </PopoverTrigger>
                <PopoverContent align="center" className="w-64 p-2" dir="rtl">
                  <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 font-bold hover:bg-muted" data-testid="balance-vessel-all">
                    <Checkbox checked={allPicked} onCheckedChange={(c) => setPicked(c ? choices.map((x) => x.value) : [])} />
                    <span className="flex-1">جميع الأوعية</span><FinancialAmount value={cumulativeBalance} size="sm" />
                  </label>
                  <div className="my-1 border-t" />
                  {choices.map((c) => (
                    <label key={c.value} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 hover:bg-muted" data-testid={`balance-vessel-${c.value}`}>
                      <Checkbox checked={picked.includes(c.value)} onCheckedChange={() => toggle(c.value)} />
                      <span className="flex-1">{c.label}</span><FinancialAmount value={c.balance} size="sm" />
                    </label>
                  ))}
                </PopoverContent>
              </Popover>
            </span>
          )}
          <span onClick={stop}><MetricHint
            label="شرح رصيد الخزنة دلوقتي"
            meaning="صافي النقدية المتبقية فعليًا بكل أوعية هذا الفرع حتى اللحظة، ولا يتأثر بأي فلتر. الرقم السالب يعني أن المصروفات وسندات الصرف والتحويلات الصادرة المسجلة تجاوزت المقبوضات المسجلة للفرع."
            source="سجل حركات الخزينة للفرع كاملًا (get_branch_wallet_balances)."
            formula="Σ amount (type = income) − Σ amount (type = expense) لكل حركات الفرع منذ البداية"
          /></span>
          <span className="text-xs">(من أول يوم — الفلاتر مش بتغيّره)</span>
        </div>
        <FinancialAmount value={shownBalance} size="hero" className="gradient-text font-extrabold" />
        {lowThresholdAlert}
      </div></Clickable></PermCard>

      {afterBalance}

      {/* 2. Period summary — follows all filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {openingBalance !== undefined && (
          <PeriodCard testId="card-opening" title="الرصيد الافتتاحي" tone="text-primary" icon={<Landmark className="w-5 h-5" />}
            value={openingBalance ?? 0} loading={loading || openingBalance === null}
            hint={{ meaning: "رصيد الخزنة (كل الأوعية) في أول يوم من الفترة المختارة، قبل أي حركة فيها.", source: "رصيد الخزنة دلوقتي ناقص صافي كل الحركات من أول يوم في الفترة لحد دلوقتي.", formula: "الرصيد الافتتاحي = رصيد دلوقتي − (دخل − خرج) من أول الفترة" }} />
        )}
        <PeriodCard onPick={pick({ kind: "income" })} pickTitle="اضغط تشوف حركات الدخل بس في الفترة دي" testId="card-income"
          title="إجمالي اللي دخل الخزنة في الفترة (+)" tone="text-success" icon={<ArrowDownCircle className="w-5 h-5" />}
          value={overall.income} loading={loading}
          hint={{ meaning: "كل المقبوضات الداخلة للفرع ضمن الفلاتر المطبقة فقط.", source: "حركات الخزينة المفلترة (نفس فلاتر الجدول).", formula: "Σ amount حيث type = income ضمن النطاق المفلتر" }}
        />
        <PeriodCard onPick={pick({ kind: "expense" })} pickTitle="اضغط تشوف حركات الخرج بس في الفترة دي" testId="card-expense"
          title="إجمالي اللي خرج من الخزنة في الفترة (−)" tone="text-destructive" icon={<ArrowUpCircle className="w-5 h-5" />}
          value={overall.expense} loading={loading}
          hint={{ meaning: "كل المصروفات وسندات الصرف والتحويلات الخارجة ضمن الفلاتر المطبقة فقط.", source: "حركات الخزينة المفلترة (نفس فلاتر الجدول).", formula: "Σ amount حيث type = expense ضمن النطاق المفلتر" }}
        />
        <PeriodCard onPick={pick({ kind: "net" })} pickTitle="اضغط تشوف كل حركات الفترة دي" testId="card-net"
          title="صافي حركة الخزنة في الفترة (دخل − خرج)" tone={overall.net < 0 ? "text-destructive" : "text-success"} icon={<Scale className="w-5 h-5" />}
          value={overall.net} loading={loading}
          hint={{ meaning: "موجب = دخل الخزنة أكتر من اللي خرج في الفترة دي بس، سالب = خرج أكتر. ده مش رصيد الخزنة الكلي.", source: "حركات الخزينة المفلترة.", formula: "اللي دخل الخزنة في الفترة − اللي خرج منها في الفترة" }}
        />
      </div>

      {/* 3. Channels breakdown — follows filters */}
      {showChannels && <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {channels.map((c) => {
          const t = byChannel.get(c.method) ?? emptyTotals();
          const Icon = c.icon;
          return (
            <PermCard key={c.method} label={`وعاء ${c.label}`}><Clickable onPick={pick({ kind: "channel", method: c.method, label: c.label })}
              title={`${c.meaning ?? `اللي دخل وطلع من ${c.label} في الفترة دي`} — اضغط تشوف حركاته`} testId={`card-channel-${c.method}`}><div className="card-elevated p-4 h-full">
              <div className="flex items-center justify-center gap-1.5 mb-3 text-sm font-semibold">
                <Icon className={`w-5 h-5 ${c.color}`} />
                {c.label}
                <span onClick={stop}><MetricHint
                  label={`شرح ${c.label}`}
                  meaning={c.meaning ?? `اللي دخل وطلع من «${c.label}» في الفترة اللي فوق بس — مش رصيده الكلي.`}
                  source="حركات خزنة الفرع في الفترة دي، اللي طريقة دفعها الوعاء ده."
                  formula={`الصافي = اللي دخل ${c.label} − اللي طلع منه`}
                /></span>
              </div>
              <div className="space-y-1.5 text-sm">
                <Row label="دخل (+)" value={t.income} tone="text-success" />
                <Row label="خرج (−)" value={t.expense} tone="text-destructive" />
                <div className="border-t pt-1.5">
                  <Row label="الصافي (دخل − خرج)" value={t.net} tone={t.net < 0 ? "text-destructive" : "text-foreground"} bold />
                </div>
              </div>
            </div></Clickable></PermCard>
          );
        })}
      </div>}
    </div>
  );
}

function PeriodCard({ title, tone, icon, value, hint, loading, onPick, pickTitle, testId }: {
  onPick?: () => void; pickTitle?: string; testId?: string;
  title: string; tone: string; icon: React.ReactNode; value: number; loading?: boolean;
  hint: { meaning: string; source: string; formula: string };
}) {
  return (
    <PermCard label={title}><Clickable onPick={onPick} title={pickTitle ?? title} testId={testId}><div className="card-elevated p-5 text-center h-full">
      <div className="text-sm font-semibold flex items-center justify-center gap-1.5 mb-2">
        <span className={tone}>{icon}</span>{title}
        <span onClick={stop}><MetricHint {...hint} label={`شرح ${title}`} /></span>
      </div>
      {loading ? <div className="h-8 bg-muted rounded animate-pulse" /> : <FinancialAmount value={value} size="md" className={`font-extrabold ${tone}`} />}
    </div></Clickable></PermCard>
  );
}

function Row({ label, value, tone, bold }: { label: string; value: number; tone: string; bold?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <FinancialAmount value={value} size="sm" className={`${tone} ${bold ? "font-bold" : ""}`} />
    </div>
  );
}
