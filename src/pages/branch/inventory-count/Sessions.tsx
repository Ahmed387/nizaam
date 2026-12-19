import { scopeLabel } from "@/lib/partialCount";
import { useEffect, useState } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { ConditionalLayout } from "@/components/layout/ConditionalLayout";
import { DataTable } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { InventoryStatusBadge, INV_STATUS_LABELS } from "@/components/InventoryStatusBadge";
import { UnifiedDocumentFilters, EMPTY_DOCUMENT_FILTERS, type DocumentFilters } from "@/components/documents/UnifiedDocumentFilters";
import { anyAmountIn, dayIn, hasAny, searchHas } from "@/lib/listFilter";
import { useUserOptions } from "@/lib/docUsers";
import { Plus, FileText, ClipboardList, ClipboardCheck, ShieldCheck, Camera, Ban, CheckCircle2, Eraser } from "lucide-react";
import { useAttachmentCounts } from "@/hooks/useAttachmentCounts";
import { AttachmentsDialogButton } from "@/components/AttachmentsDialogButton";
import { useMemo } from "react";
import { countActions, countWaitingFor } from "@/lib/stockCount";
import { CountCancelDialog, CountDeleteDialog } from "@/components/inventory/CountDeleteDialogs";
import { cancelKindLabel, inView, type CountView } from "@/lib/countDelete";

/** «12/12/2026 10:43 ص» — one short line that fits the date column */
const shortMoment = (d: string | null) => {
  if (!d) return "—";
  const t = new Date(d);
  const p = (n: number) => String(n).padStart(2, "0");
  const c = new Date(t.toLocaleString("en-US", { timeZone: "Africa/Cairo" }));
  const h = c.getHours();
  return `${p(c.getDate())}/${p(c.getMonth() + 1)}/${c.getFullYear()} ${h % 12 || 12}:${p(c.getMinutes())} ${h < 12 ? "ص" : "م"}`;
};

export default function Sessions({ embedded }: { embedded?: boolean } = {}) {
  const { id: branchId } = useParams<{ id: string }>();
  const { isAdmin, isOwner, canInBranch, user } = useAuth();
  const navigate = useNavigate();
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // 0267: buttons follow the switches «جرد المخزن» of THIS branch; approving is the owner's
  const rights = { canCount: canInBranch("stock_count.create", branchId), canReview: canInBranch("stock_count.update", branchId), isOwner,
    canApprove: canInBranch("stock_count_approve.update", branchId), canConfirm: isOwner || canInBranch("stock_count_confirm.create", branchId) };

  const load = async () => {
    if (!branchId) return;
    setLoading(true);
    const { data } = await supabase
      .from("inventory_sessions" as any)
      .select("*, branches(name), inventory_session_items(product_name, product_code, unit_cost, actual_quantity, system_quantity, not_counted)")
      .eq("branch_id", branchId)
      .order("created_at", { ascending: false });
    setRows((data as any) ?? []);
    setLoading(false);
  };
  useEffect(() => { load(); }, [branchId]);
  useRealtimeRefresh(["inventory_sessions"], load);
  // unified filter (owner 2026-11-18): صنف جوه الجلسة، الفترة، الحالة، اللي عملها، الملاحظات، والمبلغ = تكلفة الصنف وقت الجرد (0259)
  const [af, setAf] = useState<DocumentFilters>(EMPTY_DOCUMENT_FILTERS);
  const [tile, setTile] = useState<string | null>(null);
  // 0416 «الجرود النشطة / الملغاة» (owner 2026-12-19, like the till): a cancelled or deleted count lives in its own tab
  const [view, setView] = useState<CountView>("active");
  const [cancelRow, setCancelRow] = useState<any | null>(null);
  const [deleteRow, setDeleteRow] = useState<any | null>(null);
  const byStatus = useMemo(() => {
    const m: Record<string, number> = {};
    rows.filter((r: any) => inView(r, "active")).forEach((r: any) => { m[r.status] = (m[r.status] ?? 0) + 1; });
    return m;
  }, [rows]);
  const cancelledCount = useMemo(() => rows.filter((r: any) => inView(r, "cancelled")).length, [rows]);
  const userOpts = useUserOptions(rows.flatMap((r: any) => [r.created_by, r.cancelled_by]));
  const userName = (id: string | null | undefined) => (id ? userOpts.find((u) => u.value === id)?.label ?? "…" : "—");
  const shown = useMemo(() => rows.filter((r: any) => {
    const items = r.inventory_session_items ?? [];
    return inView(r, view) && searchHas(items.flatMap((i: any) => [i.product_name, i.product_code]), af.q) && dayIn(r.created_at, af.from, af.to)
      && (!af.status || r.status === af.status) && (!tile || r.status === tile) && (!af.recipient || r.created_by === af.recipient) && searchHas([r.notes], af.notes)
      && anyAmountIn(items.map((i: any) => i.unit_cost), af.amountMin, af.amountMax);
  }), [rows, af, tile, view]);
  const attCounts = useAttachmentCounts("inventory_adjustment", useMemo(() => rows.map((r: any) => r.id), [rows]));

  const actionFor = (r: any) => {
    const acts = countActions(r.status, rights);
    if (acts.includes("approve")) return <Button size="sm" onClick={() => navigate(`/branch/${branchId}/inventory-count/${r.id}/approve`)}>اعتماد</Button>;
    if (acts.includes("review")) return <Button size="sm" onClick={() => navigate(`/branch/${branchId}/inventory-count/${r.id}/review`)}>مراجعة</Button>;
    if (acts.includes("count")) return <Button size="sm" onClick={() => navigate(`/branch/${branchId}/inventory-count/${r.id}/count`)}>إدخال العد</Button>;
    return null;
  };
  // 0411: «تأكيد العدّ» — the items asked to be counted again, names only
  const confirmBtn = (r: any) => countActions(r.status, rights).includes("confirm")
    ? <Button size="sm" variant="outline" className="gap-1" onClick={() => navigate(`/branch/${branchId}/inventory-count/${r.id}/confirm`)} data-testid={`count-confirm-${r.id}`}>
        <ClipboardCheck className="w-4 h-4" /> تأكيد العدّ</Button>
    : null;

  return (
    <ConditionalLayout
      embedded={embedded}
      title="جرد الفرع"
      subtitle="إدارة جلسات الجرد ومراجعة الفروقات"
      actions={
        rights.canCount || isOwner ? (
          <Button onClick={() => navigate(`/branch/${branchId}/inventory-count/new`)} className="gap-2">
            <Plus className="w-4 h-4" /> بدء جرد جديد
          </Button>
        ) : null
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-2" role="tablist" aria-label="عرض الجرود" data-testid="count-view">
        {(["active", "cancelled"] as const).map((v) => (
          <button key={v} type="button" role="tab" aria-selected={view === v} data-testid={`count-view-${v}`} onClick={() => { setView(v); setTile(null); }}
            className={`px-4 py-1.5 rounded-full text-sm font-bold border transition-colors ${view === v
              ? (v === "cancelled" ? "bg-destructive text-destructive-foreground border-destructive" : "bg-primary text-primary-foreground border-primary")
              : "bg-background border-border text-muted-foreground hover:border-primary/50"}`}>
            {v === "active" ? "الجرود النشطة" : `الجرود الملغاة${cancelledCount ? ` (${cancelledCount})` : ""}`}
          </button>
        ))}
        {view === "cancelled" && <span className="text-xs text-muted-foreground">جرود أُلغيت قبل الاعتماد وجرود مُسحت بعده، مع من فعل ذلك ومتى والسبب — للمراجعة فقط.</span>}
      </div>
      {view === "active" && <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="count-status-tiles">
        {([["counting", ClipboardList, "text-info"], ["reviewing", ClipboardCheck, "text-warning"], ["pending_approval", ShieldCheck, "text-secondary"], ["closed", CheckCircle2, "text-success"]] as const).map(([st, Icon, tone]) => (
          <button key={st} type="button" onClick={() => setTile(tile === st ? null : st)} aria-pressed={tile === st}
            className={`card-elevated flex items-center gap-3 p-4 text-right transition ${tile === st ? "ring-2 ring-primary" : "hover:border-primary/40"}`}>
            <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-muted ${tone}`}><Icon className="h-5 w-5" /></span>
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-muted-foreground">{st === "closed" ? INV_STATUS_LABELS.approved : INV_STATUS_LABELS[st]}</span>
              <span className={`block text-2xl font-extrabold tabular-nums ${tone}`}>{byStatus[st] ?? 0}</span>
            </span>
          </button>
        ))}
      </div>}
      <UnifiedDocumentFilters
        title="جلسات الجرد" noun="جلسة" shown={{ from: shown.length ? 1 : 0, to: shown.length, total: shown.length }}
        value={af} onChange={setAf} onReset={() => setAf(EMPTY_DOCUMENT_FILTERS)} hasAnyFilter={hasAny(af)}
        searchLabel="بحث (اسم أو كود صنف داخل الجلسة)" searchPlaceholder="اسم الصنف أو كوده..."
        showAmount showNotes recipientOptions={userOpts} recipientLabel="ما عمل الجلسة"
        statusOptions={Object.entries(INV_STATUS_LABELS).map(([value, label]) => ({ value, label }))} />
      <DataTable
        rows={shown}
        loading={loading}
        minTableWidth={view === "cancelled" ? "1350px" : "1050px"}
        empty={hasAny(af) || tile ? "لا توجد جلسات بهذا الفلتر" : view === "cancelled" ? "لا توجد جرود ملغاة" : "لا توجد جلسات جرد"}
        columns={[
          { key: "number", header: "رقم الجرد", width: "7rem", render: (r: any) => <span className="font-bold tabular-nums">{r.session_number ?? "—"}</span> },
          { key: "created_at", header: "التاريخ", width: "12.5rem", render: (r: any) => <span className="tabular-nums">{shortMoment(r.created_at)}</span> },
          { key: "status", header: "الحالة", width: "8rem", render: (r: any) => r.status === "cancelled" && r.cancel_kind === "deleted"
            ? <InventoryStatusBadge status={r.status} title="مُسح بعد الاعتماد" className="whitespace-nowrap">{cancelKindLabel(r.cancel_kind)}</InventoryStatusBadge>
            : <InventoryStatusBadge status={r.status} title={countWaitingFor(r.status)} className="whitespace-nowrap" />,
          },
          ...(view === "cancelled" ? [
            { key: "cancelled_by", header: "أُلغي / مُسح بواسطة", width: "11rem", render: (r: any) => (
              <span className="text-sm">{userName(r.cancelled_by)}<span className="block text-xs text-muted-foreground tabular-nums">{shortMoment(r.cancelled_at)}</span></span>) },
            { key: "cancel_reason", header: "السبب", width: "12rem", render: (r: any) => r.cancel_reason ?? "—" },
          ] : []),
          { key: "scope", header: "نوع الجرد", width: "7.5rem", render: (r: any) => (
            <span className={`text-xs font-bold ${r.scope ? "text-info" : "text-muted-foreground"}`}>{scopeLabel(r.scope)}</span>) },
          { key: "items", header: "الأصناف", width: "8rem", render: (r: any) => {
            const items = r.inventory_session_items ?? [];
            const done = items.filter((i: any) => i.actual_quantity != null && !i.not_counted).length;
            return <span className="tabular-nums">{r.status === "counting" ? <>تم عدّ <b>{done}</b> من {items.length}</> : <><b>{items.length}</b> صنف</>}</span>;
          } },
          { key: "diffs", header: "الفروقات", width: "7rem", render: (r: any) => {
            if (r.status === "counting" || r.status === "cancelled") return <span className="text-muted-foreground">—</span>;
            const n = (r.inventory_session_items ?? []).filter((i: any) => Number(i.actual_quantity ?? 0) !== Number(i.system_quantity ?? 0)).length;
            return n ? <span className="font-bold text-warning tabular-nums">{n} صنف</span> : <span className="font-bold text-success">مطابق</span>;
          } },
          { key: "notes", header: "ملاحظات", render: (r: any) => r.notes ?? "—" },
          {
            key: "actions",
            header: "إجراءات",
            render: (r: any) => (
              <div className="flex gap-2 justify-end flex-wrap items-center">
                {actionFor(r)}
                {confirmBtn(r)}
                <AttachmentsDialogButton recordType="inventory_adjustment" recordId={r.id} count={attCounts[r.id] ?? 0} canEdit={rights.canCount || rights.canReview || isOwner} />
                {countActions(r.status, rights).includes("cancel_open") && (
                  <Button size="sm" variant="outline" onClick={() => setCancelRow(r)} data-own-confirm="" data-testid={`count-cancel-${r.id}`} className="gap-1 text-red-600 border-red-300 hover:bg-red-50 hover:text-red-700">
                    <Ban className="w-4 h-4" /> إلغاء الجرد
                  </Button>
                )}
                {countActions(r.status, rights).includes("delete") && (
                  <Button size="sm" variant="outline" onClick={() => setDeleteRow(r)} data-own-confirm="" data-testid={`count-delete-${r.id}`} className="gap-1 text-red-600 border-red-300 hover:bg-red-50 hover:text-red-700">
                    <Eraser className="w-4 h-4" /> مسح الجرد
                  </Button>
                )}
                {isAdmin && (
                  <Link to={`/branch/${branchId}/inventory-count/${r.id}/snapshot`}>
                    <Button size="sm" variant="outline" className="gap-1">
                      <Camera className="w-4 h-4" /> صورة المخزون
                    </Button>
                  </Link>
                )}
                <Link to={`/branch/${branchId}/inventory-count/${r.id}/report`}>
                  <Button size="sm" variant="outline" className="gap-1">
                    <FileText className="w-4 h-4" /> التقرير
                  </Button>
                </Link>
              </div>
            ),
          },
        ]}
      />

      {cancelRow && (
        <CountCancelDialog row={{ id: cancelRow.id, session_number: cancelRow.session_number, created_at: cancelRow.created_at, openedBy: userName(cancelRow.created_by) }}
          isMine={cancelRow.created_by === user?.id} onClose={() => setCancelRow(null)} onDone={() => { setCancelRow(null); load(); }} />)}
      {deleteRow && (
        <CountDeleteDialog row={{ id: deleteRow.id, session_number: deleteRow.session_number, created_at: deleteRow.created_at }}
          onClose={() => setDeleteRow(null)} onDone={() => { setDeleteRow(null); load(); }} />)}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-6 text-sm text-muted-foreground">
        <div className="card-elevated p-4 flex gap-3 items-start"><ClipboardList className="w-5 h-5 text-blue-500" /><div><div className="font-semibold text-foreground">١ — أمين المخزن أو المدير</div>يفتح الجرد ويدخّل الكميات التي على الرف (من غير ما يرى كميات النظام) ويسلّمه.</div></div>
        <div className="card-elevated p-4 flex gap-3 items-start"><ClipboardCheck className="w-5 h-5 text-amber-500" /><div><div className="font-semibold text-foreground">٢ — المدير</div>يراجع الفروق ويكتب سبب كل فرق ويبعته للاعتماد (أو يرجّعه للعد).</div></div>
        <div className="card-elevated p-4 flex gap-3 items-start"><ShieldCheck className="w-5 h-5 text-emerald-500" /><div><div className="font-semibold text-foreground">٣ — صاحب الشركة</div>(أو من له صلاحية «يعتمد الجرد») يعتمد، فالكميات تُضبط وفرق الجرد يُسجَّل في الحسابات بمتوسط التكلفة.</div></div>
      </div>
    </ConditionalLayout>
  );
}
