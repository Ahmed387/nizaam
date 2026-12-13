/**
 * The transfers account of a branch at another branch (owner 2026-12-13 «زيه زى صفحة العميل/المورد … متنساش الفيتشرز زي
 * تنزيل السهم اللي جنب رقم الفاتورة»): the same table as the contact file — tabs with counts, the ONE filter, totals,
 * selection bar (print / export the selected), the arrow next to the number that opens what was moved, print / Excel.
 * Lines come from `ib_statement` (+ = we gave = مدين، − = we took = دائن); reads only.
 */
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Download, ExternalLink, Loader2, Printer } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/DataTable";
import { PermTable } from "@/components/PermTable";
import { DetailsChevron } from "@/components/DetailsChevron";
import { UnifiedDocumentFilters, EMPTY_DOCUMENT_FILTERS, type DocumentFilters } from "@/components/documents/UnifiedDocumentFilters";
import { formatDate, formatEGP } from "@/lib/format";
import { exportToExcel, printReport } from "@/lib/export";
import { openDocs } from "@/lib/openDocs";
import { balanceText, fetchIbStatement, IB_TABS, ibSummary, ibTabOf, isIbTab, kindLabel, type IbLine, type IbMode, type IbSummary, type IbTab } from "@/lib/internalBranches";

const T = "table";
const shortDate = (d: string) => (d.slice(0, 4) === String(new Date().getFullYear()) ? formatDate(d).replace(/\s*\d{4}\s*$/, "") : formatDate(d));
type Row = IbLine & { n: number };
const hasDetails = (l: IbLine) => !!l.source_id && (l.source_table === "stock_transfers" || l.source_table === "treasury_transfers");

export function IbMovements({ branchId, otherId, otherName, mode, onSummary, reloadKey }: {
  branchId: string; otherId: string; otherName: string; mode: IbMode; onSummary?: (s: IbSummary) => void; reloadKey?: unknown;
}) {
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const tab: IbTab = isIbTab(sp.get("it")) ? (sp.get("it") as IbTab) : "all";
  const pickTab = (v: string) => setSp((cur) => { const n = new URLSearchParams(cur); if (v === "all") n.delete("it"); else n.set("it", v); return n; }, { replace: true });
  const [af, setAf] = useState<DocumentFilters>(EMPTY_DOCUMENT_FILTERS);
  const [lines, setLines] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [openLine, setOpenLine] = useState<number | null>(null);
  const [view, setView] = useState<Row[] | null>(null);
  const word = (gave: boolean) => (mode === "track" ? (gave ? "أعطينا" : "أخذنا") : gave ? "مدين" : "دائن");

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try { setLines((await fetchIbStatement(branchId, otherId, af.from || undefined, af.to || undefined)).map((l, i) => ({ ...l, amount: Number(l.amount), balance: Number(l.balance), n: i + 1 }))); setPicked(new Set()); }
    catch (e: any) { setLines([]); setError(e?.message ?? "تعذر تحميل الحركات"); }
    finally { setLoading(false); }
  }, [branchId, otherId, af.from, af.to]);
  useEffect(() => { load(); }, [load, reloadKey]);

  const opening = lines.find((l) => l.is_opening) ?? null;
  const periodSummary = useMemo(() => ibSummary(lines), [lines]);
  useEffect(() => { onSummary?.(periodSummary); }, [periodSummary, onSummary]);
  const q = af.q.trim().toLowerCase(), nq = af.notes.trim().toLowerCase();
  const min = af.amountMin ? Number(af.amountMin) : null, max = af.amountMax ? Number(af.amountMax) : null;
  // newest first like the contact file; the search / notes / amount filter the lines, the period is read from the server
  const matched = useMemo(() => lines.filter((l) => !l.is_opening).slice().reverse().filter((l) => {
    const a = Math.abs(l.amount);
    if (q && !`${l.reference ?? ""} ${l.description ?? ""} ${kindLabel(l.kind)}`.toLowerCase().includes(q)) return false;
    if (nq && !(l.description ?? "").toLowerCase().includes(nq)) return false;
    if (min !== null && a < min) return false;
    if (max !== null && a > max) return false;
    return true;
  }), [lines, q, nq, min, max]);
  const tabCounts = useMemo(() => ibSummary(matched), [matched]);
  const body = useMemo(() => (tab === "all" ? matched : matched.filter((l) => ibTabOf(l) === tab)), [matched, tab]);
  const rows = useMemo(() => (opening && tab === "all" ? [...body, opening] : body), [body, opening, tab]);
  const info = IB_TABS.find((t) => t.key === tab)!;
  const shown = view ?? rows;
  const totals = useMemo(() => {
    const src = shown.filter((l) => !l.is_opening);
    return { gave: src.reduce((s, l) => s + Math.max(l.amount, 0), 0), took: src.reduce((s, l) => s + Math.max(-l.amount, 0), 0), count: src.length };
  }, [shown]);
  const chosen = useMemo(() => shown.filter((l) => picked.has(l.n)), [shown, picked]);
  const allPicked = body.length > 0 && body.every((l) => picked.has(l.n));
  const toggle = (n: number) => setPicked((p) => { const x = new Set(p); if (x.has(n)) x.delete(n); else x.add(n); return x; });

  const transferPath = async (l: IbLine): Promise<string | null> => {
    if (l.source_table === "stock_transfers" && l.source_id) {
      const { data } = await supabase.from("stock_transfers").select("id").eq("group_id", l.source_id).order("created_at").limit(1);
      return data?.[0] ? `/branch/${branchId}/transfers/${(data[0] as any).id}` : null;
    }
    if (l.source_table === "treasury_transfers") return `/branch/${branchId}/treasury?tab=transfers`;
    return null;
  };
  const open = async (l: IbLine) => { const p = await transferPath(l); if (p) nav(p); else toast.message("هذه الحركة ليس لها صفحة تُفتح"); };
  const openChosen = async () => {
    const list = (await Promise.all(chosen.map(async (l) => ({ path: await transferPath(l), label: l.reference ?? l.description ?? kindLabel(l.kind) }))))
      .filter((d): d is { path: string; label: string } => !!d.path);
    if (!list.length) return toast.error("الحركات المحددة ليس لها صفحة تُفتح");
    openDocs(list); toast.success(`تم فتح ${list.length} تحويل فوق`);
  };
  const asRows = (list: Row[]) => list.slice().reverse().map((l) => ({
    "التاريخ": l.line_date ? formatDate(l.line_date) : "", "النوع": l.is_opening ? "رصيد قبل الفترة" : kindLabel(l.kind), "المرجع": l.reference ?? "",
    "البيان": l.description ?? "", [word(true)]: !l.is_opening && l.amount > 0 ? l.amount : "", [word(false)]: !l.is_opening && l.amount < 0 ? -l.amount : "",
    "الرصيد": Math.abs(l.balance), "طبيعة الرصيد": balanceText(l.balance, mode).side,
  }));
  const exportList = (list: Row[]) => exportToExcel(`${info.label}_${otherName}`, [{ name: info.label, rows: asRows(list) }]);
  const printList = (list: Row[]) => {
    const tr = list.slice().reverse().map((l) => `<tr><td>${l.line_date ? formatDate(l.line_date) : ""}</td><td>${l.is_opening ? "رصيد قبل الفترة" : kindLabel(l.kind)}</td><td>${l.reference ?? ""}</td><td>${l.description ?? ""}</td>
      <td>${!l.is_opening && l.amount > 0 ? formatEGP(l.amount) : "—"}</td><td>${!l.is_opening && l.amount < 0 ? formatEGP(-l.amount) : "—"}</td><td><b>${formatEGP(Math.abs(l.balance))}</b> ${balanceText(l.balance, mode).side}</td></tr>`).join("");
    printReport(`${info.label} — ${otherName}`, `<h1>حساب الفرع: ${otherName} — ${info.label}</h1><div class="meta">${af.from || af.to ? `${af.from || "البداية"} → ${af.to || "اليوم"}` : "كل الفترة"}</div>
      <${T}><thead><tr><th>التاريخ</th><th>النوع</th><th>المرجع</th><th>البيان</th><th>${word(true)}</th><th>${word(false)}</th><th>الرصيد</th></tr></thead><tbody>${tr}</tbody></${T}>`, { landscape: true });
  };

  return (
    <div className="space-y-3" data-testid="ib-movements">
      <Tabs value={tab} onValueChange={pickTab} dir="rtl">
        <TabsList className="h-auto w-full flex-wrap justify-start gap-1 p-1" data-testid="ib-tabs">
          {IB_TABS.map((t) => (
            <TabsTrigger key={t.key} value={t.key} className="gap-1.5 px-3" data-testid={`it-${t.key}`}>
              {t.label}
              <span className={`rounded-full border px-1.5 text-[11px] tabular-nums ${tabCounts[t.key].count ? "" : "opacity-50"}`}>{tabCounts[t.key].count.toLocaleString("en-US")}</span>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <UnifiedDocumentFilters
        exports={{ excel: () => exportList(shown), pdf: () => printList(shown) }}
        title={info.label} noun={info.noun}
        shown={{ from: body.length ? 1 : 0, to: body.length, total: body.length }}
        value={af} onChange={setAf} onReset={() => setAf(EMPTY_DOCUMENT_FILTERS)}
        hasAnyFilter={Object.values(af).some(Boolean)}
        showAmount showNotes
        searchLabel="بحث (المرجع، البيان)" searchPlaceholder="رقم التحويل أو الحوالة أو كلمة من البيان..."
      />
      <div className="card-elevated p-3 flex flex-wrap items-end gap-3">
        <div className="mr-auto flex flex-wrap gap-4 text-sm" data-testid="ib-totals">
          <span>{mode === "track" ? "أعطينا" : "مدين (أعطينا)"}: <b className="tabular-nums text-success">{formatEGP(totals.gave)}</b></span>
          <span>{mode === "track" ? "أخذنا" : "دائن (أخذنا)"}: <b className="tabular-nums text-destructive">{formatEGP(totals.took)}</b></span>
          <span>العدد: <b>{totals.count.toLocaleString("en-US")}</b> {info.noun}</span>
        </div>
      </div>

      {picked.size > 0 && (
        <div className="card-elevated p-2 flex flex-wrap items-center gap-2 border-primary/40 bg-primary/5 text-sm" data-testid="ib-selection">
          <b>{picked.size} محدد من {body.length}</b>
          {!allPicked && <Button size="sm" variant="outline" onClick={() => setPicked(new Set(body.map((l) => l.n)))}>تحديد الكل ({body.length})</Button>}
          <Button size="sm" variant="outline" onClick={openChosen}><ExternalLink className="w-4 h-4 ml-1" /> فتح المحدد</Button>
          <Button size="sm" variant="outline" onClick={() => printList(chosen)}><Printer className="w-4 h-4 ml-1" /> طباعة المحدد</Button>
          <Button size="sm" variant="outline" onClick={() => exportList(chosen)}><Download className="w-4 h-4 ml-1" /> تصدير المحدد</Button>
          <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>شيل التحديد</Button>
        </div>
      )}

      {error && (
        <div className="card-elevated p-3 text-sm text-destructive flex items-center justify-between gap-2">
          <span>تعذر تحميل الحركات: {error}</span><Button size="sm" variant="outline" onClick={load}>إعادة المحاولة</Button>
        </div>
      )}

      <DataTable mobileCards
        loading={loading}
        rows={rows}
        onView={setView as any}
        indexColumn={{ width: "3rem" }}
        pageSize={50}
        permTable="ib_moves"
        tableClassName="md:text-sm md:[&_td]:px-1.5 md:[&_th]:px-1.5"
        getRowKey={(l: Row) => String(l.n)}
        isRowExpanded={(l: Row) => openLine === l.n}
        renderExpandedRow={(l: Row) => (hasDetails(l) ? <IbLineDetails line={l} /> : null)}
        empty="لا توجد حركات"
        onRowClick={(l: Row) => { if (!l.is_opening) open(l); }}
        columns={[
          { key: "sel", header: "✓", width: "2.5rem", filter: false, headerExtra: (
              <input type="checkbox" aria-label={`تحديد كل الحركات (${body.length})`} className="h-4 w-4 cursor-pointer accent-primary" checked={allPicked}
                ref={(el) => { if (el) el.indeterminate = picked.size > 0 && !allPicked; }} disabled={!body.length}
                onClick={(e) => e.stopPropagation()} onChange={() => setPicked(allPicked ? new Set() : new Set(body.map((l) => l.n)))} />),
            render: (l: Row) => (l.is_opening ? null : <input type="checkbox" aria-label="تحديد الحركة" className="h-4 w-4 cursor-pointer" checked={picked.has(l.n)}
              onClick={(e) => e.stopPropagation()} onChange={() => toggle(l.n)} />) },
          { key: "date", header: "التاريخ", width: "6.25rem", render: (l: Row) => <span className="whitespace-nowrap" title={l.line_date ? formatDate(l.line_date) : undefined}>{l.line_date ? shortDate(l.line_date) : "—"}</span> },
          { key: "ref", header: "المرجع", width: "7.5rem", render: (l: Row) => (
            <span className="inline-flex items-center gap-1">
              <span className="font-mono text-xs">{l.reference ?? (l.is_opening ? "" : "—")}</span>
              {hasDetails(l) && <DetailsChevron label={l.kind === "stock" ? "عرض أصناف التحويل" : "عرض تفاصيل التحويل"} expanded={openLine === l.n}
                onClick={() => setOpenLine(openLine === l.n ? null : l.n)} />}
            </span>) },
          { key: "type", header: "الحركة", width: "8.5rem", render: (l: Row) => (
            <span className={l.is_opening ? "font-bold" : ""}>{l.is_opening ? "رصيد قبل الفترة" : ibTabOf(l) === "stock_out" ? "بضاعة أعطيناها" : ibTabOf(l) === "stock_in" ? "بضاعة أخذناها" : kindLabel(l.kind)}</span>) },
          ...(tab === "all" ? [
            { key: "gave", header: word(true), width: "7rem", render: (l: Row) => (!l.is_opening && l.amount > 0 ? <span className="font-semibold tabular-nums text-success">{formatEGP(l.amount)}</span> : "—") },
            { key: "took", header: word(false), width: "7rem", render: (l: Row) => (!l.is_opening && l.amount < 0 ? <span className="font-semibold tabular-nums text-destructive">{formatEGP(-l.amount)}</span> : "—") },
            { key: "balance", header: "الرصيد", width: "8.5rem", render: (l: Row) => (
              <span className="leading-tight"><span className="block font-bold tabular-nums" dir="ltr">{formatEGP(Math.abs(l.balance))}</span>
                <span className={`block text-[11px] font-semibold ${l.balance > 0.005 ? "text-success" : l.balance < -0.005 ? "text-destructive" : "text-muted-foreground"}`}>{balanceText(l.balance, mode).side}</span></span>) },
          ] : [
            { key: "amount", header: "المبلغ", width: "8rem", render: (l: Row) => <span className="font-bold tabular-nums">{formatEGP(Math.abs(l.amount))}</span> },
          ]),
          { key: "desc", header: "البيان", render: (l: Row) => <span className="text-xs text-muted-foreground" title={l.description ?? ""}>{l.description ?? "—"}</span> },
          { key: "act", header: "الإجراءات", filter: false, render: (l: Row) => (l.is_opening || l.source_table === "vessel_counts" || l.source_table === "contact_transfers" ? null : (
            <div className="flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
              <Button size="icon" variant="ghost" className="h-7 w-7" title="فتح التحويل" aria-label="فتح التحويل" onClick={() => open(l)}><ExternalLink className="w-3.5 h-3.5" /></Button>
            </div>)) },
        ]}
      />
    </div>
  );
}

/** under the arrow: the goods of a stock transfer (item, quantity sent / received, cost) or the details of a money transfer */
function IbLineDetails({ line }: { line: IbLine }) {
  const [data, setData] = useState<any[] | null>(null);
  useEffect(() => {
    let off = false;
    const q = line.source_table === "stock_transfers"
      ? supabase.from("stock_transfers").select("id, quantity, received_quantity, status, cost_price_at_transfer, total_value_at_transfer, products(name, sku)").eq("group_id", line.source_id!).order("created_at")
      : supabase.from("treasury_transfers").select("id, amount, received_amount, returned_amount, payment_method, fee_amount, transfer_date, reason, acknowledged_at, rejected_at, cancelled_at, reference_number").eq("id", line.source_id!);
    q.then(({ data: d }) => { if (!off) setData((d as any[]) ?? []); });
    return () => { off = true; };
  }, [line.source_table, line.source_id]);
  const status = (s: string) => ({ confirmed: "مستلم", pending: "منتظر", rejected: "مرفوض", cancelled: "ملغي" } as Record<string, string>)[s] ?? s;
  return (
    <div className="mx-3 my-2 rounded-lg border border-r-4 border-r-primary bg-muted/40 p-3" onClick={(e) => e.stopPropagation()} data-testid="ib-line-details">
      {data === null ? <div className="flex justify-center p-3"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>
        : !data.length ? <p className="text-center text-sm text-muted-foreground">لا توجد تفاصيل</p>
        : line.source_table === "stock_transfers" ? (
          <>
            <div className="mb-2 text-sm font-semibold">أصناف التحويل ({data.length})</div>
            <PermTable className="w-full text-sm" noFilter>
              <thead><tr><th className="p-1.5 text-right">الصنف</th><th className="p-1.5">الكود</th><th className="p-1.5">المرسل</th><th className="p-1.5">المستلم</th>
                <th className="p-1.5">التكلفة</th><th className="p-1.5">القيمة</th><th className="p-1.5">الحالة</th></tr></thead>
              <tbody>{data.map((t) => (
                <Fragment key={t.id}><tr className="border-t">
                  <td className="p-1.5">{t.products?.name ?? "—"}</td><td className="p-1.5 text-center font-mono text-xs">{t.products?.sku ?? ""}</td>
                  <td className="p-1.5 text-center tabular-nums">{t.quantity}</td><td className="p-1.5 text-center tabular-nums">{t.received_quantity ?? "—"}</td>
                  <td className="p-1.5 text-center tabular-nums">{t.cost_price_at_transfer != null ? formatEGP(Number(t.cost_price_at_transfer)) : "—"}</td>
                  <td className="p-1.5 text-center tabular-nums font-semibold">{t.total_value_at_transfer != null ? formatEGP(Number(t.total_value_at_transfer)) : "—"}</td>
                  <td className="p-1.5 text-center">{status(t.status)}</td>
                </tr></Fragment>))}</tbody>
            </PermTable>
          </>
        ) : (() => {
          const t = data[0];
          const state = t.cancelled_at ? "ملغي" : t.rejected_at ? "مرفوض" : t.acknowledged_at ? "مستلم" : "منتظر الاستلام";
          return (
            <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-3">
              <div><dt className="text-xs text-muted-foreground">المبلغ</dt><dd className="font-bold tabular-nums">{formatEGP(Number(t.amount))}</dd></div>
              <div><dt className="text-xs text-muted-foreground">المستلم</dt><dd className="tabular-nums">{t.received_amount != null ? formatEGP(Number(t.received_amount)) : "—"}</dd></div>
              <div><dt className="text-xs text-muted-foreground">الحالة</dt><dd>{state}</dd></div>
              <div><dt className="text-xs text-muted-foreground">الوعاء</dt><dd>{t.payment_method ?? "—"}</dd></div>
              <div><dt className="text-xs text-muted-foreground">العمولة</dt><dd className="tabular-nums">{Number(t.fee_amount) ? formatEGP(Number(t.fee_amount)) : "—"}</dd></div>
              <div><dt className="text-xs text-muted-foreground">السبب</dt><dd>{t.reason ?? "—"}</dd></div>
            </dl>
          );
        })()}
    </div>
  );
}
