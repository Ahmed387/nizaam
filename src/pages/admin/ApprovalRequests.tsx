import { Fragment, useEffect, useState } from "react";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { feeAfterApproval } from "@/lib/feeQuestion";
import { AdminLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { DataTable } from "@/components/DataTable";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { toast } from "sonner";
import { formatDateTime } from "@/lib/format";
import { CheckCircle2, XCircle, Clock } from "lucide-react";
import { ENTITY_LABELS, stepsOf, type DocEditPayload, type ReturnAction } from "@/lib/documentEdit";

interface Req {
  id: string;
  entity_type: string;
  entity_id: string;
  entity_label: string;
  action: "delete" | "update";
  payload: any;
  reason: string | null;
  status: "pending" | "approved" | "rejected";
  requested_by_name: string;
  admin_note: string | null;
  created_at: string;
  decided_at: string | null;
}

const ENTITY_LABEL: Record<string, string> = {
  contact: "جهة تواصل", ...ENTITY_LABELS,
  // 0285: a transfer above the owner's limit waits for him — nothing moves until he approves
  treasury_transfer: "تحويل أموال بين الفروع", stock_transfer: "تحويل بضاعة بين الفروع", count_compare: "مقارنة الجرد",
};
const isTransfer = (r: { entity_type?: string }) => r.entity_type === "treasury_transfer" || r.entity_type === "stock_transfer";

/** The «قبل ← بعد» lines of a document edit request (0141), else nothing. */
const diffOf = (r: Req): string[] => (Array.isArray(r.payload?.diff) ? r.payload.diff : []);

/** Invoices and purchase invoices are never deleted: an approved "delete" request cancels them (reversal kept). */
const actionLabel = (r: { action: string; entity_type?: string }) =>
  isTransfer(r) ? "موافقة على تحويل" : r.action !== "delete" ? "تعديل" : r.entity_type === "contact" ? "حذف" : "إلغاء";

export default function ApprovalRequests({ embedded, branchId }: { embedded?: boolean; branchId?: string | null } = {}) {
  const Wrapper: any = embedded ? Fragment : AdminLayout;
  const { tenantId, user, profile } = useAuth();
  const [rows, setRows] = useState<Req[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"pending" | "decided">("pending");
  const [decision, setDecision] = useState<{ req: Req; type: "approve" | "reject" } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  // 0141: a document with returns — the owner answers on approval
  const [retAction, setRetAction] = useState<ReturnAction | null>(null);

  const load = async () => {
    setLoading(true);
    const { data } = await supabase
      .from("approval_requests" as any)
      .select("*")
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false });
    // «صندوق الوارد»: payment voids have their own kind («إلغاء الدفعات»); in a branch only that branch's requests
    setRows(((data ?? []) as any[]).filter((r) => !embedded || (r.entity_type !== "payment_void" && (!branchId || r.branch_id === branchId))) as any);
    setLoading(false);
  };

  useEffect(() => { if (tenantId) load(); }, [tenantId, branchId]);
  useRealtimeRefresh(["approval_requests"], load);

  const filtered = rows.filter((r) => tab === "pending" ? r.status === "pending" : r.status !== "pending");

  const decide = async () => {
    if (!decision) return;
    setBusy(true);
    const p = decision.req.payload as DocEditPayload | null;
    const needsReturnAnswer = decision.type === "approve" && !!p?.return_ids?.length && !p?.return_action;
    if (needsReturnAnswer && !retAction) { setBusy(false); return toast.error("اختر: تلغي المرتجع ولا تسيبه"); }
    const { error } = await supabase.from("approval_requests" as any).update({
      status: decision.type === "approve" ? "approved" : "rejected",
      admin_id: user?.id,
      admin_note: note || null,
      ...(needsReturnAnswer ? { payload: { ...p, return_action: retAction } } : {}),
    }).eq("id", decision.req.id);
    setBusy(false);
    if (error) return toast.error(error.message);
    if (decision.type === "approve") await feeAfterApproval(decision.req as any);
    toast.success(decision.type === "approve" ? "تمت الموافقة وتنفيذ الإجراء" : "تم رفض الطلب");
    setDecision(null);
    setNote("");
    load();
  };

  return (
    <Wrapper>
      {!embedded && <PageHeader title="طلبات الموافقة" subtitle="طلبات الحذف والتعديل من الموظفين — تعديل المستندات يتم تنفيذه عندما المالك يوافق" />}

      <div className="flex gap-2 mb-4">
        <Button variant={tab === "pending" ? "default" : "outline"} onClick={() => setTab("pending")}>
          <Clock className="w-4 h-4 ml-1" /> المعلّقة ({rows.filter(r => r.status === "pending").length})
        </Button>
        <Button variant={tab === "decided" ? "default" : "outline"} onClick={() => setTab("decided")}>
          المنتهية ({rows.filter(r => r.status !== "pending").length})
        </Button>
      </div>

      <DataTable loading={loading} rows={filtered as any} columns={[
        { key: "created_at", header: "التاريخ", width: "7.5rem", render: (r: Req) => <span className="text-xs">{formatDateTime(r.created_at)}</span> },
        { key: "requested_by_name", header: "مقدم الطلب", width: "6.5rem" },
        { key: "action", header: "الطلب", width: "5.5rem", align: "center", render: (r: Req) => (
          <div className="flex flex-col items-center gap-1">
            <span className={`px-2 py-0.5 rounded text-xs font-semibold ${r.action === "delete" ? "bg-destructive/10 text-destructive" : "bg-warning/10 text-warning"}`}>
              {actionLabel(r)}
            </span>
            <span className="text-xs text-muted-foreground">{ENTITY_LABEL[r.entity_type] ?? r.entity_type}</span>
          </div>
        )},
        { key: "entity_label", header: "المستند والتعديل", render: (r: Req) => (
          <div>
            <span className="font-semibold">{r.entity_label}</span>
            {diffOf(r).length > 0 && (
              <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                {diffOf(r).slice(0, 4).map((d) => <li key={d}>• {d}</li>)}
                {diffOf(r).length > 4 && <li>و {diffOf(r).length - 4} تغيير أيضاً…</li>}
              </ul>
            )}
            {r.reason && <div className="mt-1 text-xs"><span className="font-semibold">السبب:</span> <span className="text-muted-foreground">{r.reason}</span></div>}
          </div>
        ) },
        { key: "status", header: "الحالة", width: "5rem", align: "center", render: (r: Req) => {
          if (r.status === "pending") return <span className="px-2 py-1 rounded text-xs bg-warning/10 text-warning">معلّق</span>;
          if (r.status === "approved") return <span className="px-2 py-1 rounded text-xs bg-success/10 text-success">موافق</span>;
          return <span className="px-2 py-1 rounded text-xs bg-destructive/10 text-destructive">مرفوض</span>;
        }},
        { key: "actions", header: "إجراءات", width: "11rem", align: "center", render: (r: Req) => r.status === "pending" ? (
          <div className="flex gap-1.5">
            <Button size="sm" className="gap-1 bg-success hover:bg-success/90 text-success-foreground" onClick={() => { setDecision({ req: r, type: "approve" }); setNote(""); setRetAction(null); }}>
              <CheckCircle2 className="w-4 h-4" /> موافقة
            </Button>
            <Button size="sm" variant="outline" className="gap-1 text-destructive border-destructive/30 hover:bg-destructive/10 hover:text-destructive" onClick={() => { setDecision({ req: r, type: "reject" }); setNote(""); }}>
              <XCircle className="w-4 h-4" /> رفض
            </Button>
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">{r.admin_note ?? "—"}</span>
        )},
      ]} />

      <Dialog open={!!decision} onOpenChange={(o) => !o && setDecision(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{decision?.type === "approve" ? "تأكيد الموافقة" : "تأكيد الرفض"}</DialogTitle>
            <DialogDescription>
              {decision?.req.requested_by_name} يطلب {decision ? actionLabel(decision.req) : ""} <b>{decision?.req.entity_label}</b>
              {decision?.req.reason && <div className="mt-2 text-sm">السبب: {decision.req.reason}</div>}
              {decision && isTransfer(decision.req) && (
                <span className="mt-2 block rounded-lg border bg-muted/40 p-3 text-sm text-foreground" data-testid="transfer-approval-effect">
                  {decision.type === "approve"
                    ? decision.req.entity_type === "treasury_transfer"
                      ? "لو وافقت: الأموال يتم خصمها من الفرع المرسل اليوم وتستنى الفرع الآخر يستلمها."
                      : "لو وافقت: البضاعة تخرج من مخزن الفرع المرسل اليوم وتستنى الفرع الآخر يستلمها."
                    : "لو رفضت: لا يوجد أي شيء يتم تحريكه، والمرسل يتم إبلاغه بالرفض."}
                  {Number(decision.req.payload?.limit) > 0 && <span className="block text-xs text-muted-foreground mt-1">الحد الذي أنت محدده: {Number(decision.req.payload.limit).toLocaleString("en-US")} ج.م</span>}
                </span>
              )}
              {decision?.req.action === "update" && decision?.req.payload && !isTransfer(decision.req) && (
                diffOf(decision.req).length > 0 || stepsOf(decision.req.payload).length > 0 ? (
                  <span className="mt-2 block rounded-lg border bg-muted/40 p-3 text-sm text-foreground">
                    <span className="mb-1 block font-semibold">قبل ← بعد</span>
                    {diffOf(decision.req).length > 0
                      ? diffOf(decision.req).map((d) => <span key={d} className="block">• {d}</span>)
                      : <span className="block text-muted-foreground">تعديل بيانات المستند</span>}
                    {decision.req.payload?.excess?.action === "refund" && (
                      <span className="mt-1 block">• الفرق {Number(decision.req.payload.excess.amount).toLocaleString("en-US")} ج.م سيعود للعميل الآن</span>
                    )}
                  </span>
                ) : (
                  <pre className="mt-2 p-2 bg-muted rounded text-xs overflow-auto">{JSON.stringify(decision.req.payload, null, 2)}</pre>
                )
              )}
            </DialogDescription>
          </DialogHeader>
          {decision?.type === "approve" && !!(decision.req.payload as DocEditPayload | null)?.return_ids?.length && !(decision.req.payload as DocEditPayload).return_action && (
            <div className="rounded-lg border border-warning/40 bg-warning/5 p-3 space-y-2">
              <div className="text-sm font-semibold">عليه مرتجع. هل تريد إلغاء المرتجع أم تتركه؟</div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant={retAction === "cancel" ? "default" : "outline"} onClick={() => setRetAction("cancel")}>الغي المرتجع وكمّل</Button>
                <Button size="sm" variant={retAction === "keep" ? "default" : "outline"} onClick={() => setRetAction("keep")}>اترك المرتجع وكمّل</Button>
              </div>
              <p className="text-xs text-muted-foreground">إذا تركته وأصبحت الكمية أقل من المرتجع، فقد ينزل المخزون تحت الصفر.</p>
            </div>
          )}
          <div>
            <Label>ملاحظة (اختياري)</Label>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} className="mt-1.5" placeholder="ملاحظتك تظهر لمدير الفرع في الإشعار" />
            {decision?.type === "reject" && <div className="mt-1.5"><CancelReasonChips value={note} onChange={setNote} kind="reject" /></div>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDecision(null)} disabled={busy}>إلغاء</Button>
            <Button
              className={decision?.type === "approve" ? "bg-success hover:bg-success/90 text-success-foreground" : ""}
              variant={decision?.type === "approve" ? "default" : "destructive"}
              onClick={decide}
              disabled={busy}
            >
              {decision?.type === "approve" ? "موافقة وتنفيذ" : "رفض"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Wrapper>
  );
}
