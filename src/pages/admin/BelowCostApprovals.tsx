import { FieldTitle } from "@/components/forms/Field";
import { useEffect, useState } from "react";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { formatEGP, formatDateTime } from "@/lib/format";
import { CheckCircle2, XCircle } from "lucide-react";

/**
 * 0315 (owner 2026-12-03 «يستنى موافقتك»): the employee's requests to sell under the purchase price. The owner approves
 * (the same sale then saves once) or rejects (the employee is told to change the price). Owner-only on the server.
 */
type Req = {
  id: string; request_number: string; branch_id: string; cashier_id: string; status: string; note: string | null;
  items: { product_name: string; quantity: number; unit: number; cost: number }[]; total_loss: number; created_at: string;
  decided_at: string | null; decision_note: string | null;
};

const STATUS: Record<string, string> = { pending: "ينتظر قرارك", approved: "موافَق عليه", rejected: "مرفوض", used: "تم البيع", cancelled: "أُلغي (طلب أحدث)" };

export default function BelowCostApprovals() {
  const [rows, setRows] = useState<Req[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [decide, setDecide] = useState<{ r: Req; approve: boolean } | null>(null);
  const [note, setNote] = useState("");

  const load = async () => {
    const { data } = await (supabase.from("below_cost_requests" as any) as any).select("*").order("created_at", { ascending: false }).limit(100);
    const list = (data ?? []) as Req[];
    setRows(list);
    const ids = [...new Set(list.flatMap((r) => [r.cashier_id, r.branch_id]))];
    if (!ids.length) return;
    const [p, b] = await Promise.all([
      supabase.from("profiles").select("id, name").in("id", ids),
      supabase.from("branches").select("id, name").in("id", ids),
    ]);
    setNames(Object.fromEntries([...(p.data ?? []), ...(b.data ?? [])].map((x: any) => [x.id, x.name])));
  };
  useEffect(() => {
    load();
    const ch = supabase.channel("below-cost-requests").on("postgres_changes", { event: "*", schema: "public", table: "below_cost_requests" }, load).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, []);

  const confirm = async () => {
    if (!decide) return;
    setBusy(decide.r.id);
    const { error } = await (supabase.rpc as any)("decide_below_cost_request", { p_id: decide.r.id, p_approve: decide.approve, p_note: note.trim() || null });
    setBusy(null);
    if (error) return toast.error(error.message);
    toast.success(decide.approve ? "تمت الموافقة — وصل الموظف إشعار" : "تم الرفض — وصل الموظف إشعار");
    setDecide(null); setNote(""); load();
  };

  if (!rows.length) return <div className="p-8 text-center text-sm text-muted-foreground">لا توجد طلبات بيع بأقل من سعر الشراء.</div>;

  return (
    <div className="space-y-3">
      {rows.map((r) => (
        <div key={r.id} className={`rounded-xl border bg-card p-4 space-y-2 ${r.status === "pending" ? "border-warning/60" : ""}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-extrabold">{r.request_number}</span>
            <span className={`text-[11px] font-bold rounded-full px-2 py-0.5 ${r.status === "pending" ? "bg-warning/15 text-warning" : r.status === "rejected" ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground"}`}>{STATUS[r.status] ?? r.status}</span>
            <span className="text-sm text-muted-foreground">{names[r.cashier_id] ?? "—"} · {names[r.branch_id] ?? "—"} · {formatDateTime(r.created_at)}</span>
          </div>
          <ul className="text-sm space-y-0.5">
            {r.items.map((x, i) => (
              <li key={i}>«{x.product_name}» × {x.quantity} — بسعر <b>{formatEGP(Number(x.unit))}</b> وسعر الشراء {formatEGP(Number(x.cost))}</li>
            ))}
          </ul>
          <div className="text-sm">الخسارة: <b className="text-destructive">{formatEGP(Number(r.total_loss))}</b>{r.note && <span className="text-muted-foreground"> · ملاحظة الموظف: {r.note}</span>}</div>
          {r.decision_note && <div className="text-xs text-muted-foreground">ملاحظتك: {r.decision_note}</div>}
          {r.status === "pending" && (
            <div className="flex gap-2">
              <Button size="sm" disabled={busy === r.id} onClick={() => setDecide({ r, approve: true })}><CheckCircle2 className="w-4 h-4 ml-1" /> موافقة</Button>
              <Button size="sm" variant="outline" className="text-destructive" disabled={busy === r.id} onClick={() => setDecide({ r, approve: false })}><XCircle className="w-4 h-4 ml-1" /> رفض</Button>
            </div>
          )}
        </div>
      ))}
      <Dialog open={!!decide} onOpenChange={(o) => { if (!o) { setDecide(null); setNote(""); } }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{decide?.approve ? "الموافقة على البيع بأقل من سعر الشراء" : "رفض الطلب"}</DialogTitle></DialogHeader>
          <div className="space-y-2 text-sm">
            <div>الطلب {decide?.r.request_number} — خسارة {formatEGP(Number(decide?.r.total_loss ?? 0))}</div>
            {decide?.approve && <div className="text-muted-foreground">تسري الموافقة على فاتورة واحدة فقط، بنفس الأصناف وبسعر لا يقل عن المطلوب.</div>}
            <FieldTitle htmlFor="bc-note">ملاحظة للموظف (اختياري)</FieldTitle>
            <Textarea id="bc-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
            {decide && !decide.approve && <CancelReasonChips value={note} onChange={setNote} kind="reject" />}
          </div>
          <DialogFooter>
            <Button onClick={confirm} disabled={!!busy} variant={decide?.approve ? "default" : "destructive"}>{decide?.approve ? "تأكيد الموافقة" : "تأكيد الرفض"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
