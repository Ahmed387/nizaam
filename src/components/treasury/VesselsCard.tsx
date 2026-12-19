import { fetchSpendable } from "@/lib/spendable";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, FileDown, FileSpreadsheet, FileText, Smartphone, Wallet } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { DEFAULT_BASIS, basisOf, fetchBasis, fetchPrefs, hiddenInCard, type AvailableBasis, type VesselPrefs } from "@/lib/vesselAvailable";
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
import { VesselAccountsPdfDialog } from "./VesselAccountBalances";
import { AccountLimitRow, byAvailable, limitBind, vesselIcon, vesselTint, type AccountPeriod } from "./AccountLimits";
import { isShared, loadNumberMoves, numberPeriod, numberUsage, type NumberMove } from "@/lib/sharedNumbers";
import { NumberBranchParts } from "@/components/treasury/NumberBranchParts";
import { NumberStatementButton } from "@/components/treasury/NumberStatement";
import { NumbersTable, type NumberRow } from "./NumbersTable";
import { UnassignedPickNumber } from "./UnassignedPickNumber";
import { inOutWord, shouldAutoOpen } from "@/lib/vesselUnassigned";

/** vessels whose «من غير رقم» window already opened by itself in this tab (owner: «يطلعلى شاشة») */
const autoOpened = new Set<string>();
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
  const { isOwner, isAdmin, tenantId } = useAuth() as any;
  /** 0418: the vessel whose money «من غير رقم» is open in «اختار الوعاء والرقم» */
  const [pickFor, setPickFor] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  // «المتاح للإرسال» is computed as the owner chose in settings → طرق الدفع (one setting for the company)
  const [basis, setBasis] = useState<AvailableBasis>(DEFAULT_BASIS);
  // owner 2026-12-19: each vessel may have its own choice and may be hidden from this card (settings → طرق الدفع)
  const [prefs, setPrefs] = useState<VesselPrefs>({});
  useEffect(() => {
    let on = true;
    fetchBasis(tenantId).then((b) => { if (on) setBasis(b); }).catch(() => {});
    fetchPrefs(tenantId).then((p) => { if (on) setPrefs(p); }).catch(() => {});
    return () => { on = false; };
  }, [tenantId]);
  const basisFor = (m: string) => basisOf(prefs, m, basis);
  const cardChannels = useMemo(() => channels.filter((c) => !hiddenInCard(prefs, c.method)), [channels, prefs]);
  const [accounts, setAccounts] = useState<VesselAccountRow[]>([]);
  const [usage, setUsage] = useState<AccountUsage[]>([]);
  const [methods, setMethods] = useState<PaymentMethodOption[]>([]);
  const [fees, setFees] = useState<{ payment_method: string | null; amount: number; type: string; vessel_account_id?: string | null }[] | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [pdfOpen, setPdfOpen] = useState(false);
  /** 0339: each number's scope (shared / dedicated), its last movement and its period in every branch — kept fresh */
  const [moves, setMoves] = useState<NumberMove[]>([]);
  const [openNum, setOpenNum] = useState<Set<string>>(new Set());
  const [branchWord, setBranchWord] = useState("هذا الفرع");
  /** owner 2026-12-02: closed = only the cash drawer; the arrow opens the other vessels */
  const [allOpen, setAllOpen] = useState(false);

  /** 0363: shared wallets — their whole balance (every branch) and this branch's own part */
  const [sharedWallets, setSharedWallets] = useState<Record<string, { whole: number; branchPart: number }>>({});
  useEffect(() => {
    let off = false;
    (supabase.rpc as any)("vessel_account_balances", { p_branch: branchId }).then(({ data }: any) => { if (!off) setAccounts((data ?? []) as VesselAccountRow[]); });
    fetchSpendable(branchId).then((m) => {
      if (off) return;
      setSharedWallets(Object.fromEntries(Object.entries(m).filter(([, v]) => v.shared).map(([k, v]) => [k, { whole: v.spendable, branchPart: v.branchPart }])));
    }).catch(() => {});
    loadAccountUsage().then((u) => { if (!off) setUsage(u); });
    loadAllPaymentMethods().then((m) => { if (!off) setMethods(m); });
    return () => { off = true; };
  }, [branchId, reload]);
  useEffect(() => {
    let off = false;
    supabase.from("branches").select("name").eq("id", branchId).maybeSingle()
      .then(({ data }: any) => { if (!off && data?.name) setBranchWord(String(data.name).trim()); });
    return () => { off = true; };
  }, [branchId]);
  // «على الخط» (owner 2026-12-08): a movement of ANY branch on a shared number shows here within ≈ 20 s, without a reload.
  // Till rows of other branches never reach this page by realtime (RLS), so the light readers are asked again instead.
  useEffect(() => {
    let off = false;
    const pull = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      loadNumberMoves(from, to).then((m) => { if (!off) setMoves(m); });
      loadAccountUsage().then((u) => { if (!off && u.length) setUsage(u); });
    };
    pull();
    const t = setInterval(pull, 20_000);
    const onShow = () => { if (document.visibilityState === "visible") pull(); };
    document.addEventListener("visibilitychange", onShow);
    return () => { off = true; clearInterval(t); document.removeEventListener("visibilitychange", onShow); };
  }, [branchId, from, to]);
  useEffect(() => {
    let off = false;
    setFees(null);
    fetchAllRows<any>(() => {
      let q: any = supabase.from("treasury").select("id,payment_method,amount,type,vessel_account_id").eq("is_fee", true).eq("branch_id", branchId);
      if (from) q = q.gte("transaction_date", from);
      if (to) q = q.lte("transaction_date", to);
      return q.order("id");
    }).then((d) => { if (!off) setFees(d); }).catch(() => { if (!off) setFees([]); });
    return () => { off = true; };
  }, [branchId, from, to]);

  const labels = useMemo(() => Object.fromEntries(methods.map((m) => [m.value, m.label])), [methods]);
  const feeRate = (m: string) => {
    const o = methods.find((x) => x.value === m);
    if (!o || !o.fee_value) return "لا توجد عمولة مسجَّلة";
    return o.fee_type === "percentage" ? `${o.fee_value}% من المبلغ` : `${formatEGP(o.fee_value)} ثابت للعملية`;
  };
  const lastShown = useRef<Set<string>>(new Set());
  const { shown: allShown, hidden, total, others: otherVessels } = vesselLines({
    channels: cardChannels, period: byChannel, accounts, cashBalance, walletBalances, fees: feeByMethod(fees ?? []), keep: new Set([...(narrowed ? lastShown.current : []), "cash"]),
    showAll: allOpen, shared: sharedWallets,
  });
  if (!narrowed && !loading) lastShown.current = new Set(allShown.map((v) => v.method));
  // the button counts every other vessel of the company, also the empty ones (owner 2026-12-08: always there, next to Excel / PDF)
  const others = otherVessels;
  const shown = allOpen ? allShown : allShown.filter((v) => v.method === "cash");
  // closed = the cash drawer only (or the first vessel when there is no cash row); «باقي الأوعية» shows every vessel.
  // (2026-12-03: a second switch `expanded` that nothing ever turned on kept the card on one row whatever the button said)
  const rows = allOpen ? shown : (shown.length ? [shown.find((v) => v.method === "cash") ?? allShown[0]].filter(Boolean) : allShown.slice(0, 1));
  const usageById = useMemo(() => new Map(usage.map((u) => [u.id, u])), [usage]);
  const moveById = useMemo(() => new Map(moves.map((m) => [m.id, m])), [moves]);
  /** a number dedicated to ANOTHER branch is not shown here (0339) */
  const mine = (a: VesselAccountRow) => { const m = a.vessel_account_id ? moveById.get(a.vessel_account_id) : undefined; return !m?.scope_branch_id || m.scope_branch_id === branchId; };
  /** 0418: «من غير رقم» per vessel (the row of accounts with no number) — only vessels that have numbers here */
  const numbersOf = (m: string) => accounts.filter((a) => a.payment_method === m && a.vessel_account_id && a.holder_name && mine(a))
    .map((a) => ({ id: a.vessel_account_id as string, holder: a.holder_name as string, number: a.account_number, balance: Number(a.balance) }));
  useEffect(() => {
    if (!isOwner || pickFor) return;
    const m = accounts.find((a) => !a.vessel_account_id && Math.abs(Number(a.balance)) >= 0.01 && numbersOf(a.payment_method).length > 0);
    if (m && shouldAutoOpen(autoOpened, branchId, m.payment_method, Number(m.balance))) setPickFor(m.payment_method);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts, isOwner, branchId, moves]);
  // each number's period (owner 2026-12-03): its own till rows in the filter, fees counted apart like the vessel row
  const periodByAccount = useMemo(() => {
    const out = new Map<string, AccountPeriod>();
    const at = (id: string) => { let p = out.get(id); if (!p) { p = { income: 0, expense: 0, fee: 0, feeCount: 0 }; out.set(id, p); } return p; };
    for (const r of periodRows) {
      if (!r.vessel_account_id) continue;
      const p = at(r.vessel_account_id);
      if (r.type === "income") p.income += Number(r.amount) || 0; else p.expense += Number(r.amount) || 0;
    }
    for (const f of fees ?? []) {
      if (!f.vessel_account_id) continue;
      const p = at(f.vessel_account_id);
      p.fee += f.type === "income" ? -Number(f.amount) : Number(f.amount);
      p.feeCount += f.type === "income" ? -1 : 1;
    }
    return out;
  }, [periodRows, fees]);
  const emptyPeriod: AccountPeriod = { income: 0, expense: 0, fee: 0, feeCount: 0 };
  const toggle = (m: string) => setOpen((p) => { const n = new Set(p); if (n.has(m)) n.delete(m); else n.add(m); return n; });
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const cell = "px-2 py-2.5 text-center tabular-nums whitespace-nowrap";

  /** every vessel (open or not) and every account with its limits — for Excel and PDF of the card */
  const exportData = () => {
    const vessels = allShown.map((v) => ({
      "الوعاء": v.label.replace(/^حركة\s+/, ""), "الرصيد الآن": v.balance, "منها في دفاتر الفرع": v.shared ? v.branchPart ?? 0 : "", "دخل الفترة": v.income, "خرج الفترة": v.expense, "صافي الفترة": v.net, "العمولة": v.fee, "عدد عمليات العمولة": v.feeCount,
    }));
    vessels.push({ "الوعاء": "مجموع كل الأوعية", "الرصيد الآن": total.balance, "منها في دفاتر الفرع": "", "دخل الفترة": total.income, "خرج الفترة": total.expense, "صافي الفترة": total.net, "العمولة": total.fee, "عدد عمليات العمولة": 0 });
    const accs = allShown.flatMap((v) => accounts.filter((a) => a.payment_method === v.method && a.holder_name && mine(a)).map((r) => {
      const u = r.vessel_account_id ? usageById.get(r.vessel_account_id) : undefined;
      const mv = r.vessel_account_id ? moveById.get(r.vessel_account_id) : undefined;
      return {
        "الوعاء": v.label.replace(/^حركة\s+/, ""), "صاحب الحساب": r.holder_name ?? "", "الرقم": r.account_number ?? "", "الحالة": isShared(mv) ? "مشترك" : `مخصص لـ ${mv?.scope_branch_name ?? ""}`.trim(),
        "الرصيد في الفرع": Number(r.balance), "في كل الفروع": u ? Number(u.balance) : "",
        "الليميت اليومي": u?.daily_limit ?? "", "المُرسل اليوم": u ? Number(u.sent_today) : "", "الليميت الشهري": u?.monthly_limit ?? "", "المُرسل هذا الشهر": u ? Number(u.sent_month) : "",
        "المتاح الآن": u ? (limitBind(numberUsage(u, basisFor(v.method), Number(r.balance), isShared(mv))!).left ?? "مفتوح") : "", "حالة الحساب": r.is_active ? "نشط" : "موقوف",
      };
    }));
    return { vessels, accs };
  };
  const exportExcel = async () => {
    const { exportToExcel } = await import("@/lib/export");
    const { vessels, accs } = exportData();
    exportToExcel("الأوعية", [{ name: "الأوعية", rows: vessels }, ...(accs.length ? [{ name: "الحسابات", rows: accs }] : [])]);
  };
  const exportPdf = async () => {
    const { printReport } = await import("@/lib/export");
    const { sheetHtml } = await import("@/lib/tableExport");
    const { vessels, accs } = exportData();
    const t = (rows: Record<string, unknown>[]) => sheetHtml({ headers: Object.keys(rows[0]), rows: rows.map((r) => Object.values(r).map((x) => String(x))) });
    printReport("الأوعية", `<h1>الأوعية</h1><div class="meta">${from || "البداية"} إلى ${to || "النهاية"}</div>${t(vessels)}${accs.length ? `<h2>الحسابات وليميتها</h2>${t(accs)}` : ""}`, { landscape: true });
  };

  return (
    <PermCard label="الأوعية"><div className="card-elevated p-4 mb-6" data-testid="vessels-card">
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Wallet className="w-5 h-5 text-primary" />
        <h3 className="font-extrabold">الأوعية</h3>
        <span className="text-xs text-muted-foreground">الرصيد الآن، وحركة وعمولات الفترة التي في الفلتر</span>
        <span className="ms-auto inline-flex flex-wrap items-center gap-2">
          {others > 0 && (
            <Button type="button" size="sm" variant="outline" aria-expanded={allOpen} data-testid="vessels-toggle-all" onClick={() => setAllOpen((v) => !v)}
              title={allOpen ? "أغلق باقي الأوعية" : "اعرض كل الأوعية، ومنها الفارغة في هذا الفرع"}
              className="h-9 gap-1.5 rounded-full px-4 border-primary/50 bg-primary/10 text-primary hover:bg-primary/20">
              {allOpen ? "إخفاء الباقي" : `إظهار باقي الأوعية (${others})`}
              <ChevronDown className={`w-4 h-4 transition-transform ${allOpen ? "rotate-180" : ""}`} />
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" onClick={exportExcel} data-testid="vessels-export-excel"
            className="h-9 gap-1.5 rounded-full px-4 border-success/50 bg-success/10 text-success hover:bg-success/20"><FileSpreadsheet className="w-4 h-4" /> Excel</Button>
          <Button type="button" size="sm" variant="outline" onClick={exportPdf} data-testid="vessels-export-pdf"
            className="h-9 gap-1.5 rounded-full px-4 border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20"><FileText className="w-4 h-4" /> PDF</Button>
        </span>
        {usage.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => setPdfOpen(true)}><FileDown className="w-4 h-4 ml-1" /> كشف الحسابات PDF</Button>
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
            {rows.length === 0 && (
              <tr><td colSpan={6} className="p-4 text-center text-muted-foreground">{loading ? "جاري التحميل…" : "لا يوجد وعاء عليه رصيد أو حركة"}</td></tr>
            )}
            {rows.map((v) => {
              const list = accounts.filter((a) => a.payment_method === v.method && a.holder_name && mine(a));
              const isOpen = open.has(v.method);
              // 0311: money of this vessel that no number holds yet (e.g. every «سهل» row) — the owner splits it once
              const unassigned = Number(accounts.find((a) => a.payment_method === v.method && !a.vessel_account_id)?.balance ?? 0);
              const name = v.label.replace(/^حركة\s+/, "");
              const pick = onPick ? () => onPick({ kind: "channel", method: v.method, label: v.label }) : undefined;
              return (
                <Fragment key={v.method}>
                  <tr className={`border-b border-border ${pick ? "cursor-pointer hover:bg-primary/5" : ""}`} data-testid={`card-channel-${v.method}`}
                    role={pick ? "button" : undefined} tabIndex={pick ? 0 : undefined} onClick={pick}
                    onKeyDown={pick ? (e) => { if (e.key === "Enter") pick(); } : undefined}
                    title={`${v.meaning ?? `ما دخل وطلع من ${name} في هذه الفترة`} — اضغط ترى حركاته`}>
                    <td className="px-2 py-2.5 font-semibold">
                      <span className="flex items-center gap-1.5">
                        {list.length > 0 ? (
                          <button type="button" aria-expanded={isOpen} data-testid={`vessel-toggle-${v.method}`} onClick={(e) => { stop(e); toggle(v.method); }}
                            title={isOpen ? "أغلق الحسابات" : "افتح لعرض الأرقام التي داخل هذا الوعاء"} className="rounded p-0.5 hover:bg-muted">
                            <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? "" : "rotate-90"}`} />
                          </button>
                        ) : <span className="w-5" />}
                        {name}
                        {list.length > 0 && <span className="text-xs font-normal text-muted-foreground">({list.length} حساب)</span>}
                        <span onClick={stop}><MetricHint label={`شرح ${name}`}
                          meaning={v.meaning ?? `«${name}»: رصيده الآن، وما دخل وخرج منه في الفترة المحددة أعلاه، وعمولاته.`}
                          source="حركات خزينة الفرع الذي طريقة دفعها هذا الوعاء، وحسابات الوعاء، وسطور العمولة."
                          formula="صافي الفترة = المقبوضات − المدفوعات — أما الرصيد فمن أول يوم ولا يتغير بالفلتر" /></span>
                      </span>
                    </td>
                    <td className={`${cell} font-bold ${v.balance < 0 ? "text-destructive" : ""}`} data-testid={`vessel-balance-${v.method}`}>
                      {formatEGP(v.balance)}
                      {v.shared && (
                        <span className="block whitespace-nowrap text-[11px] font-normal text-muted-foreground" data-testid={`vessel-shared-${v.method}`}
                          title="المحفظة مشتركة بين كل الفروع: أي فرع يصرف منها ويقبض عليها. الرقم الكبير = المحفظة كلها، وده جزء هذا الفرع في دفاتره، والعدّ المشترك يسوّيه.">
                          مشتركة — منها في الفرع: <span className="tabular-nums">{formatEGP(v.branchPart ?? 0)}</span>
                        </span>
                      )}
                    </td>
                    <td className={`${cell} text-success`}>{formatEGP(v.income)}</td>
                    <td className={`${cell} text-destructive`}>{formatEGP(v.expense)}</td>
                    <td className={`${cell} font-semibold ${v.net < 0 ? "text-destructive" : ""}`}>{formatEGP(v.net)}</td>
                    <td className={cell} title={feeRate(v.method)}>
                      {v.feeCount ? <span><span className="text-destructive">{formatEGP(v.fee)}</span> <span className="text-[11px] text-muted-foreground">({v.feeCount} عملية)</span></span>
                        : <span className="text-muted-foreground">—</span>}
                    </td>
                  </tr>
                  {list.length > 0 && Math.abs(unassigned) >= 0.01 && (
                    /* 0418 (owner 2026-12-19 «مش عاوز حاجة اسمها حركات قديمة»): money with no number → pick its number */
                    <tr className="border-b border-border" data-testid={`unassigned-${v.method}`}><td colSpan={6} className="px-2 py-1.5 ps-9">
                      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-1.5 text-sm">
                        <Smartphone className="h-4 w-4 text-warning" />
                        <span>مبلغ على {name} بدون رقم: <b className="tabular-nums">{`${inOutWord(unassigned)} ${formatEGP(Math.abs(unassigned))}`}</b> — يجب نقله إلى رقم</span>
                        {(isOwner || isAdmin) && (
                          <Button type="button" size="sm" variant="outline" className="h-8 ms-auto border-warning/50" data-testid={`unassigned-open-${v.method}`}
                            onClick={(e) => { stop(e); setPickFor(v.method); }}>
                            {isOwner ? "اختر الرقم" : "اعرض الحركات"}
                          </Button>
                        )}
                      </div>
                    </td></tr>
                  )}
                  {isOpen && list.length > 0 && (
                    <tr className="border-b border-border bg-muted/20">
                      <td colSpan={6} className="px-2 py-2">
                        <NumbersTable icon={vesselIcon(v.method, name)} branchWord={branchWord} open={openNum}
                          onToggle={(k) => setOpenNum((p) => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; })}
                          rows={byAvailable(list.map((r): NumberRow & { usage?: any } => {
                            const id = r.vessel_account_id;
                            const mv = id ? moveById.get(id) : undefined;
                            const shared = isShared(mv);
                            const u = id ? usageById.get(id) : undefined;
                            const whole = u && u.balance != null ? Number(u.balance) : Number(r.balance);
                            return {
                              key: id ?? `${v.method}-none`, holder: r.holder_name ?? "من غير حساب", number: r.account_number, active: r.is_active,
                              shared, balance: shared ? whole : Number(r.balance), branchShare: Number(r.balance),
                              period: numberPeriod(mv, shared, (id && periodByAccount.get(id)) || emptyPeriod),
                              usage: numberUsage(u, basisFor(v.method), Number(r.balance), shared), move: mv,
                            };
                          }))}
                          renderCard={(row) => {
                            const acc = `${row.holder}${row.number ? ` ${row.number}` : ""}`;
                            const id = row.key.endsWith("-none") ? null : row.key;
                            return <><AccountLimitRow holder={row.holder} number={row.number} balance={Number(row.branchShare ?? row.balance)} usage={row.usage}
                              companyBalance={id ? usageById.get(id)?.balance : null} shared={row.shared} branchWord={branchWord}
                              icon={vesselIcon(v.method, name)} tint={vesselTint(v.method, name)} period={row.period}
                              active={row.active} testId={`vessel-row-${row.key}`}
                              onPick={onPickAccount ? () => onPickAccount({ method: v.method, methodLabel: labels[v.method] ?? name, accountId: id, accountName: acc }) : undefined} />
                              {row.shared && id && <NumberBranchParts accountId={id} />}
                              {id && <NumberStatementButton accountId={id} title={acc} from={from} to={to} />}</>;
                          }} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
          {allShown.length > 0 && (
            <tfoot>
              <tr className="bg-muted/40 font-bold">
                <td className="px-2 py-2.5">{allOpen ? "المجموع" : "مجموع كل الأوعية"}</td>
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
        {allOpen && hidden > 0 && `${hidden} ${hidden === 1 ? "وعاء غير ظاهر" : "أوعية غير ظاهرة"} لأنه لا يوجد فيها رصيد ولا حركة ولا عمولة — ستظهر تلقائيًا بمجرد أن يكون فيها رقم. `}
        الوعاء «المشترك» (من الإعدادات) محفظة واحدة لكل الفروع: يظهر برصيدها كله، وأي فرع يصرف منها ويقبض عليها، وتحته جزء هذا الفرع في دفاتره. الكاش والرقم «المخصص» لفرع رصيدهما لهذا الفرع فقط؛ والحد على مستوى الرقم كله. يكتب العمولةَ من يُجري العملية، والنقد ليس له عمولة.
      </p>
      {pickFor && (
        <UnassignedPickNumber open onOpenChange={(o) => { if (!o) setPickFor(null); }} branchId={branchId} branchWord={branchWord} method={pickFor}
          vesselName={(labels[pickFor] ?? channels.find((c: any) => c.method === pickFor)?.label ?? pickFor).replace(/^حركة\s+/, "")}
          numbers={numbersOf(pickFor)} canAssign={!!isOwner} onDone={() => setReload((n) => n + 1)} />
      )}
      <VesselAccountsPdfDialog open={pdfOpen} onOpenChange={setPdfOpen} usage={usage} labels={labels} />
    </div></PermCard>
  );
}
