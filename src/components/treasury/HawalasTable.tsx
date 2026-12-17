// «حوالات بين الحسابات» — a tab of the till next to «سندات القبض / الصرف» (owner «تمام ونفذ» 2026-12-10; mockup: الرقم · من · إلى ·
// المبلغ · الوعاء · الحالة). A hawala (0333 / 0341) = one account paid another directly on our behalf: the money never stays
// with us, so no till moves. Active / cancelled follow the till's «الحركات النشطة / الملغاة» switch. Cancelling goes through
// `cancel_contact_transfer` (both vouchers on the original day) for whoever has `contact_transfer.create` (the owner always).
import { useCallback, useEffect, useMemo, useState } from "react";
import { Ban } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { DataTable } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { FormShell, ShellField } from "@/components/forms/FormShell";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { AttachmentsDialogButton } from "@/components/AttachmentsDialogButton";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { fetchAllRows } from "@/lib/fetchAll";
import { formatEGP } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import { ContactTransferButton } from "@/components/treasury/ContactTransfer";
import { HAWALA_STATE_LABEL, hawalaInView, hawalaState, sideWord, type Side } from "@/lib/contactTransfer";

type Row = {
  id: string; transfer_number: string; transfer_date: string; transfer_time: string | null; amount: number; status: string; notes: string | null;
  from_side: Side; to_side: Side; branch_id: string; to_branch_id: string | null; approval_status: string | null; reject_reason: string | null;
  cancel_reason: string | null; edit_of?: string | null; pay_method: string; pay_from_account: string | null; pay_to_account: string | null; pay_reference: string | null;
  from_contact: { name: string } | null; to_contact: { name: string } | null; from_branch: { name: string } | null; to_branch: { name: string } | null;
};
const TONE: Record<string, string> = {
  done: "bg-success/15 text-success border-success/30", waiting: "bg-warning/15 text-warning border-warning/30",
  rejected: "bg-destructive/15 text-destructive border-destructive/30", cancelled: "bg-muted text-muted-foreground border-border",
};

export function HawalasTable({ branchId, view, vesselName }: { branchId: string; view: "active" | "cancelled"; vesselName: (m: string) => string }) {
  const { isOwner, canInBranch } = useAuth();
  const canCancel = isOwner || canInBranch("contact_transfer.create", branchId);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [target, setTarget] = useState<Row | null>(null);
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    const data = await fetchAllRows<Row>(() => (supabase.from("contact_transfers" as any) as any)
      .select("id, transfer_number, transfer_date, transfer_time, amount, status, notes, from_side, to_side, branch_id, to_branch_id, approval_status, reject_reason, cancel_reason, edit_of, pay_method, pay_from_account, pay_to_account, pay_reference, from_contact:contacts!contact_transfers_from_contact_id_fkey(name), to_contact:contacts!contact_transfers_to_contact_id_fkey(name), from_branch:branches!contact_transfers_branch_id_fkey(name), to_branch:branches!contact_transfers_to_branch_id_fkey(name)")
      .or(`branch_id.eq.${branchId},to_branch_id.eq.${branchId}`)
      .order("transfer_date", { ascending: false }).order("id"));
    // 0395: an edit request shows while it waits; once approved / refused the hawala itself tells the story
    setRows((data ?? []).filter((r) => !r.edit_of || (r.status === "active" && r.approval_status === "pending")));
    setLoading(false);
  }, [branchId]);
  useEffect(() => { load(); }, [load]);
  useRealtimeRefresh(["contact_transfers"], load);
  const shown = useMemo(() => rows.filter((r) => hawalaInView(r, view)), [rows, view]);

  const cancel = async () => {
    if (!target) return;
    if (!why.trim()) return toast.error("اكتب سبب الإلغاء");
    setBusy(true);
    const { error } = await supabase.rpc("cancel_contact_transfer" as any, { p_id: target.id, p_reason: why.trim() } as any);
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success(`تم إلغاء الحوالة ${target.transfer_number}`);
    setTarget(null); setWhy(""); load();
    window.dispatchEvent(new Event("treasury:refresh"));
  };
  const party = (name: string | undefined, side: Side, branch: string | undefined, other: boolean) => (
    <span title={`${name ?? "—"} (${sideWord(side)}${other && branch ? ` — ${branch}` : ""})`}>
      <span className="font-medium">{name ?? "—"}</span>
      <span className="text-xs text-muted-foreground"> ({sideWord(side)}{other && branch ? ` — ${branch}` : ""})</span>
    </span>
  );

  return (
    <>
      <DataTable
        loading={loading}
        rows={shown}
        excel={{ id: "hawalas" }}
        minTableWidth="1150px"
        empty={view === "cancelled" ? "لا توجد حوالات ملغاة أو مرفوضة" : "لا توجد حوالات بين الحسابات في هذا الفرع"}
        description="الحوالة = حساب دفع لحساب آخر مباشرة نيابة عنّا؛ الفلوس لا تمر على خزنتنا، ويتغير رصيد الحسابين فقط."
        getRowKey={(r: Row) => r.id}
        columns={[
          { key: "number", header: "الرقم", align: "right", render: (r: Row) => <span className="font-mono tabular-nums" data-testid={`hawala-${r.transfer_number}`}>{r.transfer_number}</span> },
          { key: "from", header: "من", align: "right", render: (r: Row) => party(r.from_contact?.name, r.from_side, r.from_branch?.name, r.branch_id !== branchId) },
          { key: "to", header: "إلى", align: "right", render: (r: Row) => party(r.to_contact?.name, r.to_side, r.to_branch?.name, !!r.to_branch_id && r.to_branch_id !== branchId) },
          { key: "amount", header: "المبلغ", align: "center", numeric: true, total: true, render: (r: Row) => <span className="font-bold tabular-nums">{formatEGP(Number(r.amount))}</span> },
          { key: "method", header: "الوعاء", align: "center", render: (r: Row) => (
            <span title={[r.pay_from_account && `من ${r.pay_from_account}`, r.pay_to_account && `إلى ${r.pay_to_account}`, r.pay_reference && `عملية ${r.pay_reference}`].filter(Boolean).join(" — ")}>
              {vesselName(r.pay_method || "cash")}
            </span>
          ) },
          { key: "date", header: "التاريخ", align: "center", render: (r: Row) => <span className="tabular-nums">{r.transfer_date}{r.transfer_time ? ` ${r.transfer_time.slice(0, 5)}` : ""}</span> },
          { key: "state", header: "الحالة", align: "center", render: (r: Row) => {
            const s = hawalaState(r);
            const why2 = s === "cancelled" ? r.cancel_reason : s === "rejected" ? r.reject_reason : null;
            return <span className={`rounded-md border px-2 py-0.5 text-xs font-bold ${TONE[s]}`} title={why2 ?? undefined} data-testid={`hawala-state-${r.transfer_number}`}>{HAWALA_STATE_LABEL[s]}</span>;
          } },
          { key: "notes", header: "الملاحظات", align: "right", render: (r: Row) => <span className="text-xs text-muted-foreground">{(hawalaState(r) === "cancelled" ? r.cancel_reason : r.notes) || "—"}</span> },
          { key: "__actions", header: "إجراءات", align: "center", render: (r: Row) => (
            <div className="flex items-center justify-center gap-1" onClick={(e) => e.stopPropagation()}>
              <AttachmentsDialogButton recordType="contact_transfer" recordId={r.id} count={0} />
              {canCancel && hawalaState(r) === "done" && (
                <Button size="sm" variant="outline" onClick={() => setEditId(r.id)} data-testid={`hawala-edit-${r.transfer_number}`}>تعديل</Button>
              )}
              {canCancel && hawalaState(r) === "done" && (
                <Button size="sm" variant="outline" className="text-destructive" onClick={() => { setTarget(r); setWhy(""); }} data-testid={`hawala-cancel-${r.transfer_number}`}>إلغاء</Button>
              )}
            </div>
          ) },
        ]}
      />
      {editId && (
        <ContactTransferButton branchId={branchId} editId={editId} onEditClose={() => setEditId(null)}
          onDone={() => { load(); window.dispatchEvent(new Event("treasury:refresh")); }} />
      )}
      {target && (
        <FormShell open onOpenChange={(o) => !o && setTarget(null)} busy={busy} testId="hawala-cancel" tone="warning"
          icon={<Ban className="h-5 w-5" />} title={`إلغاء الحوالة ${target.transfer_number}`}
          subtitle={`${target.from_contact?.name ?? "—"} ← ${target.to_contact?.name ?? "—"} — ${formatEGP(Number(target.amount))}`}
          description={`يرجع رصيد «${target.from_contact?.name ?? "—"}» و«${target.to_contact?.name ?? "—"}» كما كان قبلها، ويُلغى السندان في يومهما الأصلي. لا تتحرك أي خزنة.`}
          primaryLabel="تأكيد الإلغاء" onPrimary={cancel} problem={why.trim() ? null : "اكتب سبب الإلغاء"} showProblem={false} primaryTestId="hawala-cancel-save"
          review={{ rows: [{ label: "سبب الإلغاء", value: why.trim() }], amount: Number(target.amount) }}>
          <ShellField label="سبب الإلغاء" required>
            <CancelReasonChips value={why} onChange={setWhy} />
            <Textarea rows={2} value={why} onChange={(e) => setWhy(e.target.value)} className="mt-1.5" data-testid="hawala-cancel-reason" />
          </ShellField>
        </FormShell>
      )}
    </>
  );
}
