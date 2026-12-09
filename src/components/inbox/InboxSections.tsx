import { useCallback, useEffect, useMemo, useState } from "react";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { ShiftClosingDiffPanel } from "@/components/shifts/ShiftClosingDiffPanel";
import { SHIFT_DIFFS_OR, shiftDiffKinds } from "@/lib/shiftClosingDiff";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ShiftDiffPanel } from "@/components/shifts/ShiftDiffPanel";
import { formatDateTime, formatEGP } from "@/lib/format";
import { PAYMENT_METHOD_LABELS, type PaymentMethod } from "@/lib/paymentMethods";
import { receiverCanAct } from "@/lib/treasuryTransfer";
import { OUT_STATUS_LABEL, outStatus, type OutItem } from "@/lib/inbox";
import { BR_KIND_LABEL, BR_STATUS_LABEL, brOutStatus, requestSummary, type BranchRequest } from "@/lib/branchRequests";
import { branchRequestsFilter } from "@/hooks/useInbox";
import { rpcErrorText } from "@/lib/rpcError";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { PackageCheck, Wallet, ExternalLink, ArrowDownToLine, Send, X } from "lucide-react";

const Empty = ({ text }: { text: string }) => <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">{text}</div>;
const branchName = (bs: { id: string; name: string }[], id?: string | null) => bs.find((b) => b.id === id)?.name ?? "فرع";

/** «استلام بضاعة»: sends waiting at a branch where he may receive — «استلام» / «رفض» open the receive window of that branch */
export function StockInSection({ branchIds, branches }: { branchIds: string[]; branches: { id: string; name: string }[] }) {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    if (!branchIds.length) { setRows([]); setLoading(false); return; }
    const { data } = await supabase.from("stock_transfers")
      .select("id, group_id, from_branch_id, to_branch_id, quantity, created_at, transfer_date, notes, products(name, sku)")
      .eq("status", "pending").in("to_branch_id", branchIds).order("created_at", { ascending: false }).limit(500);
    setRows((data ?? []) as any[]);
    setLoading(false);
  }, [branchIds.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  useRealtimeRefresh(["stock_transfers"], load);

  // one card per send (group): what came from where, how many lines
  const groups = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const r of rows) { const k = r.group_id ?? r.id; m.set(k, [...(m.get(k) ?? []), r]); }
    return Array.from(m.entries());
  }, [rows]);

  if (loading) return <Empty text="جاري التحميل…" />;
  if (!groups.length) return <Empty text="لا توجد بضاعة بانتظار الاستلام" />;
  return (
    <div className="space-y-3" data-testid="inbox-stock">
      {groups.map(([key, items]) => {
        const first = items[0];
        return (
          <div key={key} className="rounded-lg border bg-card p-4" data-testid="inbox-stock-row">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-1">
                <div className="font-semibold"><PackageCheck className="ml-1 inline h-4 w-4 text-primary" />
                  نقلة من {branchName(branches, first.from_branch_id)} إلى {branchName(branches, first.to_branch_id)}</div>
                <div className="text-xs text-muted-foreground">{formatDateTime(first.created_at)} — {items.length} صنف، {items.reduce((s, r) => s + Number(r.quantity || 0), 0)} قطعة</div>
              </div>
              <div className="flex gap-2">
                <Button asChild size="sm"><Link to={`/branch/${first.to_branch_id}/transfers?receive=${key}`}>استلام / رفض</Link></Button>
              </div>
            </div>
            <ul className="mt-2 list-inside list-disc text-sm text-muted-foreground">
              {items.slice(0, 6).map((r) => <li key={r.id}>{r.products?.name ?? "صنف"} × {r.quantity}</li>)}
              {items.length > 6 && <li>و {items.length - 6} أصناف أخرى</li>}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/** «استلام فلوس»: money sent to a branch where he may receive */
export function MoneyInSection({ branchIds, branches }: { branchIds: string[]; branches: { id: string; name: string }[] }) {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    if (!branchIds.length) { setRows([]); setLoading(false); return; }
    const { data } = await supabase.from("treasury_transfers")
      .select("id, from_branch_id, to_branch_id, amount, payment_method, reason, reference_number, created_at, transfer_date, approval_status, cancelled_at, rejected_at, acknowledged_at")
      .in("to_branch_id", branchIds).is("acknowledged_at", null).is("rejected_at", null).is("cancelled_at", null)
      .order("created_at", { ascending: false }).limit(300);
    setRows(((data ?? []) as any[]).filter((t) => receiverCanAct(t)));
    setLoading(false);
  }, [branchIds.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  useRealtimeRefresh(["treasury_transfers"], load);

  if (loading) return <Empty text="جاري التحميل…" />;
  if (!rows.length) return <Empty text="لا توجد تحويلات أموال بانتظار الاستلام" />;
  return (
    <div className="space-y-3" data-testid="inbox-money">
      {rows.map((t) => (
        <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-4" data-testid="inbox-money-row">
          <div className="space-y-1">
            <div className="font-semibold"><Wallet className="ml-1 inline h-4 w-4 text-primary" />
              {formatEGP(Number(t.amount))} من {branchName(branches, t.from_branch_id)} إلى {branchName(branches, t.to_branch_id)}</div>
            <div className="text-xs text-muted-foreground">
              {PAYMENT_METHOD_LABELS[(t.payment_method ?? "cash") as PaymentMethod] ?? t.payment_method} — {formatDateTime(t.created_at)}
              {t.reason ? ` — ${t.reason}` : ""}{t.reference_number ? ` — رقم العملية ${t.reference_number}` : ""}
            </div>
          </div>
          <Button asChild size="sm"><Link to={`/branch/${t.to_branch_id}/treasury?tab=transfers&receive=${t.id}`}>استلام / رفض</Link></Button>
        </div>
      ))}
    </div>
  );
}

/** «فروق العهدة»: shifts opened with a drawer difference the owner still has to decide (0316) */
export function ShiftDiffsSection({ branchId, branches }: { branchId?: string | null; branches: { id: string; name: string }[] }) {
  const { isOwner } = useAuth();
  const [rows, setRows] = useState<any[]>([]);
  const load = useCallback(async () => {
    // 0342: opening AND closing differences wait for the owner here
    let q: any = (supabase.from("cashier_shifts" as any) as any).select("id, branch_id, opened_at, opening_diff_state, closing_diff_state").or(SHIFT_DIFFS_OR);
    if (branchId) q = q.eq("branch_id", branchId);
    const { data } = await q.order("opened_at", { ascending: false }).limit(30);
    setRows((data ?? []) as any[]);
  }, [branchId]);
  useEffect(() => { load(); }, [load]);
  useRealtimeRefresh(["cashier_shifts"], load);
  if (!rows.length) return <Empty text="لا توجد فروق عهدة بانتظار قرارك" />;
  return (
    <div className="space-y-3">
      {rows.map((x) => (
        <div key={x.id} className="rounded-lg border bg-card p-3">
          <div className="mb-2 text-sm"><span className="font-semibold">{branchName(branches, x.branch_id)}</span>
            <span className="text-muted-foreground"> — فُتحت {formatDateTime(x.opened_at)}</span></div>
          <div className="space-y-2">
            {shiftDiffKinds(x).map((k) => k === "opening"
              ? <ShiftDiffPanel key={k} shiftId={x.id} owner={isOwner} onChange={load} />
              : <ShiftClosingDiffPanel key={k} shiftId={x.id} owner={isOwner} onChange={load} />)}
          </div>
        </div>
      ))}
    </div>
  );
}

/** «طلبات من الفروع» (0321): what other branches ask of a branch where he sends — «إرسال» opens the normal send window
 *  filled with the request (he may send all, part or other items), «رفض» needs a reason */
export function BranchRequestsSection({ goodsBranches, moneyBranches, branches }: { goodsBranches: string[]; moneyBranches: string[]; branches: { id: string; name: string }[] }) {
  const [rows, setRows] = useState<BranchRequest[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [rej, setRej] = useState<BranchRequest | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const filter = branchRequestsFilter(goodsBranches, moneyBranches);
  const load = useCallback(async () => {
    if (!filter) { setRows([]); setLoading(false); return; }
    const { data } = await (supabase.from("branch_requests" as any) as any).select("*").eq("status", "pending").or(filter).order("created_at", { ascending: false }).limit(200);
    const rs = (data ?? []) as BranchRequest[];
    setRows(rs);
    const ids = Array.from(new Set(rs.map((r) => r.requested_by)));
    if (ids.length) {
      const { data: ps } = await supabase.from("profiles").select("id, name").in("id", ids);
      setNames(Object.fromEntries(((ps ?? []) as any[]).map((p) => [p.id, p.name])));
    }
    setLoading(false);
  }, [filter]);
  useEffect(() => { load(); }, [load]);
  useRealtimeRefresh(["branch_requests"], load);

  const reject = async () => {
    if (!rej) return;
    if (!note.trim()) return toast.error("اكتب سبب الرفض");
    setBusy(true);
    const { error } = await supabase.rpc("reject_branch_request" as any, { p_id: rej.id, p_note: note.trim() } as any);
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success(`تم رفض الطلب ${rej.request_number} — وصل الرد لصاحبه`);
    setRej(null); setNote(""); load();
  };

  if (loading) return <Empty text="جاري التحميل…" />;
  if (!rows.length) return <Empty text="لا توجد طلبات من الفروع بانتظار ردك" />;
  return (
    <div className="space-y-3">
      {rows.map((r) => {
        const send = r.kind === "goods" ? `/branch/${r.from_branch_id}/transfers?fulfill=${r.id}` : `/branch/${r.from_branch_id}/treasury?tab=transfers&fulfill=${r.id}`;
        return (
          <div key={r.id} className="rounded-lg border bg-card p-3" data-testid="br-row">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <div className="flex items-center gap-2 font-semibold">
                  <ArrowDownToLine className="h-4 w-4 text-primary" />
                  {r.request_number} — {branchName(branches, r.to_branch_id)} {r.kind === "goods" ? "تطلب بضاعة" : "تطلب أموال"} من {branchName(branches, r.from_branch_id)}
                </div>
                <div className="text-xs text-muted-foreground">{names[r.requested_by] ?? "موظف"} — {formatDateTime(r.created_at)}{r.reason ? ` — ${r.reason}` : ""}</div>
              </div>
              <div className="flex gap-2">
                <Button asChild size="sm" className="gap-1"><Link to={send} data-testid="br-send"><Send className="h-3.5 w-3.5" /> إرسال</Link></Button>
                <Button size="sm" variant="outline" className="gap-1 text-destructive" onClick={() => { setRej(r); setNote(""); }} data-testid="br-reject"><X className="h-3.5 w-3.5" /> رفض</Button>
              </div>
            </div>
            {r.kind === "goods" ? (
              <ul className="mt-2 list-disc pr-5 text-sm text-muted-foreground">
                {(r.items ?? []).map((i) => <li key={i.product_id}>{i.product_name ?? "صنف"} × {i.quantity}</li>)}
              </ul>
            ) : <div className="mt-2 text-lg font-bold">{formatEGP(Number(r.amount))}</div>}
          </div>
        );
      })}
      <Dialog open={!!rej} onOpenChange={(v) => !busy && !v && setRej(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>رفض الطلب {rej?.request_number}</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">{rej ? requestSummary(rej, formatEGP) : ""}</p>
          <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="سبب الرفض (يصل لصاحب الطلب)" data-testid="br-reject-note" />
          <CancelReasonChips value={note} onChange={setNote} kind="reject" />
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setRej(null)} disabled={busy}>رجوع</Button>
            <Button variant="destructive" onClick={reject} disabled={busy} data-testid="br-reject-confirm">رفض الطلب</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const ENTITY: Record<string, string> = { invoice: "فاتورة بيع", shipment: "فاتورة شراء", return: "مرتجع بيع", sale_return: "مرتجع بيع",
  purchase_return: "مرتجع شراء", voucher: "سند", contact: "حساب", payment_void: "إلغاء دفعة", treasury_transfer: "تحويل أموال", stock_transfer: "نقل بضاعة" };

/** «الصادر»: everything he sent that waits (and what was decided in the last 30 days) */
export function OutboxSection({ branchId, branches }: { branchId?: string | null; branches: { id: string; name: string }[] }) {
  const { user, tenantId } = useAuth();
  const [items, setItems] = useState<OutItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [show, setShow] = useState<"pending" | "all">("pending");
  const load = useCallback(async () => {
    if (!user || !tenantId) return;
    const since = new Date(Date.now() - 30 * 86400000).toISOString();
    const br = (q: any, col = "branch_id") => (branchId ? q.eq(col, branchId) : q);
    const [a, d, adv, bc, st, mt, brq] = await Promise.all([
      br(supabase.from("approval_requests" as any).select("id, entity_type, entity_label, action, status, admin_note, created_at, branch_id").eq("tenant_id", tenantId).eq("requested_by", user.id).or(`status.eq.pending,created_at.gte.${since}`)),
      br(supabase.from("discount_approval_requests" as any).select("id, product_name, requested_price, quantity, status, admin_note, created_at, branch_id").eq("tenant_id", tenantId).eq("cashier_id", user.id).or(`status.eq.pending,created_at.gte.${since}`)),
      br(supabase.from("advance_requests" as any).select("id, amount, status, rejection_reason, created_at, branch_id").eq("tenant_id", tenantId).eq("requested_by", user.id).or(`status.in.(pending_branch_manager,pending_admin,approved_pending_funds),created_at.gte.${since}`)),
      br((supabase.from("below_cost_requests" as any) as any).select("id, request_number, total_loss, status, decision_note, created_at, branch_id").eq("tenant_id", tenantId).eq("cashier_id", user.id).or(`status.eq.pending,created_at.gte.${since}`)),
      br(supabase.from("stock_transfers").select("id, group_id, to_branch_id, from_branch_id, quantity, status, rejection_reason, created_at, products(name)").eq("transferred_by", user.id).or(`status.eq.pending,created_at.gte.${since}`), "from_branch_id"),
      br(supabase.from("treasury_transfers").select("id, to_branch_id, from_branch_id, amount, approval_status, cancelled_at, rejected_at, acknowledged_at, rejection_reason, created_at").eq("transferred_by", user.id).gte("created_at", since), "from_branch_id"),
      br((supabase.from("branch_requests" as any) as any).select("*").eq("requested_by", user.id).or(`status.eq.pending,created_at.gte.${since}`), "to_branch_id"),
    ]);
    const out: OutItem[] = [];
    for (const r of (a.data ?? []) as any[]) out.push({ kind: "طلب " + (r.action === "delete" ? "إلغاء" : "تعديل"), id: r.id, label: `${ENTITY[r.entity_type] ?? r.entity_type} ${r.entity_label ?? ""}`, branch: r.branch_id, at: r.created_at, status: outStatus("approval", r), note: r.admin_note });
    for (const r of (d.data ?? []) as any[]) out.push({ kind: "طلب خصم", id: r.id, label: `${r.product_name ?? "صنف"} × ${r.quantity} بسعر ${formatEGP(Number(r.requested_price))}`, branch: r.branch_id, at: r.created_at, status: outStatus("discount", r), note: r.admin_note });
    for (const r of (adv.data ?? []) as any[]) out.push({ kind: "طلب سلفة", id: r.id, label: formatEGP(Number(r.amount)), branch: r.branch_id, at: r.created_at, status: outStatus("advance", r), note: r.rejection_reason });
    for (const r of (bc.data ?? []) as any[]) out.push({ kind: "بيع بأقل من التكلفة", id: r.id, label: `${r.request_number ?? ""} — خسارة ${formatEGP(Number(r.total_loss))}`, branch: r.branch_id, at: r.created_at, status: outStatus("below_cost", r), note: r.decision_note });
    const sg = new Map<string, any[]>();
    for (const r of (st.data ?? []) as any[]) { const k = r.group_id ?? r.id; sg.set(k, [...(sg.get(k) ?? []), r]); }
    for (const [k, rs] of sg) {
      const st0 = rs.some((x) => x.status === "pending") ? "pending" : rs.every((x) => x.status === "rejected") ? "rejected" : "confirmed";
      out.push({ kind: "نقل بضاعة", id: k, label: `إلى ${branchName(branches, rs[0].to_branch_id)} — ${rs.map((x) => `${x.products?.name ?? "صنف"} × ${x.quantity}`).slice(0, 3).join("، ")}${rs.length > 3 ? "…" : ""}`, branch: rs[0].from_branch_id, at: rs[0].created_at, status: outStatus("stock", { status: st0 }), note: rs.find((x) => x.rejection_reason)?.rejection_reason });
    }
    for (const r of (mt.data ?? []) as any[]) out.push({ kind: "تحويل أموال", id: r.id, label: `${formatEGP(Number(r.amount))} إلى ${branchName(branches, r.to_branch_id)}`, branch: r.from_branch_id, at: r.created_at, status: outStatus("money", r), note: r.rejection_reason });
    for (const r of (brq.data ?? []) as BranchRequest[]) out.push({ kind: BR_KIND_LABEL[r.kind], id: r.id,
      label: `${r.request_number} من ${branchName(branches, r.from_branch_id)} — ${requestSummary(r, formatEGP)}`, branch: r.to_branch_id, at: r.created_at,
      status: brOutStatus(r.status), statusText: BR_STATUS_LABEL[r.status], note: r.decision_note ?? r.reason, cancelRequestId: r.status === "pending" ? r.id : undefined });
    out.sort((x, y) => (x.status === "pending" ? 0 : 1) - (y.status === "pending" ? 0 : 1) || y.at.localeCompare(x.at));
    setItems(out);
    setLoading(false);
  }, [user, tenantId, branchId, branches]);
  useEffect(() => { load(); }, [load]);
  useRealtimeRefresh(["approval_requests", "discount_approval_requests", "advance_requests", "below_cost_requests", "stock_transfers", "treasury_transfers", "branch_requests"], load);
  const cancelRequest = async (id: string) => {
    const { error } = await supabase.rpc("cancel_branch_request" as any, { p_id: id } as any);
    if (error) return toast.error(rpcErrorText(error));
    toast.success("تم إلغاء الطلب");
    load();
  };

  const shown = show === "pending" ? items.filter((i) => i.status === "pending") : items;
  const tone = (s: OutItem["status"]) => (s === "pending" ? "bg-warning/10 text-warning" : s === "approved" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive");
  return (
    <div className="space-y-3" data-testid="inbox-out">
      <div className="flex gap-2">
        <Button size="sm" variant={show === "pending" ? "default" : "outline"} onClick={() => setShow("pending")}>بانتظار الرد ({items.filter((i) => i.status === "pending").length})</Button>
        <Button size="sm" variant={show === "all" ? "default" : "outline"} onClick={() => setShow("all")}>الكل (آخر 30 يومًا)</Button>
      </div>
      {loading ? <Empty text="جاري التحميل…" /> : !shown.length ? <Empty text="لا توجد طلبات أرسلتها بانتظار الرد" /> : shown.map((i) => (
        <div key={i.kind + i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-3" data-testid="inbox-out-row">
          <div className="space-y-1">
            <div className="text-sm"><Badge variant="outline" className="ml-2">{i.kind}</Badge><span className="font-semibold">{i.label}</span></div>
            <div className="text-xs text-muted-foreground">{branchName(branches, i.branch)} — {formatDateTime(i.at)}{i.note ? ` — ${i.note}` : ""}</div>
          </div>
          <div className="flex items-center gap-2">
            {i.cancelRequestId && <Button size="sm" variant="ghost" className="h-7 text-destructive" onClick={() => cancelRequest(i.cancelRequestId!)} data-testid="br-cancel">إلغاء الطلب</Button>}
            <span className={`rounded px-2 py-1 text-xs ${tone(i.status)}`}>{i.statusText ?? OUT_STATUS_LABEL[i.status]}</span>
          </div>
        </div>
      ))}
      {!loading && <p className="text-xs text-muted-foreground"><ExternalLink className="ml-1 inline h-3 w-3" />يصلك القرار أيضًا في الإشعارات.</p>}
    </div>
  );
}
