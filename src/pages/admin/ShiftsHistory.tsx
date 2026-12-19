import { FieldTitle } from "@/components/forms/Field";
import { getCairoDayBounds } from "@/lib/cairoDate";
import { PermTable } from "@/components/PermTable";
import { Fragment, useEffect, useMemo, useState } from "react";
import { getDisplaySettings, pagePeriod, periodRange } from "@/lib/displaySettings";
import { cairoTodayDay } from "@/lib/cairoDate";
import { ConditionalLayout } from "@/components/layout/ConditionalLayout";
import { PageHeader } from "@/components/layout/AppShell";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/fetchAll";
import { useAuth } from "@/contexts/AuthContext";
import { formatEGP, formatDateTime } from "@/lib/format";
import { Loader2, RefreshCw, AlarmClock, TrendingDown, Layers, ChevronDown, HandCoins, DoorClosed, Settings2, MonitorSmartphone } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { CalendarClock } from "lucide-react";
import { ShiftDiffPanel } from "@/components/shifts/ShiftDiffPanel";
import { ShiftClosingDiffPanel } from "@/components/shifts/ShiftClosingDiffPanel";
import { ShiftSettingsDialog } from "@/components/shifts/ShiftSettingsDialog";
import { BranchHoursDialog, BRANCH_HOURS_TABS, type BranchHoursTab } from "@/components/shifts/BranchHoursDialog";
import { ShiftDevicesDialog } from "@/components/shifts/ShiftDevicesDialog";
import { ActionsMenu } from "@/components/table/ActionsMenu";
import { SHIFT_DIFFS_OR, shiftDiffKinds } from "@/lib/shiftClosingDiff";
import { toast } from "sonner";
import { shiftPaymentBreakdown, ShiftPaymentLine, fetchShiftHandovers, recordMidShiftHandover, ShiftHandover } from "@/lib/shifts";
import { PAYMENT_METHOD_LABELS } from "@/lib/paymentMethods";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { FinancialAmount } from "@/components/FinancialAmount";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { closedTotals, fullDateTime, openingDiff, shiftFigures, shortDateTime, type LiveFigures } from "@/lib/shiftRows";

interface Row {
  id: string;
  branch_id: string;
  branch_name: string | null;
  cashier_id: string;
  cashier_name: string | null;
  closed_by_name: string | null;
  opened_at: string;
  closed_at: string | null;
  opening_cash: number;
  cash_sales: number | null;
  expected_cash: number | null;
  closing_cash: number | null;
  variance: number | null;
  status: string;
  reported_opening_cash?: number | null;
  expected_opening_cash?: number | null;
  /** 0358: a shift moved to «الورديات الملغاة» (the 26 before 9/12) — out of the table, the cards and the ranking */
  voided_at?: string | null; void_reason?: string | null;
}

export default function ShiftsHistory({ embedded = false }: { embedded?: boolean } = {}) {
  const { branches, isAdmin, isOwner } = useAuth();
  const nav = useNavigate();
  const [allRows, setRows] = useState<Row[]>([]);
  const [shiftView, setShiftView] = useState<"active" | "cancelled">("active");
  const activeRows = useMemo(() => allRows.filter((r) => !r.voided_at), [allRows]);
  const voidedRows = useMemo(() => allRows.filter((r) => !!r.voided_at), [allRows]);
  const rows = shiftView === "cancelled" ? voidedRows : activeRows;
  const [loading, setLoading] = useState(true);
  const [branchId, setBranchId] = useState("");
  // the period it opens on: settings ← «البحث والعرض» (owner 2026-12-10)
  const [from, setFrom] = useState(() => periodRange(pagePeriod(getDisplaySettings(), "shifts"), cairoTodayDay()).from);
  const [to, setTo] = useState(() => periodRange(pagePeriod(getDisplaySettings(), "shifts"), cairoTodayDay()).to);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const PAGE = 50;
  const [breakdowns, setBreakdowns] = useState<Record<string, ShiftPaymentLine[]>>({});
  const [handovers, setHandovers] = useState<Record<string, ShiftHandover[]>>({});
  const [hoShift, setHoShift] = useState<Row | null>(null);
  // 0369: «إعدادات الورديات» and «الجهاز والموقع»
  const [settingsOpen, setSettingsOpen] = useState(false);
  // «الفروع والورديات» (was a group of «الإعدادات», owner 2026-12-19): ?hours=<tab> opens it (old settings links land here)
  const [hoursParams, setHoursParams] = useSearchParams();
  const hoursTab = (BRANCH_HOURS_TABS as string[]).includes(hoursParams.get("hours") ?? "") ? (hoursParams.get("hours") as BranchHoursTab) : null;
  const setHoursTab = (t: BranchHoursTab | null) => { const n = new URLSearchParams(hoursParams); if (t) n.set("hours", t); else n.delete("hours"); setHoursParams(n, { replace: true }); };
  const [devShift, setDevShift] = useState<Row | null>(null);
  const [hoAmount, setHoAmount] = useState<number>(0);
  const [hoNotes, setHoNotes] = useState("");
  const [hoBusy, setHoBusy] = useState(false);
  const [live, setLive] = useState<Record<string, LiveFigures>>({});

  const loadHandovers = async (id: string) => {
    try {
      const list = await fetchShiftHandovers(id);
      setHandovers((p) => ({ ...p, [id]: list }));
    } catch { /* ignore */ }
  };

  const submitHandover = async () => {
    if (!hoShift) return;
    setHoBusy(true);
    try {
      await recordMidShiftHandover(hoShift.id, Number(hoAmount) || 0, hoNotes || undefined);
      toast.success("تم تسجيل تسليم العهدة — الوردية مستمرة وتم إبلاغ المالك");
      await loadHandovers(hoShift.id);
      setHoShift(null); setHoAmount(0); setHoNotes("");
    } catch (e: any) {
      toast.error(e.message ?? "تعذر تسجيل التسليم");
    } finally {
      setHoBusy(false);
    }
  };

  const toggleRow = async (id: string) => {
    if (expanded === id) return setExpanded(null);
    setExpanded(id);
    if (!handovers[id]) loadHandovers(id);
    if (!breakdowns[id]) {
      try {
        const lines = await shiftPaymentBreakdown(id);
        setBreakdowns((p) => ({ ...p, [id]: lines }));
      } catch (e: any) {
        toast.error(e.message ?? "تعذر تحميل تفاصيل الوردية");
      }
    }
  };




  // 0316: shifts opened with a drawer difference still waiting (and the one a notification points at)
  const [params] = useSearchParams();
  const askedDiff = params.get("diff");
  const [diffs, setDiffs] = useState<any[]>([]);
  // 0345: «الفروق النشطة / الملغاة» — opening AND closing differences; cancelled ones leave the active list
  const [diffView, setDiffView] = useState<"active" | "cancelled">("active");
  const [cancelledDiffs, setCancelledDiffs] = useState<any[]>([]);
  const loadDiffs = async () => {
    const cols = "id,branch_id,cashier_id,opened_at,opening_diff_state,closing_diff_state,reported_opening_cash,expected_opening_cash,variance,opening_settlement,closing_settlement";
    let q: any = (supabase.from("cashier_shifts" as any) as any).select(cols);
    q = askedDiff ? q.or(`${SHIFT_DIFFS_OR},id.eq.${askedDiff}`) : q.or(SHIFT_DIFFS_OR);
    const { data } = await q.order("opened_at", { ascending: false }).limit(30);
    setDiffs((data ?? []) as any[]);
    const { data: c } = await (supabase.from("cashier_shifts" as any) as any).select(cols)
      .or("opening_diff_state.eq.cancelled,closing_diff_state.eq.cancelled").order("opened_at", { ascending: false }).limit(100);
    setCancelledDiffs((c ?? []) as any[]);
  };
  useEffect(() => { loadDiffs(); }, [askedDiff]);
  // the opening difference column follows the server's state (rows from before 2026-12-03 had no expected amount)
  const [diffStates, setDiffStates] = useState<Record<string, string>>({});

  const load = async () => {
    setLoading(true);
    const build = () => {
      let q = supabase.from("v_shifts_history" as any).select("*").order("opened_at", { ascending: false }).order("id");
      if (branchId) q = q.eq("branch_id", branchId);
      if (from) q = q.gte("opened_at", getCairoDayBounds(from).startIso!);
      if (to) q = q.lte("opened_at", getCairoDayBounds(undefined, to).endIso!);
      return q;
    };
    let data: any[] = []; let error: any = null;
    try { data = await fetchAllRows<any>(build); } catch (e) { error = e; }
    setPage(1);
    if (error) toast.error(error.message);
    setRows((data ?? []) as any);
    setLoading(false);
    const ids = (data ?? []).map((r: any) => r.id);
    const states: Record<string, string> = {};
    for (let i = 0; i < ids.length; i += 200) {
      const { data: st } = await (supabase.from("cashier_shifts" as any) as any).select("id,opening_diff_state").in("id", ids.slice(i, i + 200));
      for (const x of (st ?? []) as any[]) states[x.id] = x.opening_diff_state;
    }
    setDiffStates(states);
    // open shifts: cash sales / expected up to now (stored only on closing) — migration 0224
    const openIds = (data ?? []).filter((r: any) => r.status === "open").map((r: any) => r.id);
    if (openIds.length) {
      const { data: lf, error: le } = await (supabase.rpc as any)("shift_live_figures", { p_ids: openIds });
      if (!le) setLive(Object.fromEntries(((lf ?? []) as any[]).map((x) => [x.shift_id, x])));
    } else setLive({});
  };

  useEffect(() => { load(); }, [branchId, from, to]);

  useEffect(() => {
    const ch = supabase
      .channel("shifts-history")
      .on("postgres_changes", { event: "*", schema: "public", table: "cashier_shifts" }, load)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [branchId, from, to]);

  // the cards and the ranking: active shifts only, whatever tab is shown
  const stats = useMemo(() => {
    const closed = activeRows.filter((r) => r.status !== "open");
    const totalVar = closed.reduce((s, r) => s + Number(r.variance ?? 0), 0);
    const auto = activeRows.filter((r) => r.status === "auto_closed").length;
    const open = activeRows.filter((r) => r.status === "open").length;
    const byCashier = new Map<string, { name: string; variance: number; count: number; auto: number; shortages: number; months: Set<string> }>();
    for (const r of closed) {
      const k = r.cashier_id;
      const cur = byCashier.get(k) ?? { name: r.cashier_name ?? "—", variance: 0, count: 0, auto: 0, shortages: 0, months: new Set<string>() };
      const v = Number(r.variance ?? 0);
      cur.variance += v;
      cur.count += 1;
      if (r.status === "auto_closed") cur.auto += 1;
      if (v < -0.01) cur.shortages += 1;
      cur.months.add(r.opened_at.slice(0, 7));
      byCashier.set(k, cur);
    }
    return {
      totalVar, auto, open,
      ranking: Array.from(byCashier.values())
        .map((c) => ({ ...c, avg: c.count ? c.variance / c.count : 0, monthsCount: c.months.size }))
        .sort((a, b) => a.variance - b.variance),
    };
  }, [activeRows]);

  const statusBadge = (s: string) =>
    s === "open" ? <Badge className="bg-warning text-warning-foreground">مفتوحة</Badge>
    : s === "uncounted" ? <Badge variant="destructive" title="أُغلقت تلقائيًا ولم يُعدّ الدرج بعد — يُعدّ عند فتح الوردية التالية">أُغلقت بدون عدّ</Badge>
    : s === "auto_closed" ? <Badge variant="destructive">إغلاق تلقائي</Badge>
    : <Badge className="bg-success text-success-foreground">مغلقة</Badge>;

  return (
    <ConditionalLayout embedded={embedded} variant="admin" title="سجل الورديات" subtitle="كل الورديات والعجز/الزيادة لكل كاشير"
      actions={
        <ActionsMenu testId="shifts-actions">
          {(isOwner || isAdmin) && <Button variant="outline" onClick={() => setSettingsOpen(true)} data-testid="open-shift-settings"><Settings2 className="w-4 h-4 me-1" />إعدادات الورديات</Button>}
          {(isOwner || isAdmin) && <Button variant="outline" onClick={() => setHoursTab("branch-hours")} data-testid="open-branch-hours"><CalendarClock className="w-4 h-4 me-1" />الفروع والورديات</Button>}
          <Button variant="outline" onClick={load}><RefreshCw className="w-4 h-4 me-1" />تحديث</Button>
        </ActionsMenu>
      }>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground flex items-center gap-1"><TrendingDown className="w-3.5 h-3.5" /> إجمالي العجز/الزيادة</div>
          <FinancialAmount value={stats.totalVar} size="md" className={`mt-1 justify-start font-extrabold ${stats.totalVar < 0 ? "text-destructive" : "text-success"}`} />
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground flex items-center gap-1"><AlarmClock className="w-3.5 h-3.5" /> ورديات قُفلت تلقائيًا</div>
          <div className="text-2xl font-extrabold mt-1 text-destructive">{stats.auto}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground flex items-center gap-1"><Layers className="w-3.5 h-3.5" /> ورديات مفتوحة الآن</div>
          <div className="text-2xl font-extrabold mt-1 text-warning">{stats.open}</div>
        </Card>
      </div>


      {(diffs.length > 0 || cancelledDiffs.length > 0) && (
        <Card className="p-4 mb-4 border-warning/40" id="opening-diffs">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <div className="font-bold text-sm">فروق عهدة الورديات</div>
              <div className="text-xs text-muted-foreground">فروق عند فتح الوردية أو قفلها تنتظر قرار المالك. الملغاة لا تحرك أي أموال.</div>
            </div>
            <div className="flex gap-2" role="tablist" aria-label="عرض الفروق">
              <button type="button" role="tab" aria-selected={diffView === "active"} onClick={() => setDiffView("active")} data-testid="diffs-active"
                className={`rounded-full border px-4 py-1.5 text-sm font-bold ${diffView === "active" ? "bg-primary text-primary-foreground border-primary" : "border-primary/40 text-foreground"}`}>
                الفروق النشطة ({diffs.length})
              </button>
              <button type="button" role="tab" aria-selected={diffView === "cancelled"} onClick={() => setDiffView("cancelled")} data-testid="diffs-cancelled"
                className={`rounded-full border px-4 py-1.5 text-sm font-bold ${diffView === "cancelled" ? "bg-destructive text-destructive-foreground border-destructive" : "border-destructive/40 text-foreground"}`}>
                الفروق الملغاة ({cancelledDiffs.length})
              </button>
            </div>
          </div>
          {diffView === "active" ? (
            diffs.length === 0 ? <div className="text-sm text-muted-foreground p-2">لا توجد فروق تنتظر القرار.</div> : (
            <div className="space-y-4">
              {diffs.map((x) => (
                <div key={x.id} className="rounded-lg border p-3 bg-background">
                  <div className="text-sm mb-2">
                    <span className="font-semibold">{branches.find((b) => b.id === x.branch_id)?.name ?? "فرع"}</span>
                    <span className="text-muted-foreground"> — فُتحت {formatDateTime(x.opened_at)}</span>
                  </div>
                  <div className="space-y-2">
                    {(shiftDiffKinds(x).length ? shiftDiffKinds(x) : ["opening" as const]).map((k) => k === "opening"
                      ? <ShiftDiffPanel key={k} shiftId={x.id} owner={isOwner} onChange={loadDiffs} />
                      : <ShiftClosingDiffPanel key={k} shiftId={x.id} owner={isOwner} onChange={loadDiffs} />)}
                  </div>
                </div>
              ))}
            </div>)
          ) : (
            <PermTable className="w-full text-sm" data-testid="cancelled-diffs">
              <thead className="bg-muted/50">
                <tr className="text-right whitespace-nowrap">
                  <th className="p-2">الفرع</th><th className="p-2">الوردية</th><th className="p-2">متى</th><th className="p-2 text-center">الفرق</th>
                  <th className="p-2">السبب</th><th className="p-2">أُلغي في</th>
                </tr>
              </thead>
              <tbody>
                {cancelledDiffs.length === 0 && <tr><td colSpan={6} className="p-4 text-center text-muted-foreground">لا توجد فروق ملغاة</td></tr>}
                {cancelledDiffs.flatMap((x) => {
                  const out: any[] = [];
                  if (x.opening_diff_state === "cancelled") out.push({ m: "عند الفتح", v: Number(x.reported_opening_cash ?? 0) - Number(x.expected_opening_cash ?? 0), st: x.opening_settlement });
                  if (x.closing_diff_state === "cancelled") out.push({ m: "عند القفل", v: Number(x.variance ?? 0), st: x.closing_settlement });
                  return out.map((o) => (
                    <tr key={x.id + o.m} className="border-t border-border whitespace-nowrap">
                      <td className="p-2">{branches.find((b) => b.id === x.branch_id)?.name ?? "—"}</td>
                      <td className="p-2 text-xs tabular-nums">{shortDateTime(x.opened_at)}</td>
                      <td className="p-2">{o.m}</td>
                      <td className="p-2 text-center tabular-nums text-muted-foreground line-through">{formatEGP(o.v)}</td>
                      <td className="p-2 text-xs">{o.st?.reason ?? "—"}</td>
                      <td className="p-2 text-xs tabular-nums">{shortDateTime(o.st?.at)}</td>
                    </tr>
                  ));
                })}
              </tbody>
            </PermTable>
          )}
        </Card>
      )}

      <Card className="p-4 mb-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
          <div>
            <FieldTitle>الفرع</FieldTitle>
            <select className="w-full h-10 rounded-md border border-input bg-background px-3 text-sm" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">كل الفروع</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
          <div><FieldTitle>من</FieldTitle><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><FieldTitle>إلى</FieldTitle><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
      </Card>

      <div className="mb-2 flex gap-2" role="tablist" data-testid="shift-view">
        <button type="button" role="tab" aria-selected={shiftView === "active"} onClick={() => { setShiftView("active"); setPage(1); }} data-testid="shifts-active"
          className={`rounded-full border px-4 py-1.5 text-sm font-bold ${shiftView === "active" ? "bg-primary text-primary-foreground border-primary" : "border-border"}`}>
          الورديات النشطة ({activeRows.length})
        </button>
        <button type="button" role="tab" aria-selected={shiftView === "cancelled"} onClick={() => { setShiftView("cancelled"); setPage(1); }} data-testid="shifts-cancelled"
          className={`rounded-full border px-4 py-1.5 text-sm font-bold ${shiftView === "cancelled" ? "bg-destructive text-destructive-foreground border-destructive" : "border-destructive/40"}`}>
          الورديات الملغاة ({voidedRows.length})
        </button>
      </div>
      {shiftView === "cancelled" && (
        <div className="mb-2 rounded-lg border border-destructive/30 bg-destructive/5 p-2.5 text-xs" data-testid="shifts-cancelled-note">
          ورديات خارج الحساب: لا تدخل في الكروت ولا في ترتيب الكاشيرات. لم تتحرك بها خزينة ولا فواتير.
          {voidedRows[0]?.void_reason ? ` السبب: ${voidedRows[0].void_reason}` : ""}
        </div>
      )}
      <Card className="overflow-x-auto">
        {loading ? (
          <div className="flex justify-center p-10"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>
        ) : (
          <TooltipProvider delayDuration={200}>
          <PermTable className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr className="text-right whitespace-nowrap">
                <th className="p-3">الكاشير</th>
                <th className="p-3">الفرع</th>
                <th className="p-3">الفتح</th>
                <th className="p-3">القفل</th>
                <th className="p-3">قفلها</th>
                <th className="p-3 text-center">افتتاحي</th>
                <th className="p-3 text-center">فرق الافتتاح</th>
                <th className="p-3 text-center">المبيعات النقدية</th>
                <th className="p-3 text-center">متوقع</th>
                <th className="p-3 text-center">فعلي</th>
                <th className="p-3 text-center">الفرق</th>
                <th className="p-3 text-center">الحالة</th>
                <th className="p-3 text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={13} className="p-6 text-center text-muted-foreground">لا توجد ورديات</td></tr>}
              {rows.slice((page - 1) * PAGE, page * PAGE).map((r) => {
                const f = shiftFigures(r, live[r.id]);
                const od = openingDiff({ ...r, opening_diff_state: diffStates[r.id] });
                const money = (v: number | null | undefined) => (v == null ? <span className="text-muted-foreground">—</span> : formatEGP(v));
                const tone = (v: number | null | undefined) => (Number(v ?? 0) < -0.005 ? "text-destructive" : Number(v ?? 0) > 0.005 ? "text-success" : "");
                return (
                <Fragment key={r.id}>
                  <tr className="border-t border-border whitespace-nowrap">
                    <td className="p-3 font-semibold">{r.cashier_name ?? "—"}</td>
                    <td className="p-3">{r.branch_name ?? "—"}</td>
                    <td className="p-3 text-xs tabular-nums" title={fullDateTime(r.opened_at)}>{shortDateTime(r.opened_at)}</td>
                    <td className="p-3 text-xs tabular-nums" title={fullDateTime(r.closed_at)}>{shortDateTime(r.closed_at)}</td>
                    <td className="p-3 text-xs">{r.closed_by_name ?? (r.status === "auto_closed" ? "النظام (تلقائي)" : "—")}</td>
                    <td className="p-3 text-center tabular-nums">{formatEGP(r.opening_cash)}</td>
                    <td className={`p-3 text-center tabular-nums font-semibold ${od != null && Math.abs(od) > 0.005 ? "text-destructive" : ""}`}
                        title={od != null ? `الكاشير عدّ ${formatEGP(Number(r.reported_opening_cash ?? 0))} — النظام متوقع ${formatEGP(Number(r.expected_opening_cash ?? 0))}` : undefined}>
                      {od == null ? <span className="text-muted-foreground">—</span> : formatEGP(od)}
                    </td>
                    <td className="p-3 text-center tabular-nums">{money(f.cash_sales)}</td>
                    <td className="p-3 text-center tabular-nums">{money(f.expected_cash)}</td>
                    <td className="p-3 text-center tabular-nums">{money(f.closing_cash)}</td>
                    <td className={`p-3 text-center tabular-nums font-bold ${tone(f.variance)}`}>{money(f.variance)}</td>
                    <td className="p-3 text-center">
                      {statusBadge(r.status === "auto_closed" && r.closing_cash == null ? "uncounted" : r.status)}
                      {f.live && <div className="text-[10px] text-muted-foreground mt-1">الأرقام حتى الآن</div>}
                    </td>
                    <td className="p-3">
                      <div className="flex items-center justify-center gap-1">
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="وسائل الدفع" onClick={() => toggleRow(r.id)}>
                              <ChevronDown className={`w-4 h-4 transition-transform ${expanded === r.id ? "rotate-180" : ""}`} />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>وسائل الدفع في الوردية</TooltipContent>
                        </Tooltip>
                        {(isOwner || isAdmin) && (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="الجهاز والموقع" onClick={() => setDevShift(r)}>
                                <MonitorSmartphone className="w-4 h-4" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>الجهاز والموقع عند فتح الوردية وقفلها</TooltipContent>
                          </Tooltip>
                        )}
                        {r.status === "open" && isAdmin && (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" aria-label="إغلاق الوردية"
                                onClick={() => nav(`/branch/${r.branch_id}/shifts/close?shift=${r.id}`)}>
                                <DoorClosed className="w-4 h-4" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>إغلاق الوردية (تكتب النقد الفعلي في الصندوق)</TooltipContent>
                          </Tooltip>
                        )}
                        {r.status === "open" && (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="تسليم عهدة طارئ"
                                onClick={() => { setHoShift(r); setHoAmount(0); setHoNotes(""); }}>
                                <HandCoins className="w-4 h-4" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>تسليم عهدة طارئ أثناء الوردية</TooltipContent>
                          </Tooltip>
                        )}
                      </div>
                    </td>
                  </tr>
                  {expanded === r.id && (
                    <tr className="bg-muted/30 border-t border-border">
                      <td colSpan={13} className="p-3 space-y-3">
                        {!breakdowns[r.id] ? (
                          <div className="text-xs text-muted-foreground">جاري التحميل…</div>
                        ) : breakdowns[r.id].length === 0 ? (
                          <div className="text-xs text-muted-foreground">لا توجد تحصيلات في هذه الوردية</div>
                        ) : (
                          <div className="flex flex-wrap gap-3">
                            {breakdowns[r.id].map((b) => (
                              <div key={b.payment_method} className="rounded-lg border border-border bg-background px-3 py-2 text-xs">
                                <div className="text-muted-foreground">
                                  {(PAYMENT_METHOD_LABELS as Record<string, string>)[b.payment_method] ?? b.payment_method}
                                  {" "}({b.payments_count})
                                </div>
                                <div className="font-bold text-sm">{formatEGP(b.total)}</div>
                              </div>
                            ))}
                          </div>
                        )}
                        {(handovers[r.id]?.length ?? 0) > 0 && (
                          <div className="rounded-lg border border-warning/40 bg-warning/10 p-3">
                            <div className="font-bold text-xs mb-1.5">تسليم عهدة طارئ أثناء الوردية</div>
                            <div className="space-y-1">
                              {handovers[r.id].map((h) => (
                                <div key={h.id} className="text-xs flex flex-wrap items-center justify-between gap-2">
                                  <span>
                                    {h.cashier_name ?? "—"} ← {h.manager_name ?? "—"} — {formatDateTime(h.occurred_at)}
                                    {h.notes ? ` — ${h.notes}` : ""}
                                  </span>
                                  <span className="font-bold">{formatEGP(h.amount)}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </td>
                    </tr>

                  )}
                </Fragment>
                );
              })}
            </tbody>
            {rows.length > 0 && (() => {
              const t = closedTotals(rows.map((r) => ({ ...r, opening_diff_state: diffStates[r.id] })));
              return (
                <tfoot>
                  <tr className="border-t-2 border-border bg-muted/40 font-bold whitespace-nowrap">
                    <td className="p-3" colSpan={5}>
                      مجموع الورديات المقفولة ({t.count})
                      {t.open > 0 && <span className="text-xs font-normal text-muted-foreground"> — من غير {t.open} مفتوحة</span>}
                    </td>
                    <td className="p-3 text-center tabular-nums">{formatEGP(t.opening_cash)}</td>
                    <td className="p-3 text-center tabular-nums">{formatEGP(t.opening_diff)}</td>
                    <td className="p-3 text-center tabular-nums">{formatEGP(t.cash_sales)}</td>
                    <td className="p-3 text-center tabular-nums">{formatEGP(t.expected_cash)}</td>
                    <td className="p-3 text-center tabular-nums">{formatEGP(t.closing_cash)}</td>
                    <td className={`p-3 text-center tabular-nums ${t.variance < -0.005 ? "text-destructive" : t.variance > 0.005 ? "text-success" : ""}`}>{formatEGP(t.variance)}</td>
                    <td className="p-3" colSpan={2} />
                  </tr>
                </tfoot>
              );
            })()}

          </PermTable>
          </TooltipProvider>
        )}
        {rows.length > PAGE && (
          <div className="flex items-center justify-center gap-2 p-3 text-sm">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>السابق</Button>
            <span className="text-muted-foreground">صفحة {page} من {Math.ceil(rows.length / PAGE)}</span>
            <Button variant="outline" size="sm" disabled={page >= Math.ceil(rows.length / PAGE)} onClick={() => setPage((p) => p + 1)}>التالي</Button>
          </div>
        )}
      </Card>

      {stats.ranking.length > 0 && (
        <Card className="p-4 mt-4 overflow-x-auto">
          <div className="font-bold mb-3">مقارنة أداء الكاشيرية</div>
          <PermTable className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr className="text-right">
                <th className="p-2">الكاشير</th>
                <th className="p-2">ورديات</th>
                <th className="p-2">شهور</th>
                <th className="p-2">إجمالي الفرق</th>
                <th className="p-2">متوسط الفرق / وردية</th>
                <th className="p-2">مرات عجز</th>
                <th className="p-2">إغلاق تلقائي</th>
              </tr>
            </thead>
            <tbody>
              {stats.ranking.map((c) => (
                <tr key={c.name} className="border-t border-border">
                  <td className="p-2 font-semibold">{c.name}</td>
                  <td className="p-2">{c.count}</td>
                  <td className="p-2">{c.monthsCount}</td>
                  <td className={`p-2 font-bold ${c.variance < 0 ? "text-destructive" : c.variance > 0 ? "text-success" : ""}`}>{formatEGP(c.variance)}</td>
                  <td className={`p-2 font-bold ${c.avg < 0 ? "text-destructive" : c.avg > 0 ? "text-success" : ""}`}>{formatEGP(c.avg)}</td>
                  <td className="p-2">{c.shortages > 0 ? <Badge variant="destructive">{c.shortages}</Badge> : "—"}</td>
                  <td className="p-2">{c.auto > 0 ? <Badge className="bg-warning text-warning-foreground">{c.auto}</Badge> : "—"}</td>
                </tr>
              ))}
            </tbody>
          </PermTable>
        </Card>
      )}

      {(isOwner || isAdmin) && <ShiftSettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />}
      {(isOwner || isAdmin) && <BranchHoursDialog open={!!hoursTab} onOpenChange={(o) => { if (!o) setHoursTab(null); }} tab={hoursTab ?? "branch-hours"} onTab={setHoursTab} />}
      <ShiftDevicesDialog shiftId={devShift?.id ?? null} title={devShift ? `${devShift.cashier_name ?? ""} — ${shortDateTime(devShift.opened_at)}` : undefined} onClose={() => setDevShift(null)} />
      <Dialog open={!!hoShift} onOpenChange={(o) => !hoBusy && !o && setHoShift(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>تسليم عهدة طارئ أثناء الوردية</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="rounded-lg border border-border p-3 text-sm space-y-1 bg-muted/30">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">الكاشير</span>
                <span className="font-semibold">{hoShift?.cashier_name ?? "—"}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">الفرع</span>
                <span className="font-semibold">{hoShift?.branch_name ?? "—"}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">فُتحت في</span>
                <span className="font-semibold">{hoShift ? formatDateTime(hoShift.opened_at) : "—"}</span>
              </div>
            </div>
            <div>
              <FieldTitle>المبلغ المستلم من الكاشير (جنيه)</FieldTitle>
              <Input type="number" min={0} step="0.01" className="text-lg"
                value={hoAmount} onChange={(e) => setHoAmount(Number(e.target.value))} autoFocus />
            </div>
            <div>
              <FieldTitle>سبب المغادرة / ملاحظات</FieldTitle>
              <Textarea rows={2} value={hoNotes} onChange={(e) => setHoNotes(e.target.value)} />
            </div>
            <div className="text-xs text-muted-foreground">
              ستبقى الوردية مفتوحة وحساباتها كما هي — هذا إقرار استلام عهدة داخلي وليس مبيعات ولا مصروفاً، وسيُرسل إشعار فوري للمالك.
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setHoShift(null)} disabled={hoBusy}>إلغاء</Button>
            <Button onClick={submitHandover} disabled={hoBusy} className="min-w-[150px]">
              {hoBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : (<><HandCoins className="w-4 h-4 me-2" />تسجيل الاستلام</>)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ConditionalLayout>

  );
}
