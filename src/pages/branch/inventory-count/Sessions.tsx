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
import { Plus, FileText, ClipboardList, ClipboardCheck, ShieldCheck, Camera, Ban, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { useAttachmentCounts } from "@/hooks/useAttachmentCounts";
import { AttachmentsDialogButton } from "@/components/AttachmentsDialogButton";
import { confirmAlert } from "@/components/ConfirmDialog";
import { useMemo } from "react";
import { countActions, countWaitingFor } from "@/lib/stockCount";
import { rpcErrorText } from "@/lib/rpcError";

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
  const { isAdmin, isOwner, canInBranch } = useAuth();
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
  const byStatus = useMemo(() => {
    const m: Record<string, number> = {};
    rows.forEach((r: any) => { m[r.status] = (m[r.status] ?? 0) + 1; });
    return m;
  }, [rows]);
  const userOpts = useUserOptions(rows.map((r: any) => r.created_by));
  const shown = useMemo(() => rows.filter((r: any) => {
    const items = r.inventory_session_items ?? [];
    return searchHas(items.flatMap((i: any) => [i.product_name, i.product_code]), af.q) && dayIn(r.created_at, af.from, af.to)
      && (!af.status || r.status === af.status) && (!tile || r.status === tile) && (!af.recipient || r.created_by === af.recipient) && searchHas([r.notes], af.notes)
      && anyAmountIn(items.map((i: any) => i.unit_cost), af.amountMin, af.amountMax);
  }), [rows, af, tile]);
  const attCounts = useAttachmentCounts("inventory_adjustment", useMemo(() => rows.map((r: any) => r.id), [rows]));

  const cancelSession = async (sessionId: string) => {
    const ok = await confirmAlert({
      title: "تلغي هذا الجرد؟",
      description: "الجرد لم يُعتمد، فلا يوجد أي كمية سيتم تغييره. سيبقى في القائمة «ملغي».",
      confirmLabel: "نعم ألغيه",
      tone: "danger",
    });
    if (!ok) return;
    const { error } = await (supabase.rpc as any)("cancel_open_inventory_session", { p_session: sessionId, p_reason: null });
    if (error) return toast.error(rpcErrorText(error));
    toast.success("تم إلغاء الجلسة");
    load();
  };

  const cancelApproved = async (sessionId: string) => {
    const ok = await confirmAlert({
      title: "إلغاء جرد معتمد؟",
      description: "سيتم إرجاع الكميات والدفعات لحالتها قبل الاعتماد وعكس القيد المحاسبي. لو حصلت أي حركة بيع أو شراء على نفس المنتجات بعد الاعتماد، العملية سيتم رفضه.",
      confirmLabel: "نعم ألغي الجرد",
      tone: "danger",
    });
    if (!ok) return;
    const { data, error } = await supabase.rpc("cancel_inventory_session" as any, {
      p_session_id: sessionId,
      p_reason: "إلغاء بواسطة المالك",
    });
    if (error) return toast.error(error.message, { duration: 12000 });
    const res = data as any;
    toast.success(`تم إلغاء الجرد — رجعنا ${Number(res?.reverted_qty ?? 0)} وحدة وعكسنا قيد بقيمة ${Number(res?.reverted_value ?? 0).toLocaleString("en-EG")} ج.م`);
    load();
  };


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
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="count-status-tiles">
        {([["counting", ClipboardList, "text-info"], ["reviewing", ClipboardCheck, "text-warning"], ["pending_approval", ShieldCheck, "text-secondary"], ["approved", CheckCircle2, "text-success"]] as const).map(([st, Icon, tone]) => (
          <button key={st} type="button" onClick={() => setTile(tile === st ? null : st)} aria-pressed={tile === st}
            className={`card-elevated flex items-center gap-3 p-4 text-right transition ${tile === st ? "ring-2 ring-primary" : "hover:border-primary/40"}`}>
            <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-muted ${tone}`}><Icon className="h-5 w-5" /></span>
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-muted-foreground">{INV_STATUS_LABELS[st]}</span>
              <span className={`block text-2xl font-extrabold tabular-nums ${tone}`}>{byStatus[st] ?? 0}</span>
            </span>
          </button>
        ))}
      </div>
      <UnifiedDocumentFilters
        title="جلسات الجرد" noun="جلسة" shown={{ from: shown.length ? 1 : 0, to: shown.length, total: shown.length }}
        value={af} onChange={setAf} onReset={() => setAf(EMPTY_DOCUMENT_FILTERS)} hasAnyFilter={hasAny(af)}
        searchLabel="بحث (اسم أو كود صنف داخل الجلسة)" searchPlaceholder="اسم الصنف أو كوده..."
        showAmount showNotes recipientOptions={userOpts} recipientLabel="ما عمل الجلسة"
        statusOptions={Object.entries(INV_STATUS_LABELS).map(([value, label]) => ({ value, label }))} />
      <DataTable
        rows={shown}
        loading={loading}
        empty={hasAny(af) || tile ? "لا توجد جلسات بهذا الفلتر" : "لا توجد جلسات جرد"}
        columns={[
          { key: "number", header: "رقم الجرد", width: "7rem", render: (r: any) => <span className="font-bold tabular-nums">{r.session_number ?? "—"}</span> },
          { key: "created_at", header: "التاريخ", width: "12.5rem", render: (r: any) => <span className="tabular-nums">{shortMoment(r.created_at)}</span> },
          { key: "status", header: "الحالة", width: "8rem", render: (r: any) => (
            <InventoryStatusBadge status={r.status} title={countWaitingFor(r.status)} className="whitespace-nowrap" />
          ) },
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
                  <Button size="sm" variant="outline" onClick={() => cancelSession(r.id)} className="gap-1 text-red-600 border-red-300 hover:bg-red-50 hover:text-red-700">
                    <Ban className="w-4 h-4" /> إلغاء
                  </Button>
                )}
                {countActions(r.status, rights).includes("cancel_approved") && (
                  <Button size="sm" variant="outline" onClick={() => cancelApproved(r.id)} className="gap-1 text-red-600 border-red-300 hover:bg-red-50 hover:text-red-700">
                    <Ban className="w-4 h-4" /> إلغاء الجرد المعتمد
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

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-6 text-sm text-muted-foreground">
        <div className="card-elevated p-4 flex gap-3 items-start"><ClipboardList className="w-5 h-5 text-blue-500" /><div><div className="font-semibold text-foreground">١ — أمين المخزن أو المدير</div>يفتح الجرد ويدخّل الكميات التي على الرف (من غير ما يرى كميات النظام) ويسلّمه.</div></div>
        <div className="card-elevated p-4 flex gap-3 items-start"><ClipboardCheck className="w-5 h-5 text-amber-500" /><div><div className="font-semibold text-foreground">٢ — المدير</div>يراجع الفروق ويكتب سبب كل فرق ويبعته للاعتماد (أو يرجّعه للعد).</div></div>
        <div className="card-elevated p-4 flex gap-3 items-start"><ShieldCheck className="w-5 h-5 text-emerald-500" /><div><div className="font-semibold text-foreground">٣ — صاحب الشركة</div>(أو من له صلاحية «يعتمد الجرد») يعتمد، فالكميات تُضبط وفرق الجرد يُسجَّل في الحسابات بمتوسط التكلفة.</div></div>
      </div>
    </ConditionalLayout>
  );
}
