import { Fragment, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { ChevronDown, ChevronLeft, FileSpreadsheet, FileText, Loader2, Scale, TrendingDown, TrendingUp, Warehouse } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { ApprovedValueDialog } from "@/components/inventory/ApprovedValueDialog";
import { CountEditDialog } from "@/components/inventory/CountEditDialog";
import { ConditionalLayout } from "@/components/layout/ConditionalLayout";
import { PermTable } from "@/components/PermTable";
import { StatCard } from "@/components/StatCard";
import { Button } from "@/components/ui/button";
import { UnifiedDocumentFilters, EMPTY_DOCUMENT_FILTERS, type DocumentFilters } from "@/components/documents/UnifiedDocumentFilters";
import { HideZeroToggle } from "@/components/HideZeroToggle";
import { SettleAllDialog } from "@/components/inventory/SettleAllDialog";
import { useHideZero } from "@/lib/hideZero";
import { hasAny } from "@/lib/listFilter";
import { fetchAllRows } from "@/lib/fetchAll";
import { formatDateTime, formatEGP } from "@/lib/format";
import { exportToExcel, printReport } from "@/lib/export";
import { sheetHtml } from "@/lib/tableExport";
import { INV_STATUS_LABELS } from "@/components/InventoryStatusBadge";
import { DOC_KIND_LABEL } from "@/lib/countDocLink";
import { EDIT_KIND_LABEL, editSummary, fetchEdits, type CountEditRow } from "@/lib/countEdit";
import {
  applyFilter, bearerChoices, isZeroRow, buildRows, EMPTY_FILTER, excelRows, sortRows, SIDE_LABEL, totals,
  type Side, type VAction, type VBearer, type VFilter, type VLine, type VLink, type VMove, type VOverride, type VProduct, type VRow,
} from "@/lib/countVarianceReport";

const MOVE_KIND: Record<string, string> = {
  sale: "بيع", purchase: "شراء", transfer_in: "تحويل وارد", transfer_out: "تحويل صادر",
  return_in: "مرتجع بيع", return_out: "مرتجع شراء", adjustment: "تسوية", sale_return: "مرتجع بيع", purchase_return: "مرتجع شراء",
};
const SIDES: { key: "all" | Side; label: string }[] = [
  { key: "all", label: "الكل" }, { key: "short", label: "عجز" }, { key: "over", label: "زيادة" }, { key: "match", label: "مطابق" }, { key: "uncounted", label: "لم يُعدّ" },
];

const num = (x: number) => <span dir="ltr" className="inline-block tabular-nums">{x > 0 ? `+${x}` : x}</span>;
const money = (x: number | null) => (x == null ? "—" : formatEGP(x));
const sideTone = (s: Side) => (s === "short" ? "text-red-600" : s === "over" ? "text-emerald-600" : "text-muted-foreground");

interface DocMove { day: string | null; kind: string | null; doc: string | null; qty: number; last_count_at: string | null }

export default function Variance() {
  const { id: branchId, sessionId } = useParams<{ id: string; sessionId: string }>();
  const [sess, setSess] = useState<any>(null);
  const [rows, setRows] = useState<VRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // the ONE filter panel of the system (owner 2026-12-19 «الفلتر بتاعنا»): a draft applied on «بحث»; «استبعاد الكميات الصفرية»
  // is the system's remembered checkbox
  const [af, setAf] = useState<DocumentFilters>(EMPTY_DOCUMENT_FILTERS);
  const [hideZero, setHideZero] = useHideZero("count-variance");
  const toNum = (v: string) => { const x = Number(String(v).replace(/,/g, "")); return String(v).trim() && Number.isFinite(x) ? x : null; };
  const filter: VFilter = {
    ...EMPTY_FILTER, side: (af.status || "all") as VFilter["side"], search: af.q, bearer: af.partyId || "all",
    minValue: toNum(af.amountMin), maxValue: toNum(af.amountMax), hideZero,
  };
  const [open, setOpen] = useState<string | null>(null);
  const [docs, setDocs] = useState<Record<string, DocMove[] | "loading">>({});
  const { isOwner, canInBranch } = useAuth();
  // «تسوية جماعية» (0412): the approval from this report, for whoever may approve
  const [settling, setSettling] = useState(false);
  const [valueRow, setValueRow] = useState<VRow | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [editRow, setEditRow] = useState<VRow | null>(null);
  const [edits, setEdits] = useState<CountEditRow[]>([]);
  const [logTab, setLogTab] = useState<"impact" | "owner">("impact");

  useEffect(() => {
    if (!sessionId || !branchId) return;
    (async () => {
      setLoading(true); setError(null);
      try {
        const [sRes, lines, products, mvRes, acRes, lkRes, brRes, bRes, ovRes] = await Promise.all([
          supabase.from("inventory_sessions" as any).select("*, branches(name)").eq("id", sessionId).maybeSingle(),
          fetchAllRows<VLine>(() => supabase.from("inventory_session_items" as any)
            .select("id, product_id, product_code, product_name, system_quantity, actual_quantity, difference, unit_cost, not_counted")
            .eq("session_id", sessionId).order("id")),
          fetchAllRows<VProduct>(() => supabase.from("products").select("id, sku, quantity, avg_cost, cost_price").eq("branch_id", branchId).order("id")),
          supabase.from("count_item_moves" as any).select("id, from_code, to_code, from_name, to_name, qty, status, in_value, out_value, created_at, reason").eq("session_id", sessionId),
          supabase.from("count_compare_actions" as any).select("id, kind, code, from_branch, to_branch, from_session, to_session, session_id, qty, status, reason, created_at")
            .or(`from_session.eq.${sessionId},to_session.eq.${sessionId},session_id.eq.${sessionId}`),
          supabase.from("inventory_item_doc_links" as any).select("item_id, kind, doc_number, effect, created_at").eq("session_id", sessionId),
          supabase.from("branches").select("id, name"),
          (supabase.rpc as any)("count_bearers_of", { p_session: sessionId }),
          supabase.from("count_value_overrides" as any).select("code, real_value, approved, reason, gap_to").eq("session_id", sessionId),
        ]);
        if (sRes.error) throw sRes.error;
        if ((sRes.data as any)?.status === "closed") fetchEdits(sessionId).then(setEdits);
        const names = new Map(((brRes.data as any[]) ?? []).map((b) => [b.id, b.name]));
        setSess(sRes.data);
        setRows(sortRows(buildRows({
          sessionId, lines, products,
          moves: (mvRes.data as unknown as VMove[]) ?? [],
          actions: (acRes.data as unknown as VAction[]) ?? [],
          links: (lkRes.data as unknown as VLink[]) ?? [],
          bearers: ((bRes.data as VBearer[]) ?? []),
          overrides: ovRes.error ? [] : ((ovRes.data as unknown as VOverride[]) ?? []),   // before 0407 the table is not there
          branchName: (id) => names.get(id ?? "") ?? "فرع آخر",
        })));
      } catch (e: any) {
        setError(e?.message ?? "تعذّر تحميل التقرير");
      } finally { setLoading(false); }
    })();
  }, [sessionId, branchId, reloadKey]);

  const shown = useMemo(() => applyFilter(rows, filter), [rows, JSON.stringify(filter)]); // eslint-disable-line react-hooks/exhaustive-deps
  // «استبعاد الكميات الصفرية»: the counts on the chips and «من … صنف» leave them out too
  const base = useMemo(() => (hideZero ? rows.filter((r) => !isZeroRow(r)) : rows), [rows, hideZero]);
  const zeroCount = useMemo(() => rows.filter(isZeroRow).length, [rows]);
  const t = useMemo(() => totals(base), [base]);
  const tShown = useMemo(() => totals(shown), [shown]);
  const bearers = useMemo(() => bearerChoices(rows), [rows]);
  const branchName = sess?.branches?.name ?? "";
  const canSettle = !!sess && ["reviewing", "pending_approval"].includes(sess.status)
    && (isOwner || canInBranch("stock_count_approve.update", branchId));
  const bearerOfCode = useMemo(() => {
    const m = new Map(rows.map((r) => [r.code, { key: r.bearerKey, label: r.bearerLabel }]));
    return (code: string) => m.get(code) ?? { key: "", label: "" };
  }, [rows]);
  const title = `تقرير فروقات الجرد — ${branchName}`;
  /** «القيمة المعتمدة» is the owner's, while the count is not approved yet (0407) */
  const canSetValue = isOwner && !!sess && !["closed", "cancelled"].includes(sess.status);
  /** «تعديل بعد الاعتماد» is the owner's, on an approved count that is not provisional (0408) */
  const canEditAfter = isOwner && !!sess && sess.status === "closed" && !!sess.approved_at && !sess.provisional;
  const editsOf = useMemo(() => {
    const m = new Map<string, CountEditRow[]>();
    for (const e of edits) m.set(e.code, [...(m.get(e.code) ?? []), e]);
    return m;
  }, [edits]);
  const logRows = edits.filter((e) => (logTab === "owner" ? !e.impact : e.impact));

  const toggle = async (r: VRow) => {
    if (open === r.id) { setOpen(null); return; }
    setOpen(r.id);
    if (docs[r.code]) return;
    setDocs((d) => ({ ...d, [r.code]: "loading" }));
    const { data } = await (supabase.rpc as any)("count_compare_moves", { p_code: r.code, p_branches: [branchId] });
    setDocs((d) => ({ ...d, [r.code]: ((data as any[]) ?? []).filter((m) => m.kind) as DocMove[] }));
  };

  const exportExcel = () => exportToExcel(title, [{ name: "الفروقات", rows: excelRows(shown) }]);
  const exportPdf = () => {
    const sheet = { headers: [] as string[], rows: [] as string[][] };
    const er = excelRows(shown);
    sheet.headers = er.length ? Object.keys(er[0]) : [];
    sheet.rows = er.map((r) => sheet.headers.map((h) => String(r[h] ?? "")));
    const cards = `<p>العجز: <b>${formatEGP(tShown.shortValue)}</b> — الزيادة: <b>${formatEGP(tShown.overValue)}</b> — الصافي: <b>${formatEGP(tShown.net)}</b> — عدد الأصناف: ${shown.length}</p>`;
    printReport(title, cards + sheetHtml(sheet), { landscape: true });
  };

  if (loading) {
    return <ConditionalLayout title="تقرير فروقات الجرد"><div className="card-elevated p-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin" /></div></ConditionalLayout>;
  }
  if (error || !sess) {
    return <ConditionalLayout title="تقرير فروقات الجرد"><div className="card-elevated p-8 text-center text-muted-foreground">{error ?? "الجلسة غير موجودة"}</div></ConditionalLayout>;
  }

  return (
    <ConditionalLayout
      title="تقرير فروقات الجرد"
      subtitle={`${branchName} — جرد بتاريخ ${formatDateTime(sess.created_at)} — ${INV_STATUS_LABELS[sess.status] ?? sess.status}`}
      actions={
        <div className="flex gap-2 flex-wrap">
          {canSettle && (
            <Button className="gap-2" onClick={() => setSettling(true)} data-testid="settle-all-btn"><Scale className="w-4 h-4" /> تسوية جماعية</Button>)}
          <Button variant="outline" className="gap-2" onClick={exportExcel} disabled={!shown.length}><FileSpreadsheet className="w-4 h-4" /> Excel</Button>
          <Button variant="outline" className="gap-2" onClick={exportPdf} disabled={!shown.length}><FileText className="w-4 h-4" /> PDF</Button>
        </div>
      }
    >
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-4" data-testid="variance-cards">
        <StatCard label="قيمة العجز" value={formatEGP(t.shortValue)} icon={<TrendingDown />} accent="destructive" hint={`${t.short} صنف`}
          metricHint={{ meaning: "قيمة القطع الناقصة في الجرد", source: "سطور الجرد", formula: "مجموع (الكمية الناقصة × تكلفة القطعة وقت الجرد)" }} />
        <StatCard label="قيمة الزيادة" value={formatEGP(t.overValue)} icon={<TrendingUp />} accent="success" hint={`${t.over} صنف`}
          metricHint={{ meaning: "قيمة القطع الزيادة في الجرد", source: "سطور الجرد", formula: "مجموع (الكمية الزيادة × تكلفة القطعة وقت الجرد)" }} />
        <StatCard label="الصافي" value={formatEGP(t.net)} icon={<Scale />} accent={t.net < 0 ? "destructive" : t.net > 0 ? "success" : "secondary"}
          hint={`${t.match} مطابق${t.uncounted ? ` — ${t.uncounted} لم يُعدّ` : ""}`}
          metricHint={{ meaning: "الزيادة ناقص العجز", source: "سطور الجرد", formula: "قيمة الزيادة − قيمة العجز" }} />
        <StatCard label="تكلفة البضاعة المتاحة حاليًا" value={formatEGP(t.nowValue)} icon={<Warehouse />} accent="primary" hint="أصناف الجرد في الفرع"
          metricHint={{ meaning: "تكلفة الموجود حاليًا من أصناف الجرد في الفرع", source: "الأصناف (الكمية ومتوسط التكلفة)", formula: "مجموع (الكمية الحالية × متوسط التكلفة)" }} />
      </div>

      <div data-testid="variance-filters">
        <UnifiedDocumentFilters
          title="الأصناف" noun="صنف" shown={{ from: shown.length ? 1 : 0, to: shown.length, total: base.length }}
          value={af} onChange={setAf} onReset={() => setAf(EMPTY_DOCUMENT_FILTERS)} hasAnyFilter={hasAny(af)}
          showDate={false} showAmount
          searchLabel="بحث (الكود أو اسم الصنف)" searchPlaceholder="ابحث بالكود أو اسم الصنف"
          statusOptions={SIDES.filter((x) => x.key !== "all").map((x) => ({ value: x.key, label: `${x.label} (${t[x.key as Side]})` }))}
          customField={(d, set) => (
            <UnifiedDocumentFilters.Field label="من يتحمل الفرق">
              <UnifiedDocumentFilters.Select value={d.partyId} options={bearers.map((b) => ({ value: b.key, label: b.label }))}
                onChange={(v) => set({ partyId: v })} ariaLabel="من يتحمل الفرق" />
            </UnifiedDocumentFilters.Field>
          )}
          exports={{ excel: shown.length ? exportExcel : false, pdf: shown.length ? exportPdf : false }} />
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <HideZeroToggle checked={hideZero} onChange={setHideZero} label={`استبعاد الكميات الصفرية${zeroCount ? ` (${zeroCount})` : ""}`} />
        </div>
      </div>

      <div className="text-sm text-muted-foreground mb-2" data-testid="variance-shown">
        المعروض {shown.length} من {base.length} صنف — العجز {formatEGP(tShown.shortValue)} — الزيادة {formatEGP(tShown.overValue)} — الصافي {formatEGP(tShown.net)}
      </div>

      <div className="card-elevated overflow-x-auto" data-wide>
        <PermTable className="w-full text-sm" style={{ minWidth: 1500 }} data-testid="variance-table">
          <thead>
            <tr className="bg-muted/50 text-right">
              <th className="p-2 w-8" />
              <th className="p-2 whitespace-nowrap">الكود</th>
              <th className="p-2">الصنف</th>
              <th className="p-2 whitespace-nowrap text-center" data-xf-sum="0">النظام</th>
              <th className="p-2 whitespace-nowrap text-center" data-xf-sum="0">الفعلي</th>
              <th className="p-2 whitespace-nowrap text-center">الفرق</th>
              <th className="p-2 whitespace-nowrap">بعد الاعتماد</th>
              <th className="p-2 whitespace-nowrap" data-xf-sum="0">تكلفة القطعة</th>
              <th className="p-2 whitespace-nowrap">قيمة الفرق</th>
              <th className="p-2 whitespace-nowrap" data-xf-sum="0">القيمة المعتمدة</th>
              <th className="p-2 whitespace-nowrap">المتاح حاليًا</th>
              <th className="p-2">الإجراء</th>
              <th className="p-2 whitespace-nowrap">من يتحمل الفرق</th>
              <th className="p-2 whitespace-nowrap">الحالة</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <Fragment key={r.id}>
                <tr className="border-t hover:bg-muted/30 cursor-pointer" onClick={() => toggle(r)} data-testid={`vrow-${r.code}`}>
                  <td className="p-2 text-muted-foreground">{open === r.id ? <ChevronDown className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}</td>
                  <td className="p-2 font-mono whitespace-nowrap">{r.code}</td>
                  <td className="p-2">{r.name}</td>
                  <td className="p-2 text-center tabular-nums">{r.system}</td>
                  <td className="p-2 text-center tabular-nums">{r.actual ?? "—"}</td>
                  <td className={`p-2 text-center font-bold ${sideTone(r.side)}`}>{r.side === "uncounted" ? "—" : num(r.diff)}</td>
                  <td className="p-2 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center gap-2">
                      {editsOf.has(r.code) && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800" data-testid={`edited-${r.code}`}
                          title={editsOf.get(r.code)!.map((e) => editSummary(e)).join("\n")}>معدّل ({editsOf.get(r.code)!.length})</span>
                      )}
                      {canEditAfter && (
                        <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => setEditRow(r)} data-testid={`ce-open-${r.code}`}>
                          تعديل
                        </Button>
                      )}
                      {!canEditAfter && !editsOf.has(r.code) && <span className="text-muted-foreground">—</span>}
                    </div>
                  </td>
                  <td className="p-2 whitespace-nowrap tabular-nums">{formatEGP(r.unitCost)}</td>
                  <td className={`p-2 whitespace-nowrap font-semibold ${sideTone(r.side)}`}><span dir="ltr" className="inline-block tabular-nums">{formatEGP(r.value)}</span></td>
                  <td className="p-2 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    <ApprovedCell r={r} canSet={canSetValue} onOpen={() => setValueRow(r)} />
                  </td>
                  <td className="p-2 whitespace-nowrap tabular-nums">{r.nowQty == null ? "—" : <>{r.nowQty} <span className="text-xs text-muted-foreground">({money(r.nowValue)})</span></>}</td>
                  <td className="p-2 text-xs">{r.actions.length ? r.actions.join(" — ") : <span className="text-muted-foreground">—</span>}</td>
                  <td className="p-2 text-xs whitespace-nowrap">{r.bearerLabel || "—"}</td>
                  <td className={`p-2 whitespace-nowrap ${sideTone(r.side)}`}>{SIDE_LABEL[r.side]}</td>
                </tr>
                {open === r.id && (
                  <tr data-no-export className="bg-muted/20">
                    <td colSpan={14} className="p-4">
                      <RowDetails r={r} docs={docs[r.code]} edits={editsOf.get(r.code) ?? []} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {!shown.length && <tr><td colSpan={14} className="p-8 text-center text-muted-foreground">لا توجد أصناف بهذا الفلتر</td></tr>}
          </tbody>
        </PermTable>
      </div>
      {edits.length > 0 && (
        <div className="card-elevated p-4 mt-4 space-y-4" data-testid="count-edits-log">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-bold me-2">سجل التعديلات بعد الاعتماد</h3>
            <Button size="sm" variant={logTab === "impact" ? "default" : "outline"} className="rounded-full h-9" onClick={() => setLogTab("impact")}
              data-testid="log-impact">التعديلات ({edits.filter((e) => e.impact).length})</Button>
            {isOwner && (
              <Button size="sm" variant={logTab === "owner" ? "default" : "outline"} className="rounded-full h-9" onClick={() => setLogTab("owner")}
                data-testid="log-owner">سجل المالك — للعلم فقط ({edits.filter((e) => !e.impact).length})</Button>
            )}
          </div>
          <PermTable className="w-full text-sm" data-testid="count-edits-table">
            <thead>
              <tr className="bg-muted/50 text-right">
                <th className="p-2 whitespace-nowrap">وقت التسجيل</th>
                <th className="p-2 whitespace-nowrap">الكود</th>
                <th className="p-2">الصنف</th>
                <th className="p-2 whitespace-nowrap">التعديل</th>
                <th className="p-2">قبل ← بعد</th>
                <th className="p-2 whitespace-nowrap">تاريخ التأثير</th>
                <th className="p-2 whitespace-nowrap">المستند</th>
                <th className="p-2">السبب</th>
                <th className="p-2 whitespace-nowrap">بواسطة</th>
              </tr>
            </thead>
            <tbody>
              {logRows.map((e) => (
                <tr key={e.id} className="border-t">
                  <td className="p-2 whitespace-nowrap">{formatDateTime(e.at)}</td>
                  <td className="p-2 font-mono">{e.code}</td>
                  <td className="p-2">{e.name}</td>
                  <td className="p-2 whitespace-nowrap">{EDIT_KIND_LABEL[e.kind]}</td>
                  <td className="p-2">{editSummary(e)}</td>
                  <td className="p-2 whitespace-nowrap">{e.effect_date ?? "—"}</td>
                  <td className="p-2 whitespace-nowrap font-mono">{e.doc ?? "—"}</td>
                  <td className="p-2">{e.reason}</td>
                  <td className="p-2 whitespace-nowrap">{e.by ?? "—"}</td>
                </tr>
              ))}
              {!logRows.length && <tr><td colSpan={9} className="p-6 text-center text-muted-foreground">لا يوجد</td></tr>}
            </tbody>
          </PermTable>
        </div>
      )}
      {editRow && sessionId && branchId && (
        <CountEditDialog sessionId={sessionId} branchId={branchId} countDay={String(sess.created_at).slice(0, 10)}
          line={{ id: editRow.id, code: editRow.code, name: editRow.name, system: editRow.system, actual: editRow.actual, diff: editRow.diff,
            unitCost: editRow.unitCost, real: Math.round(Math.abs(editRow.value) * 100) / 100, approved: editRow.approved }}
          others={rows.filter((r) => r.side !== "uncounted" && r.diff !== 0).map((r) => ({ code: r.code, name: r.name, diff: r.diff }))}
          onClose={() => setEditRow(null)} onSaved={() => { setEditRow(null); setReloadKey((k) => k + 1); }} />
      )}
      {valueRow && sessionId && branchId && (
        <ApprovedValueDialog row={valueRow} sessionId={sessionId} branchId={branchId} onClose={() => setValueRow(null)}
          onSaved={() => { setValueRow(null); setReloadKey((k) => k + 1); }} />
      )}
      {sessionId && canSettle && (
        <SettleAllDialog sessionId={sessionId} branchId={branchId} isOwner={isOwner} open={settling} onOpenChange={setSettling} bearerOf={bearerOfCode}
          stockValue={totals(rows).nowValue} onDone={() => setReloadKey((k) => k + 1)} />)}
    </ConditionalLayout>
  );
}

/** «القيمة المعتمدة»: the approved value with its gap, or the owner's button while the count is open */
function ApprovedCell({ r, canSet, onOpen }: { r: VRow; canSet: boolean; onOpen: () => void }) {
  const has = r.side === "short" || r.side === "over";
  if (!has || r.value === 0) return <span className="text-muted-foreground">—</span>;
  const text = r.approved == null ? null : (
    <span title={r.approvedReason ?? undefined}>
      <span dir="ltr" className="inline-block tabular-nums font-semibold text-amber-700">{formatEGP(r.approved)}</span>
      <span className="block text-[11px] text-muted-foreground">الفرق على {r.gapTo === "prior" ? "السنوات السابقة" : "السنة الحالية"}</span>
    </span>
  );
  if (!canSet) return text ?? <span className="text-muted-foreground">الحقيقية</span>;
  return (
    <Button type="button" size="sm" variant="outline" className="h-auto min-h-8 py-1" onClick={onOpen} data-testid={`av-open-${r.code}`}>
      {text ?? "حدّد"}
    </Button>
  );
}

function RowDetails({ r, docs, edits }: { r: VRow; docs: DocMove[] | "loading" | undefined; edits: CountEditRow[] }) {
  const since = Array.isArray(docs) && docs[0]?.last_count_at;
  return (
    <div className="sticky right-0 max-w-3xl space-y-4 text-right whitespace-normal" data-testid="variance-details">
      <section>
        <h4 className="font-bold mb-2">المستندات {since ? `من آخر جرد معتمد (${since})` : "في آخر 30 يوم"}</h4>
        {docs === "loading" || docs === undefined ? <Loader2 className="w-4 h-4 animate-spin" /> : !docs.length ? <p className="text-muted-foreground text-sm">لا توجد حركة</p> : (
          <PermTable noFilter className="w-full text-xs">
            <thead><tr className="text-muted-foreground text-right"><th className="p-1">التاريخ</th><th className="p-1">النوع</th><th className="p-1">المستند</th><th className="p-1 text-center">داخل</th><th className="p-1 text-center">خارج</th></tr></thead>
            <tbody>{docs.map((m, i) => (
              <tr key={i} className="border-t">
                <td className="p-1 whitespace-nowrap">{m.day}</td><td className="p-1">{MOVE_KIND[m.kind ?? ""] ?? m.kind}</td><td className="p-1">{m.doc ?? "—"}</td>
                <td className="p-1 text-center text-emerald-600">{m.qty > 0 ? m.qty : ""}</td><td className="p-1 text-center text-red-600">{m.qty < 0 ? -m.qty : ""}</td>
              </tr>))}
            </tbody>
          </PermTable>)}
      </section>
      {edits.length > 0 && (
        <section data-testid="row-edits">
          <h4 className="font-bold mb-2">تعديلات بعد الاعتماد</h4>
          <ul className="text-sm space-y-1">{edits.map((e) => (
            <li key={e.id}>{formatDateTime(e.at)} — {EDIT_KIND_LABEL[e.kind]}: {editSummary(e)}{e.doc ? ` — ${e.doc}` : ""}
              {e.impact ? ` — تأثير ${e.effect_date}` : " — للعلم فقط"} — {e.reason}</li>))}</ul>
        </section>
      )}
      <section className="grid gap-4 sm:grid-cols-2">
        <div>
          <h4 className="font-bold mb-2">المستندات المربوطة بالجرد</h4>
          {!r.links.length ? <p className="text-muted-foreground text-sm">لا يوجد</p> : (
            <ul className="text-sm space-y-1">{r.links.map((k, i) => (
              <li key={i}>{DOC_KIND_LABEL[k.kind] ?? k.kind} {k.doc_number ?? ""} — {num(Number(k.effect))} قطعة</li>))}</ul>)}
        </div>
        <div>
          <h4 className="font-bold mb-2">النقل والتحويل</h4>
          {!r.moves.length && !r.transfers.length ? <p className="text-muted-foreground text-sm">لا يوجد</p> : (
            <ul className="text-sm space-y-1">
              {r.moves.map((m) => (
                <li key={m.id}>نقل {m.qty} من {m.from_code} إلى {m.to_code} — {formatDateTime(m.created_at)}{m.reason ? ` — ${m.reason}` : ""}</li>))}
              {r.transfers.map((a) => (
                <li key={a.id}>تحويل {a.qty} — {formatDateTime(a.created_at)}{a.reason ? ` — ${a.reason}` : ""}</li>))}
            </ul>)}
        </div>
      </section>
    </div>
  );
}
