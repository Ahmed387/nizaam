// «طلبات حوالة من فرع تاني» (migration 0341, owner «نفذ» 2026-12-09): a hawala between accounts of two branches waits here
// in the OTHER branch; whoever has `contact_transfer.update` there (the owner always) approves — the two vouchers are made,
// each in its own branch — or refuses with a reason (common reasons as chips). Nothing moves before the approval.
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { AttachmentsDialogButton } from "@/components/AttachmentsDialogButton";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { formatEGP } from "@/lib/format";
import { payMethodLabel } from "@/lib/treasuryLinks";
import { rpcErrorText } from "@/lib/rpcError";
import { sideWord, type Side } from "@/lib/contactTransfer";
import { toast } from "sonner";
import { Check, X } from "lucide-react";


type Req = {
  id: string; transfer_number: string; transfer_date: string; amount: number; notes: string | null;
  branch_id: string; to_branch_id: string; requested_branch_id: string; from_side: Side; to_side: Side;
  pay_method: string; pay_from_account: string | null; pay_to_account: string | null; pay_reference: string | null;
  from_contact: { name: string } | null; to_contact: { name: string } | null;
  from_branch: { name: string } | null; to_branch: { name: string } | null;
};

/** The requests waiting for THIS branch (asked by the other branch). */
export const waitingForBranch = (r: Pick<Req, "branch_id" | "to_branch_id" | "requested_branch_id">, branchId: string) =>
  r.requested_branch_id !== branchId && (r.branch_id === branchId || r.to_branch_id === branchId);

export function PendingHawalas({ branchId, onChanged }: { branchId: string; onChanged?: () => void }) {
  const { isOwner, canInBranch } = useAuth();
  const canDecide = isOwner || canInBranch("contact_transfer.update", branchId);
  const [rows, setRows] = useState<Req[]>([]);
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [params] = useSearchParams();
  const focus = params.get("hawala");

  const load = useCallback(async () => {
    const { data } = await supabase.from("contact_transfers" as any)
      .select("id, transfer_number, transfer_date, amount, notes, edit_of, branch_id, to_branch_id, requested_branch_id, from_side, to_side, pay_method, pay_from_account, pay_to_account, pay_reference, from_contact:contacts!contact_transfers_from_contact_id_fkey(name), to_contact:contacts!contact_transfers_to_contact_id_fkey(name), from_branch:branches!contact_transfers_branch_id_fkey(name), to_branch:branches!contact_transfers_to_branch_id_fkey(name)")
      .eq("approval_status", "pending").eq("status", "active")
      .or(`branch_id.eq.${branchId},to_branch_id.eq.${branchId}`)
      .order("created_at", { ascending: true }).limit(50);
    setRows(((data ?? []) as unknown as Req[]).filter((r) => waitingForBranch(r, branchId)));
  }, [branchId]);
  useEffect(() => { load(); }, [load]);
  useRealtimeRefresh(["contact_transfers"], load);

  if (!rows.length) return null;

  const decide = async (r: Req, approve: boolean) => {
    if (!approve && !why.trim()) return toast.error("اكتب سبب الرفض");
    setBusy(r.id);
    const { error } = await supabase.rpc("decide_contact_transfer" as any, { p_id: r.id, p_approve: approve, p_reason: approve ? null : why.trim() } as any);
    setBusy(null);
    if (error) return toast.error(rpcErrorText(error));
    toast.success(approve ? `تمت الموافقة على الحوالة ${r.transfer_number}` : `تم رفض الحوالة ${r.transfer_number}`);
    setRejectId(null); setWhy(""); load(); onChanged?.();
  };

  return (
    <section className="mb-4 rounded-xl border border-warning/40 bg-warning/5 p-4" data-testid="pending-hawalas" aria-labelledby="ph-title">
      <h2 id="ph-title" className="mb-2 text-base font-extrabold">طلبات حوالة من فرع آخر ({rows.length})</h2>
      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.id} className={`rounded-lg border bg-background p-3 text-sm ${focus === r.id ? "ring-2 ring-primary" : ""}`} data-testid="ph-row">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                {(r as any).edit_of && <b className="text-warning">طلب تعديل · </b>}<b dir="ltr">{r.transfer_number}</b> · {r.transfer_date} · «{r.from_contact?.name}» ({sideWord(r.from_side)} — {r.from_branch?.name})
                {" "}حوّل لـ«{r.to_contact?.name}» ({sideWord(r.to_side)} — {r.to_branch?.name})
              </div>
              <b className="tabular-nums">{formatEGP(r.amount)}</b>
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {payMethodLabel(r.pay_method)}{r.pay_from_account ? ` · من ${r.pay_from_account}` : ""}{r.pay_to_account ? ` · إلى ${r.pay_to_account}` : ""}
              {r.pay_reference ? ` · عملية ${r.pay_reference}` : ""}{r.notes ? ` · ${r.notes}` : ""}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <AttachmentsDialogButton recordType="contact_transfer" recordId={r.id} canEdit={false} label="الإيصال" />
              {canDecide ? (
                <>
                  <Button size="sm" disabled={busy === r.id} onClick={() => decide(r, true)} data-testid="ph-approve"><Check className="ml-1 h-4 w-4" /> موافقة</Button>
                  <Button size="sm" variant="outline" className="text-destructive" onClick={() => { setRejectId(rejectId === r.id ? null : r.id); setWhy(""); }} data-testid="ph-reject"><X className="ml-1 h-4 w-4" /> رفض</Button>
                </>
              ) : <span className="text-xs text-muted-foreground">الموافقة لمن معه صلاحية «الموافقة على الحوالات بين الفروع»</span>}
            </div>
            {rejectId === r.id && (
              <div className="mt-2 space-y-2" data-testid="ph-reject-box">
                <CancelReasonChips value={why} onChange={setWhy} kind="reject" />
                <div className="flex gap-2">
                  <Input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="سبب الرفض" className="h-8 text-sm" data-testid="ph-why" />
                  <Button size="sm" variant="destructive" disabled={busy === r.id} onClick={() => decide(r, false)} data-testid="ph-reject-confirm">تأكيد الرفض</Button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
