import { cairoDayOf } from "@/lib/cairoDate";
import { LockedRecipientInput, useCurrentUserName } from "@/components/LockedRecipient";
import { useReview, useReviewBase } from "@/components/review/ReviewBeforeSave";
import { DateTimeBoxes } from "@/components/forms/DateTimeBoxes";
import { useCountDocLink } from "@/lib/countDocLink";
import { EffectBox, EffectLine, FormShell, ShellField } from "@/components/forms/FormShell";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { PermGate } from "@/components/ProtectedRoute";
import { UnifiedDocumentFilters, EMPTY_DOCUMENT_FILTERS, type DocumentFilters } from "@/components/documents/UnifiedDocumentFilters";
import { saveDocAnnotations } from "@/lib/docAnnotations";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { useParams, useSearchParams } from "react-router-dom";
import { ConditionalLayout } from "@/components/layout/ConditionalLayout";
import { PageHeader } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Calendar } from "@/components/ui/calendar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/fetchAll";
import { useAuth } from "@/contexts/AuthContext";
import { logAudit } from "@/lib/roles";
import { formatDateTime } from "@/lib/format";
import { searchMatch } from "@/lib/search";
import { matchProducts, similarCodes } from "@/lib/codeSuggest";
import { toast } from "sonner";
import { Plus, Check, X, ArrowLeftRight, Trash2, ChevronsUpDown, Inbox, Search, CalendarIcon, PackageCheck, AlertTriangle, Pencil } from "lucide-react";
import { AttachmentsDialogButton } from "@/components/AttachmentsDialogButton";
import { useAttachmentCounts } from "@/hooks/useAttachmentCounts";
import { confirmAlert } from "@/components/ConfirmDialog";
import { DataTable } from "@/components/DataTable";
import { MetricCardWithHint } from "@/components/MetricCardWithHint";
import { formatEGP } from "@/lib/format";
import { format as formatDateFns } from "date-fns";
import { cn } from "@/lib/utils";
import { BranchRequestButton } from "@/components/branchRequests/BranchRequestDialog";
import { prefillSend, requestSummary, type BranchRequest } from "@/lib/branchRequests";
import { rpcErrorText } from "@/lib/rpcError";
import { CancelStockTransferDialog, DecideStockEditDialog, StockTransferBadge, saveStockTransferEdit, stockSenderCanChange, stockTransferEditParts } from "@/components/transfers/StockTransferChangeDialogs";
import { Field, FieldTitle, ReadOnlyBox } from "@/components/forms/Field";
import { EditReasonField } from "@/components/forms/EditWindow";
import { useTransferGraceHours } from "@/components/treasury/MoneyTransferDialogs";
import { stockCanCancel, stockEditMode } from "@/lib/stockTransferEdit";

type Item = { product_id: string; quantity: string };
const cairoToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });

type TransferValue = { unit: number; sent: number; received: number; rejected: number };

export default function StockTransfers({ embedded }: { embedded?: boolean } = {}) {
  const { id: branchId } = useParams<{ id: string }>();
  const { user, profile, isAdmin, isOwner, canInBranch } = useAuth();
  const [transferDate, setTransferDate] = useState(cairoToday());
  const [branches, setBranches] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [outgoing, setOutgoing] = useState<any[]>([]);
  const [incoming, setIncoming] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [toBranch, setToBranch] = useState("");
  const [reason, setReason] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const __me = useCurrentUserName();
  useEffect(() => { if (true && __me && recipientName !== __me) setRecipientName(__me); }, [__me, recipientName]);
  const [transferNotes, setTransferNotes] = useState("");
  const [items, setItems] = useState<Item[]>([{ product_id: "", quantity: "" }]);
  const [recvQty, setRecvQty] = useState<Record<string, string>>({});
  // نافذة الاستلام / الرفض الموحدة
  const [recvOpen, setRecvOpen] = useState(false);
  const [recvRows, setRecvRows] = useState<any[]>([]);
  const [recvFrom, setRecvFrom] = useState<string>("");
  const [rejOpen, setRejOpen] = useState(false);
  const [rejRows, setRejRows] = useState<any[]>([]);
  const [rejGroup, setRejGroup] = useState<string | null>(null);
  const [rejFrom, setRejFrom] = useState<string>("");
  const [rejReason, setRejReason] = useState("");
  const [busy, setBusy] = useState(false);
  // 0285: the sender edits the quantity / cancels while it is not received; who may send / receive is per person per branch
  const [editRow, setEditRowState] = useState<any | null>(null);
  // owner 2026-12-12 «أي تعديل يفتح الشاشة الأصلية»: «تعديل» opens «طلب نقل بضاعة» filled with the saved transfer
  const [editReason, setEditReason] = useState("");
  const setEditRow = (r: any | null) => {
    setEditRowState(r); setEditReason("");
    if (r) {
      setToBranch(r.to_branch_id ?? ""); setReason(r.reason ?? ""); setTransferNotes(r.notes ?? "");
      setItems([{ product_id: r.product_id, quantity: String(r.quantity) }]);
      setTransferDate(cairoDayOf(r.transfer_date ?? r.created_at ?? "") || cairoToday());
      setRecipientName(r.recipient_name ?? r.created_by_name ?? "");
    } else resetForm();
  };
  const [cancelTarget, setCancelTarget] = useState<{ kind: "row" | "group"; id: string; label: string; received?: number | null; from?: string; to?: string } | null>(null);
  // 0362: edit requests waiting on a received goods transfer, by transfer id
  const [editReqs, setEditReqs] = useState<Record<string, any>>({});
  const [decideReq, setDecideReq] = useState<any | null>(null);
  const graceHours = useTransferGraceHours();
  const canSend = !!branchId && canInBranch("transfers.create", branchId);
  const canReceive = !!branchId && canInBranch("transfers.update", branchId);
  // 0330: an earlier day — owner / manager, or «تسجيل مستند بتاريخ قديم» opened by the owner in this branch
  const canTransferDate = isAdmin || (!!branchId && canInBranch("doc_backdate.create", branchId));
  const [selfBranchName, setSelfBranchName] = useState<string>("");
  const [allBranches, setAllBranches] = useState<any[]>([]);
  // فلاتر تبويب "ما تم استلامه بالفعل"
  // unified filter (2026-11-18): applied on «بحث» / Enter; q = the product, status = مستلم / مرفوض
  const [af, setAf] = useState<DocumentFilters>(EMPTY_DOCUMENT_FILTERS);
  const productQuery = af.q;
  const fromBranchFilter = af.fromBranch || "ALL";
  const toBranchFilter = af.toBranch || "ALL";
  const statusFilter = (af.status || "ALL") as "ALL" | "confirmed" | "rejected";
  const [hideTarget, setHideTarget] = useState<string | null>(null);
  const [hideBusy, setHideBusy] = useState(false);
  // Cairo days as text (the old Date objects never compared with the day text, so the period did nothing)
  const dateFrom = af.from, dateTo = af.to;
  // إخفاء بصري فقط — لا يمس قاعدة البيانات إطلاقاً
  const hiddenKey = `stock-transfers-hidden-${branchId ?? ""}`;
  const [hidden, setHidden] = useState<string[]>([]);
  useEffect(() => {
    try { setHidden(JSON.parse(localStorage.getItem(hiddenKey) ?? "[]")); } catch { setHidden([]); }
  }, [hiddenKey]);
  const dismissGroup = async (key: string, ids: string[]) => {
    if (!(await confirmAlert({
      title: "إخفاء هذه العملية من الشاشة النشطة؟",
      description: "الإخفاء بصري فقط — العملية ستبقى محفوظة بكل تفاصيلها في تبويب «ما تم استلامه بالفعل».",
      confirmLabel: "نعم، اخفيها", cancelLabel: "لا، اتركها", tone: "warning",
    }))) return;
    const next = Array.from(new Set([...hidden, key, ...ids]));
    setHidden(next);
    try { localStorage.setItem(hiddenKey, JSON.stringify(next)); } catch { /* ignore */ }
    toast.success("تم إخفاء العملية من الشاشة النشطة");
  };

  const [values, setValues] = useState<Record<string, TransferValue>>({});
  const load = async () => {
    if (!branchId) return;
    setLoading(true);
    const [b, allB, p, out, inc, self] = await Promise.all([
      supabase.from("branches").select("*").eq("is_active", true).eq("is_system", false).neq("id", branchId),
      supabase.from("branches").select("*").eq("is_active", true).eq("is_system", false),
      fetchAllRows<any>(() => supabase.from("products").select("*").eq("branch_id", branchId).order("name").order("id")).then((data) => ({ data })),
      fetchAllRows<any>(() => supabase.from("stock_transfers").select("*, to_branch:branches!to_branch_id(name), products(name, sku, brand, model, legacy_code, color, size, capacity, product_type, image)").eq("from_branch_id", branchId).order("created_at", { ascending: false }).order("id")).then((data) => ({ data })),
      fetchAllRows<any>(() => supabase.from("stock_transfers").select("*, from_branch:branches!from_branch_id(name), products(name, sku, brand, model, legacy_code, color, size, capacity, product_type, image)").eq("to_branch_id", branchId).order("created_at", { ascending: false }).order("id")).then((data) => ({ data })),
      supabase.from("branches").select("name").eq("id", branchId).maybeSingle(),
    ]);
    setBranches(b.data ?? []);
    setAllBranches(allB.data ?? []);
    setProducts(p.data ?? []);
    setOutgoing(out.data ?? []);
    setIncoming(inc.data ?? []);
    // value of every transfer at the sender's moving average (0080)
    const ids = [...(out.data ?? []), ...(inc.data ?? [])].map((t: any) => t.id);
    const vals: Record<string, TransferValue> = {};
    for (let i = 0; i < ids.length; i += 1000) {
      const { data } = await supabase.rpc("stock_transfer_values" as any, { p_ids: ids.slice(i, i + 1000) } as any);
      for (const v of (data ?? []) as any[]) vals[v.transfer_id] = { unit: Number(v.unit_cost) || 0, sent: Number(v.sent_value) || 0, received: Number(v.received_value) || 0, rejected: Number(v.rejected_value) || 0 };
    }
    setValues(vals);
    const recIds = [...(out.data ?? []), ...(inc.data ?? [])].filter((t: any) => t.status === "confirmed").map((t: any) => t.id);
    const reqs: Record<string, any> = {};
    for (let i = 0; i < recIds.length; i += 300) {
      const { data } = await (supabase.from("transfer_edit_requests" as any) as any).select("*").eq("status", "pending").in("stock_transfer_id", recIds.slice(i, i + 300));
      for (const q of (data ?? []) as any[]) reqs[q.stock_transfer_id] = q;
    }
    setEditReqs(reqs);
    setSelfBranchName((self.data as any)?.name ?? "فرعك");
    setLoading(false);
  };
  useEffect(() => { load(); }, [branchId]);
  useRealtimeRefresh(["stock_transfers"], load);

  const review = useReview(branchId);
  const reviewBase = useReviewBase(branchId);
  const resetForm = () => {
    setToBranch(""); setReason(""); setRecipientName(""); setTransferNotes(""); setItems([{ product_id: "", quantity: "" }]); setTransferDate(cairoToday());
    setFulfillReq(null);
  };

  const submit = async () => {
    if (!toBranch) return toast.error("اختر الفرع المستلم");
    const cleaned = items
      .map((i) => ({ product_id: i.product_id, quantity: Number(i.quantity) }))
      .filter((i) => i.product_id && i.quantity > 0);
    if (!cleaned.length) return toast.error("أضف صنف واحد على الأقل بكمية صحيحة");

    // validate per-product stock + duplicates
    const seen = new Set<string>();
    for (const it of cleaned) {
      if (seen.has(it.product_id)) return toast.error("لا يمكن تكرار نفس المنتج — اجمعه في صف واحد");
      seen.add(it.product_id);
      const prod = products.find((p) => p.id === it.product_id);
      if (!prod) return toast.error("منتج غير موجود");
      if (it.quantity > prod.quantity) return toast.error(`${prod.name}: المتاح ${prod.quantity} فقط`);
    }

    if (transferDate && transferDate > cairoToday()) return toast.error("لا يمكن تسجيل تحويل بتاريخ في المستقبل");
    // owner 2026-12-11: «راجع قبل التنفيذ»
    const toName = branches.find((b: any) => b.id === toBranch)?.name ?? "";
    const okReview = await review({
      title: `تحويل بضاعة إلى ${toName}`,
      rows: [...reviewBase(transferDate, ""),
        { label: "إلى فرع", value: toName },
        ...cleaned.map((it) => { const p = products.find((x) => x.id === it.product_id); return { label: `${p?.name ?? "—"}${p?.sku ? ` (${p.sku})` : ""}`, value: `${it.quantity} — عندك ${p?.quantity ?? "—"} ← ${(p?.quantity ?? 0) - it.quantity}` }; }),
        { label: "السبب", value: reason.trim() },
        { label: "المستلم", value: recipientName.trim() },
        { label: "ملاحظات", value: transferNotes.trim() }],
      amount: `${cleaned.length} صنف — ${cleaned.reduce((t, i) => t + i.quantity, 0)} قطعة`, amountLabel: "الإجمالي", day: transferDate,
      note: "تخرج من مخزنك الآن، ولا تدخل مخزن الفرع الآخر إلا عندما يؤكد الاستلام.",
    });
    if (!okReview) return;

    // التاريخ يُمرَّر مع التحويل نفسه: الرصيد التاريخي بيتحقق منه داخل نفس المعاملة
    // ولو الرصيد في اليوم المختار مش كافي التحويل بيترفض تمامًا (بدون تجاوز).
    const { data: groupId, error } = await supabase.rpc("transfer_stock_multi_atomic" as any, {
      p_from_branch: branchId!,
      p_to_branch: toBranch,
      p_items: cleaned as any,
      p_reason: reason || null,
      p_transfer_date: transferDate || null,
    });
    if (error) return toast.error(error.message);
    if (groupId && (recipientName.trim() || transferNotes.trim())) {
      try { await saveDocAnnotations("stock_transfer", groupId as string, recipientName, transferNotes); }
      catch (e: any) { toast.error("تعذر حفظ المستلم والملاحظات: " + (e?.message ?? "")); }
    }

    // 0321: a send opened from «طلبات من الفروع» closes that request (all → «تم التنفيذ», less / other → «تم تنفيذ جزء»)
    if (fulfillReq && groupId) {
      const { data: fr, error: fe } = await supabase.rpc("fulfill_branch_request" as any, { p_id: fulfillReq.id, p_stock_group: groupId } as any);
      if (fe) toast.error("تم الإرسال لكن لم يُربط بالطلب: " + rpcErrorText(fe));
      else toast.success((fr as any)?.status === "fulfilled" ? `تم تنفيذ الطلب ${fulfillReq.request_number} بالكامل` : `تم تنفيذ جزء من الطلب ${fulfillReq.request_number}`);
    }
    if (groupId) await countLink.link("transfer_out", groupId as string);
    const toBr = branches.find((b) => b.id === toBranch);
    const { data: waitRows } = await supabase.from("stock_transfers").select("id").eq("group_id", groupId as string).eq("status", "awaiting_approval" as any).limit(1);
    const waiting = (waitRows ?? []).length > 0;

    await logAudit({ userId: user!.id, userName: profile?.name ?? "", branchId, action: "CREATE", entity: "stock_transfer_group", entityId: groupId as string, details: { items: cleaned, to: toBranch } });
    const summary = cleaned.map((c) => {
      const p = products.find((x) => x.id === c.product_id);
      return `• ${p?.name ?? "—"} × ${c.quantity}`;
    }).join("\n");
    toast.success(waiting ? "قيمة التحويل فوق الحد — تم إرساله لصاحب الشركة يوافق أولاً" : `تم إرسال الطلب إلى ${toBr?.name ?? "الفرع"}`, {
      description: waiting ? `لا توجد بضاعة تم تحريكها حتى يوافق:\n${summary}` : `${cleaned.length} صنف بانتظار تأكيد الفرع المستلم:\n${summary}`,
      duration: 6000,
    });
    setOpen(false);
    resetForm();
    load();
  };

  // ===== نافذة الاستلام الموحدة =====
  // «صندوق الوارد» → «استلام» opens the receive window on that send (?receive=<group id or transfer id>)
  const [askParams, setAskParams] = useSearchParams();
  // 0321: «إرسال» on a «طلب من فرع» opens the send window filled with the request (he may change it — owner answer 3)
  const [fulfillReq, setFulfillReq] = useState<BranchRequest | null>(null);
  const askedFulfill = askParams.get("fulfill");
  useEffect(() => {
    if (!askedFulfill || loading || !canSend) return;
    const next = new URLSearchParams(askParams); next.delete("fulfill"); setAskParams(next, { replace: true });
    (async () => {
      const { data } = await (supabase.from("branch_requests" as any) as any).select("*").eq("id", askedFulfill).maybeSingle();
      const req = data as BranchRequest | null;
      if (!req || req.kind !== "goods") return toast.error("الطلب غير موجود");
      if (req.from_branch_id !== branchId) return toast.error("هذا الطلب على فرع آخر");
      if (req.status !== "pending") return toast.info(`تم الرد على الطلب ${req.request_number} من قبل`);
      const { lines, short } = prefillSend(req.items ?? [], (id) => products.find((p) => p.id === id)?.quantity);
      resetForm();
      setFulfillReq(req);
      setToBranch(req.to_branch_id);
      setItems(lines.length ? lines : [{ product_id: "", quantity: "" }]);
      setReason(`تنفيذ طلب ${req.request_number}${req.reason ? ` — ${req.reason}` : ""}`);
      setOpen(true);
      if (short.length) toast.warning("بعض الأصناف ليست عندك بالكمية المطلوبة", { description: short.map((x) => `${x.name}: المطلوب ${x.asked} — المتاح ${x.have}`).join("\n"), duration: 8000 });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askedFulfill, loading, canSend]);
  // 0353: opened from «مراجعة الفروقات» ⋮ «نقل بضاعة لفرع»: the send window with the item and the difference's quantity
  const countLink = useCountDocLink();
  const countOpened = useRef(false);
  useEffect(() => {
    if (!countLink.active || countOpened.current || loading || !canSend) return;
    if (!products.some((p) => p.id === countLink.productId)) return;
    countOpened.current = true;
    resetForm();
    setItems([{ product_id: countLink.productId!, quantity: String(countLink.qty || 1) }]);
    setReason("عجز في الجرد");
    setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countLink.active, loading, canSend, products]);
  const askedReceive = askParams.get("receive");
  useEffect(() => {
    if (!askedReceive || !canReceive || !incoming.length) return;
    const rows = incoming.filter((t: any) => (t.group_id === askedReceive || t.id === askedReceive) && t.status === "pending");
    if (rows.length) openReceive(rows, rows[0].from_branch_id);
    const next = new URLSearchParams(askParams); next.delete("receive"); setAskParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askedReceive, incoming, canReceive]);

  const openReceive = (rows: any[], fromBranchId: string) => {
    const pending = rows.filter((r) => r.status === "pending");
    if (!pending.length) return;
    setRecvQty(Object.fromEntries(pending.map((r) => [r.id, String(r.quantity)])));
    setRecvRows(pending);
    setRecvFrom(fromBranchId);
    setRecvOpen(true);
  };

  const submitReceive = async () => {
    for (const t of recvRows) {
      const received = Number(recvQty[t.id] ?? t.quantity);
      if (!Number.isFinite(received) || received < 0 || received > t.quantity) {
        return toast.error(`${t.products?.name ?? "صنف"}: الكمية المستلمة يجب أن تكون بين 0 و ${t.quantity}`);
      }
    }
    setBusy(true);
    let ok = 0, totalRecv = 0, totalRet = 0;
    const lines: string[] = [];
    for (const t of recvRows) {
      const received = Number(recvQty[t.id] ?? t.quantity);
      const { data, error } = await supabase.rpc("partial_confirm_transfer" as any, {
        p_transfer_id: t.id,
        p_received: received,
      });
      if (error) { toast.error(`${t.products?.name ?? "صنف"}: ${error.message}`); continue; }
      const res = (data ?? {}) as { received: number; returned: number; total: number };
      ok++; totalRecv += Number(res.received ?? 0); totalRet += Number(res.returned ?? 0);
      lines.push(`• ${t.products?.name ?? "—"}: مستلم ${res.received} / ${res.total}${res.returned > 0 ? ` — عاد ${res.returned} لمخزنك` : ""}`);
      await logAudit({ userId: user!.id, userName: profile?.name ?? "", branchId, action: "UPDATE", entity: "stock_transfer", entityId: t.id, details: { received: res.received, returned: res.returned } });
    }
    if (ok) {
      // 0285: the server notifies who may send / receive / be told, with who did what
      toast.success(`تم استلام ${ok} صنف — إجمالي ${totalRecv}${totalRet > 0 ? ` ورجع ${totalRet} لمخزن الفرع المرسل` : ""}`);
    }
    setBusy(false);
    setRecvOpen(false);
    setRecvRows([]);
    setRecvQty({});
    load();
  };

  // ===== نافذة الرفض المسبب =====
  const openReject = (rows: any[], fromBranchId: string, groupId: string | null) => {
    const pending = rows.filter((r) => r.status === "pending");
    if (!pending.length) return;
    setRejRows(pending);
    setRejFrom(fromBranchId);
    setRejGroup(pending.length > 1 ? groupId : null);
    setRejReason("");
    setRejOpen(true);
  };

  const submitReject = async () => {
    if (!rejReason.trim()) return toast.error("اكتب سبب الرفض أولاً");
    setBusy(true);
    let count = 0;
    if (rejGroup) {
      const { data, error } = await supabase.rpc("reject_transfer_group" as any, { p_group: rejGroup, p_reason: rejReason.trim() });
      if (error) { setBusy(false); return toast.error(error.message); }
      count = Number(data ?? 0);
    } else {
      for (const t of rejRows) {
        const { error } = await supabase.rpc("reject_transfer" as any, { p_transfer_id: t.id, p_reason: rejReason.trim() });
        if (error) { toast.error(`${t.products?.name ?? "صنف"}: ${error.message}`); continue; }
        count++;
      }
    }
    if (count) {
      const list = rejRows.map((r) => `• ${r.products?.name ?? "—"} × ${r.quantity}`).join("\n");
      await logAudit({ userId: user!.id, userName: profile?.name ?? "", branchId, action: "UPDATE", entity: "stock_transfer", entityId: rejRows[0]?.id, details: { rejected: count, reason: rejReason.trim() } });
      // 0285: the server notifies who may send / receive / be told, with who did what
      toast.info(`تم رفض ${count} صنف وإرجاع الكميات لمخزن الفرع المرسل`);
    }
    setBusy(false);
    setRejOpen(false);
    setRejRows([]);
    setRejReason("");
    load();
  };


  const confirmHide = async () => {
    if (!hideTarget || !branchId) return;
    setHideBusy(true);
    const { error } = await supabase.rpc("hide_rejected_transfer" as any, { _transfer_id: hideTarget, _branch_id: branchId });
    setHideBusy(false);
    if (error) { toast.error(error.message); return; }
    const id = hideTarget;
    const mark = (list: any[]) => list.map((t) => t.id === id ? { ...t, hidden_for_branches: [...(t.hidden_for_branches ?? []), branchId] } : t);
    setIncoming(mark); setOutgoing(mark);
    setHideTarget(null);
    toast.success("تم إخفاء التحويل المرفوض من الشاشة");
  };

  const statusBadge = (status: string) => <StockTransferBadge status={status} />;

  // Group incoming by group_id (or by id if no group) — pending only + not visually dismissed
  const incomingGroups = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const t of incoming) {
      if (t.status !== "pending" && t.status !== "awaiting_approval") continue;
      const key = t.group_id ?? `single-${t.id}`;
      if (hidden.includes(key) || hidden.includes(t.id)) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(t);
    }
    return Array.from(map.entries()).map(([key, rows]) => ({
      key, rows,
      groupId: rows[0].group_id as string | null,
      from_branch_id: rows[0].from_branch_id,
      from_name: rows[0].from_branch?.name,
      created_at: rows[0].created_at,
      reason: rows[0].reason,
      pendingCount: rows.filter((r) => r.status === "pending").length,
    }));
  }, [incoming, hidden]);

  const outgoingGroups = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const t of outgoing) {
      if (t.status !== "pending" && t.status !== "awaiting_approval") continue;
      const key = t.group_id ?? `single-${t.id}`;
      if (hidden.includes(key) || hidden.includes(t.id)) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(t);
    }
    return Array.from(map.entries()).map(([key, rows]) => ({
      key, rows,
      to_name: rows[0].to_branch?.name,
      groupId: rows[0].group_id as string | null,
      created_at: rows[0].created_at,
      reason: rows[0].reason,
    }));
  }, [outgoing, hidden]);

  // صفوف التحويل الواردة والصادرة موحّدة حتى تقرأ الكروت والجدول نفس حقول الفلاتر.
  const transferRows = useMemo(() => [
      ...incoming.map((t) => ({
        ...t,
        direction: "in" as const,
        from_name: t.from_branch?.name ?? "—",
        to_name: selfBranchName,
      })),
      ...outgoing.map((t) => ({
        ...t,
        direction: "out" as const,
        from_name: selfBranchName,
        to_name: t.to_branch?.name ?? "—",
      })),
    ], [incoming, outgoing, selfBranchName]);

  // الفلاتر المشتركة للكروت والجدول؛ الحالة تُطبّق على الجدول لاحقاً حتى تظل الكروت قابلة للمقارنة.
  const filteredTransferRows = useMemo(() => {
    return transferRows.filter((r) => {
      if (Array.isArray(r.hidden_for_branches) && r.hidden_for_branches.includes(branchId)) return false;
      if (fromBranchFilter && fromBranchFilter !== "ALL" && r.from_branch_id !== fromBranchFilter) return false;
      if (toBranchFilter && toBranchFilter !== "ALL" && r.to_branch_id !== toBranchFilter) return false;
      // operational day of the transfer (transfer_date), else when it was confirmed / created — Cairo days
      const day = r.transfer_date ?? (r.confirmed_at ?? r.created_at
        ? new Date(r.confirmed_at ?? r.created_at).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }) : null);
      if (day) {
        if (dateFrom && day < dateFrom) return false;
        if (dateTo && day > dateTo) return false;
      }
      if (productQuery.trim()) {
        const prod = r.products ?? {};
        if (!searchMatch(productQuery, prod.name, prod.sku, prod.brand, prod.model, prod.legacy_code)) {
          return false;
        }
      }
      return true;
    });
  }, [transferRows, branchId, productQuery, fromBranchFilter, toBranchFilter, dateFrom, dateTo]);

  const transferMetrics = useMemo(() => {
    // a confirmed transfer moved what was RECEIVED (partial confirm sends the rest back);
    // incoming and outgoing are separate figures (adding them together means nothing)
    const moved = (row: any) => Number(row.received_quantity ?? row.quantity) || 0;
    const summarize = (rows: any[], qty: (r: any) => number, val: (v: TransferValue) => number = (v) => v.sent) => ({
      count: rows.length,
      quantity: rows.reduce((sum, row) => sum + qty(row), 0),
      value: Math.round(rows.reduce((sum, row) => sum + (values[row.id] ? val(values[row.id]) : 0), 0) * 100) / 100,
    });
    const confirmed = filteredTransferRows.filter((row) => row.status === "confirmed");
    return {
      incoming: summarize(confirmed.filter((row) => row.to_branch_id === branchId), moved, (v) => v.received),
      outgoing: summarize(confirmed.filter((row) => row.from_branch_id === branchId), moved, (v) => v.received),
      pending: summarize(filteredTransferRows.filter((row) => row.status === "pending"), (r) => Number(r.quantity) || 0),
      rejected: summarize(filteredTransferRows.filter((row) => row.status === "rejected"), (r) => Number(r.quantity) || 0, (v) => v.rejected),
      all: summarize(filteredTransferRows, (r) => Number(r.quantity) || 0),
      accepted: summarize(confirmed, moved, (v) => v.received),
    };
  }, [filteredTransferRows, branchId, values]);

  // السجل التاريخي يعرض المكتمل والمرفوض فقط، مع تطبيق فلتر الحالة فوق نفس البيانات التي تغذي الكروت.
  const completedRows = useMemo(() => filteredTransferRows
    .filter((row) => ["confirmed", "rejected", "refused", "cancelled"].includes(row.status))
    .filter((row) => statusFilter === "ALL" || row.status === statusFilter)
    .sort((a, b) => String(b.confirmed_at ?? b.created_at).localeCompare(String(a.confirmed_at ?? a.created_at))),
  [filteredTransferRows, statusFilter]);

  const totalPendingIncoming = incomingGroups.reduce((s, g) => s + g.pendingCount, 0);


  const allIds = useMemo(() => [...incoming, ...outgoing].map((t: any) => t.id), [incoming, outgoing]);
  const attCounts = useAttachmentCounts("stock_transfer", allIds);

  return (
    <ConditionalLayout
      embedded={embedded}
      title="نقل المخزون بين الفروع"
      subtitle="إرسال واستقبال البضاعة بين الفروع"
      actions={<div className="flex flex-wrap gap-2">
        <BranchRequestButton kind="goods" branchId={branchId} />
        <PermGate perm="transfers.create" branch={branchId}><Button onClick={() => setOpen(true)} className="gap-2"><Plus className="w-4 h-4" /> طلب نقل جديد</Button></PermGate>
      </div>}
    >
      <Tabs defaultValue="incoming">
        <TabsList>
          <TabsTrigger value="incoming">واردة ({totalPendingIncoming})</TabsTrigger>
          <TabsTrigger value="outgoing">صادرة</TabsTrigger>
          <TabsTrigger value="done">ما تم استلامه بالفعل</TabsTrigger>
        </TabsList>

        <TabsContent value="incoming" className="mt-4 space-y-3">
          {loading && <p className="text-muted-foreground text-sm">جاري التحميل…</p>}
          {!loading && incomingGroups.length === 0 && <p className="text-muted-foreground text-sm">لا توجد طلبات واردة</p>}
          {incomingGroups.map((g) => (
            <div key={g.key} className="bg-surface border border-border rounded-lg p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <div className="font-bold">من: {g.from_name}</div>
                  <div className="text-xs text-muted-foreground">{formatDateTime(g.created_at)} • {g.rows.length} صنف</div>
                  {g.reason && <div className="text-xs text-muted-foreground mt-1">السبب: {g.reason}</div>}
                </div>
                <div className="flex gap-2 items-center">
                  {canReceive && g.groupId && g.pendingCount > 1 && (
                    <>
                      <Button size="sm" onClick={() => openReceive(g.rows, g.from_branch_id)} className="gap-1">
                        <Check className="w-3 h-3" /> استلام كل الأصناف ({g.pendingCount})
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => openReject(g.rows, g.from_branch_id, g.groupId)} className="gap-1 text-destructive">
                        <X className="w-3 h-3" /> رفض الكل
                      </Button>
                    </>
                  )}
                  <Button size="icon" variant="ghost" title="إخفاء من الشاشة النشطة"
                    onClick={() => dismissGroup(g.key, g.rows.map((r: any) => r.id))}
                    className="h-8 w-8 text-muted-foreground hover:text-destructive">
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </div>
              <div className="space-y-1">
                {g.rows.map((r: any) => (
                  <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 border-t border-border text-sm">
                    <div className="flex-1 min-w-[160px]">
                      {r.products?.name ?? "—"} <span className="text-muted-foreground">× {r.quantity}</span>
                      {r.status === "confirmed" && r.received_quantity !== null && r.received_quantity !== r.quantity && (
                        <span className="text-xs text-warning mr-2">(مستلم {r.received_quantity} / {r.quantity})</span>
                      )}
                    </div>
                    <div>{statusBadge(r.status)}</div>
                    <AttachmentsDialogButton recordType="stock_transfer" recordId={r.id} count={attCounts[r.id] ?? 0} />
                    {r.status === "pending" && canReceive && (
                      <div className="flex items-center gap-1">
                        <Button size="sm" onClick={() => openReceive([r], r.from_branch_id)} className="gap-1"><Check className="w-3 h-3" /> استلام</Button>
                        <Button size="sm" variant="outline" onClick={() => openReject([r], r.from_branch_id, null)} className="gap-1 text-destructive"><X className="w-3 h-3" /> رفض</Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

            </div>
          ))}
        </TabsContent>

        <TabsContent value="outgoing" className="mt-4 space-y-3">
          {loading && <p className="text-muted-foreground text-sm">جاري التحميل…</p>}
          {!loading && outgoingGroups.length === 0 && <p className="text-muted-foreground text-sm">لا توجد طلبات صادرة</p>}
          {outgoingGroups.map((g) => (
            <div key={g.key} className="bg-surface border border-border rounded-lg p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <div className="font-bold">إلى: {g.to_name}</div>
                  <div className="text-xs text-muted-foreground">{formatDateTime(g.created_at)} • {g.rows.length} صنف</div>
                  {g.reason && <div className="text-xs text-muted-foreground mt-1">السبب: {g.reason}</div>}
                </div>
                <div className="flex gap-2 items-center">
                  {canSend && g.rows.filter((r: any) => stockSenderCanChange(r.status)).length > 1 && g.groupId && (
                    <Button size="sm" variant="outline" className="text-destructive"
                      onClick={() => setCancelTarget({ kind: "group", id: g.groupId!, label: `التحويل كله لـ ${g.to_name ?? "الفرع"}` })}>
                      إلغاء التحويل كله
                    </Button>
                  )}
                  <Button size="icon" variant="ghost" title="إخفاء من الشاشة النشطة"
                    onClick={() => dismissGroup(g.key, g.rows.map((r: any) => r.id))}
                    className="h-8 w-8 text-muted-foreground hover:text-destructive">
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </div>
              <div className="space-y-1">
                {g.rows.map((r: any) => (
                  <div key={r.id} className="flex items-center justify-between gap-2 py-2 border-t border-border text-sm">
                    <div className="flex-1">
                      {r.products?.name ?? "—"} <span className="text-muted-foreground">× {r.quantity}</span>
                      {r.status === "confirmed" && r.received_quantity !== null && r.received_quantity !== r.quantity && (
                        <span className="text-xs text-warning mr-2">(مستلم {r.received_quantity} — عاد {r.quantity - r.received_quantity} لمخزنك)</span>
                      )}
                    </div>
                    <div>{statusBadge(r.status)}</div>
                    {canSend && stockSenderCanChange(r.status) && (
                      <div className="flex items-center gap-1">
                        <Button size="sm" variant="outline" onClick={() => setEditRow(r)} data-testid={`stock-edit-${r.id}`}>تعديل</Button>
                        <Button size="sm" variant="outline" className="text-destructive"
                          onClick={() => setCancelTarget({ kind: "row", id: r.id, label: `${r.products?.name ?? "الصنف"} × ${r.quantity}` })} data-testid={`stock-cancel-${r.id}`}>إلغاء</Button>
                      </div>
                    )}
                    <AttachmentsDialogButton recordType="stock_transfer" recordId={r.id} count={attCounts[r.id] ?? 0} />
                  </div>

                ))}
              </div>
            </div>
          ))}
        </TabsContent>

        <TabsContent value="done" className="mt-4 space-y-3">
          <UnifiedDocumentFilters
            title="تحويلات المخازن"
            noun="تحويل"
            shown={{ from: filteredTransferRows.length ? 1 : 0, to: filteredTransferRows.length, total: filteredTransferRows.length }}
            value={af}
            onChange={setAf}
            onReset={() => setAf(EMPTY_DOCUMENT_FILTERS)}
            hasAnyFilter={Object.values(af).some(Boolean)}
            searchLabel="بحث بالمنتج (الاسم، الكود، الموديل، الماركة)"
            searchPlaceholder="بحث بالاسم، الكود، الموديل، الماركة…"
            statusOptions={[{ value: "confirmed", label: "مستلم" }, { value: "rejected", label: "مرفوض" }, { value: "refused", label: "المالك رفضه" }, { value: "cancelled", label: "ملغى" }]}
            extraFields={(d, set) => (<>
              <UnifiedDocumentFilters.Field label="الفرع المرسل">
                <UnifiedDocumentFilters.Select value={d.fromBranch} options={allBranches.map((b: any) => ({ value: b.id, label: b.name }))} onChange={(v) => set({ fromBranch: v })} />
              </UnifiedDocumentFilters.Field>
              <UnifiedDocumentFilters.Field label="الفرع المستلم">
                <UnifiedDocumentFilters.Select value={d.toBranch} options={allBranches.map((b: any) => ({ value: b.id, label: b.name }))} onChange={(v) => set({ toBranch: v })} />
              </UnifiedDocumentFilters.Field>
            </>)}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5" aria-label="ملخص تحويلات المخازن">
            <MetricCardWithHint
              label="إجمالي قيمة التحويلات"
              value={transferMetrics.all.value}
              icon={<ArrowLeftRight />}
              tone="primary"
              footer={
                <div className="space-y-0.5">
                  <div className="tabular-nums">{transferMetrics.all.count.toLocaleString("en-US")} تحويل • {transferMetrics.all.quantity.toLocaleString("en-US")} وحدة</div>
                  <div className="flex justify-between gap-2"><span>تم قبول</span><b className="tabular-nums text-success">{formatEGP(transferMetrics.accepted.value)}</b></div>
                  <div className="flex justify-between gap-2"><span>تم رفض</span><b className="tabular-nums text-destructive">{formatEGP(transferMetrics.rejected.value)}</b></div>
                  <div className="flex justify-between gap-2"><span>معلق</span><b className="tabular-nums text-warning">{formatEGP(transferMetrics.pending.value)}</b></div>
                </div>
              }
              metricHint={{ meaning: "قيمة كل التحويلات المعروضة (الصادرة والواردة) بتكلفة الفرع المرسل وقت التحويل (متوسط التكلفة)، وهي مقسّمة إلى: ما تم قبوله، وما تم رفضه وعاد، وما زال معلّقاً.", source: "تحويلات المخزون المرتبطة بالفرع بعد فلاتر التاريخ والفروع، وقيمتها من متوسط تكلفة الصنف في الفرع المرسل.", formula: "Σ الكمية × متوسط تكلفة الصنف عند المرسل وقت التحويل" }}
            />
            {([
              { k: "incoming", label: "وارد للفرع (مستلم)", icon: <PackageCheck />, tone: "success", meaning: "الكميات التي استلمها الفرع فعلاً من فروع أخرى (التحويلات المؤكدة).", formula: "Σ الكمية المستلمة (received_quantity، وإلا الكمية المرسلة) للتحويلات المؤكدة الواردة" },
              { k: "outgoing", label: "صادر من الفرع (استلمه الطرف الآخر)", icon: <ArrowLeftRight />, tone: "primary", meaning: "الكميات التي خرجت من الفرع واستلمها الفرع المستلم (لو الاستلام جزئي الباقي عاد للفرع).", formula: "Σ الكمية المستلمة للتحويلات المؤكدة الصادرة" },
              { k: "pending", label: "معلقة (بانتظار الاستلام)", icon: <AlertTriangle />, tone: "warning", meaning: "تحويلات لم تُؤكَّد — خرجت الكمية من المرسل ولم تدخل إلى المستلم.", formula: "Σ الكمية المرسلة للتحويلات المعلقة" },
              { k: "rejected", label: "مرفوضة", icon: <AlertTriangle />, tone: "destructive", meaning: "تحويلات رفضها الفرع المستلم (الكمية عادت للمرسل).", formula: "Σ الكمية المرسلة للتحويلات المرفوضة" },
            ] as const).map((c) => {
              const m = (transferMetrics as any)[c.k] as { count: number; quantity: number; value: number };
              return (
                <MetricCardWithHint
                  key={c.k}
                  label={c.label}
                  value={m.quantity}
                  currency={false}
                  icon={c.icon}
                  tone={c.tone as any}
                  footer={<span className="tabular-nums">{m.count.toLocaleString("en-US")} حركة • {m.quantity.toLocaleString("en-US")} وحدة • {formatEGP(m.value)}</span>}
                  metricHint={{ meaning: c.meaning, source: "تحويلات المخزون المرتبطة بالفرع بعد فلاتر التاريخ (بتوقيت القاهرة) والفروع.", formula: c.formula }}
                />
              );
            })}
          </div>

          <DataTable
            loading={loading}
            empty="لا توجد عمليات مستلمة أو مرفوضة بعد"
            rows={completedRows}
            columns={[
              { key: "date", header: "تاريخ الاستلام / الرفض", align: "right", render: (r: any) => <span className="text-xs">{formatDateTime(r.confirmed_at ?? r.created_at)}</span> },
              { key: "from", header: "الفرع المرسل", align: "right", render: (r: any) => r.from_name ?? "—" },
              { key: "to", header: "الفرع المستلم", align: "right", render: (r: any) => r.to_name ?? "—" },
              {
                key: "dir", header: "الحركة", align: "center", render: (r: any) =>
                  r.direction === "in" ? (
                    <span className="px-2 py-0.5 rounded-md text-xs font-bold bg-success/15 text-success border border-success/30">وارد من {r.from_name}</span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-md text-xs font-bold bg-primary/15 text-primary border border-primary/30">صادر إلى {r.to_name}</span>
                  ),
              },
              {
                key: "item", header: "الصنف والكمية", align: "right", render: (r: any) => (
                  <div>
                    <div className="font-medium">{r.products?.name ?? "—"}</div>
                    <div className="text-xs text-muted-foreground">
                      {r.products?.sku ? `${r.products.sku} • ` : ""}
                      {r.status === "rejected"
                        ? `الكمية المرفوضة: ${r.quantity}`
                        : `الكمية المستلمة: ${r.received_quantity ?? r.quantity}${r.received_quantity != null && r.received_quantity !== r.quantity ? ` من ${r.quantity}` : ""}`}
                    </div>
                    {r.status === "rejected" && r.rejection_reason && (
                      <div className="text-xs text-destructive mt-1">سبب الرفض: {r.rejection_reason}</div>
                    )}
                  </div>
                ),
              },
              {
                key: "value", header: "القيمة (بالتكلفة)", align: "center", render: (r: any) => {
                  const v = values[r.id];
                  if (!v) return <span className="text-muted-foreground">—</span>;
                  return (
                    <div className="text-xs tabular-nums leading-5">
                      <div className="font-bold text-sm">{formatEGP(v.sent)}</div>
                      {r.status === "rejected"
                        ? <div className="text-destructive">تم رفض: {formatEGP(v.rejected)}</div>
                        : <div className="text-success">تم قبول: {formatEGP(v.received)}</div>}
                      {r.status === "confirmed" && v.sent - v.received > 0.01 && <div className="text-warning">عاد للمرسل: {formatEGP(v.sent - v.received)}</div>}
                      <div className="text-muted-foreground">الوحدة: {formatEGP(v.unit)}</div>
                    </div>
                  );
                },
              },
              {
                key: "status", header: "الحالة", align: "center", render: (r: any) =>
                  r.status === "rejected" ? (
                    <span className="inline-flex items-center gap-1.5">
                      {statusBadge(r.status)}
                      <button
                        type="button"
                        aria-label="إخفاء التحويل المرفوض"
                        title="إخفاء من الشاشة"
                        onClick={(e) => { e.stopPropagation(); e.preventDefault(); setHideTarget(r.id); }}
                        className="rounded-md p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  ) : (
                    statusBadge(r.status)
                  ),
              },
              {
                // 0362: a received line — the sender asks to edit within the grace, the owner edits / cancels; a waiting request is answered here
                key: "actions", header: "إجراءات", align: "center", render: (r: any) => {
                  if (r.status !== "confirmed") return null;
                  const er = editReqs[r.id];
                  if (er) return (
                    <div className="flex flex-wrap items-center justify-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <span className="text-xs px-2 py-1 rounded bg-warning/15 text-warning font-bold" data-testid={`stock-edit-pending-${r.id}`}>✏️ طلب تعديل ينتظر الرد</span>
                      {((r.to_branch_id === branchId && canReceive) || isOwner) && (
                        <Button size="sm" variant="outline" onClick={() => setDecideReq(er)} data-testid={`stock-edit-decide-${r.id}`}>رد على الطلب</Button>
                      )}
                    </div>
                  );
                  const sender = r.from_branch_id === branchId && canSend;
                  const mode = stockEditMode(r, { isOwner, graceHours });
                  const canEdit = (sender || isOwner) && (mode === "direct" || mode === "request");
                  const canCancel = isOwner && stockCanCancel(r, isOwner);
                  if (!canEdit && !canCancel) return null;
                  return (
                    <div className="flex items-center justify-center gap-1" onClick={(e) => e.stopPropagation()}>
                      {canEdit && <Button size="sm" variant="outline" onClick={() => setEditRow(r)} data-testid={`stock-edit-${r.id}`}>{mode === "request" ? "طلب تعديل" : "تعديل"}</Button>}
                      {canCancel && (
                        <Button size="sm" variant="outline" className="text-destructive" data-testid={`stock-cancel-${r.id}`}
                          onClick={() => setCancelTarget({ kind: "row", id: r.id, label: `${r.products?.name ?? "الصنف"} × ${r.received_quantity ?? r.quantity}`,
                            received: r.received_quantity ?? r.quantity, from: r.from_name, to: r.to_name })}>إلغاء</Button>
                      )}
                    </div>
                  );
                },
              },
            ]}
          />
        </TabsContent>
      </Tabs>

      <DecideStockEditDialog req={decideReq} row={decideReq ? [...outgoing, ...incoming].find((t: any) => t.id === decideReq.stock_transfer_id) ?? null : null}
        branches={allBranches} onClose={() => setDecideReq(null)} onDone={load} />
      <CancelStockTransferDialog target={cancelTarget} onClose={() => setCancelTarget(null)} onDone={load} />

      <Dialog open={!!hideTarget} onOpenChange={(v) => { if (!hideBusy && !v) setHideTarget(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>هل أنت متأكد من حذف هذا التحويل المرفوض من الشاشة؟</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">سيختفي من شاشة هذا الفرع فقط، وتبقى كل الكميات والسجلات محفوظة كما هي.</p>
          <div className="flex gap-2 justify-end">
            <Button variant="outline" onClick={() => setHideTarget(null)} disabled={hideBusy}>إلغاء</Button>
            <Button variant="destructive" onClick={confirmHide} disabled={hideBusy}>إخفاء</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* استلام / رفض البضاعة في نافذة واحدة (owner 2026-12-09): «تأكيد الاستلام» و«رفض» جنب بعض */}
      {(recvOpen || rejOpen) && (() => {
        const rejecting = rejOpen;
        const rows = rejecting ? rejRows : recvRows;
        const from = rejecting ? rejFrom : recvFrom;
        const sender = branches.find((b) => b.id === from)?.name ?? "الفرع المرسل";
        const groupOf = (rs: any[]) => (rs.length > 1 ? rs[0]?.group_id ?? null : null);
        const back = rows.reduce((t, r) => t + Math.max(0, Number(r.quantity) - (Number(recvQty[r.id] ?? r.quantity) || 0)), 0);
        const got = rows.reduce((t, r) => t + (rejecting ? 0 : Math.min(Number(r.quantity), Number(recvQty[r.id] ?? r.quantity) || 0)), 0);
        const close = () => { if (busy) return; setRecvOpen(false); setRejOpen(false); setRecvRows([]); setRecvQty({}); setRejRows([]); };
        return (
          <FormShell open onOpenChange={(v) => !v && close()} testId="receive-stock-dialog" busy={busy}
            icon={rejecting ? <X className="w-5 h-5" /> : <Check className="w-5 h-5" />} tone={rejecting ? "warning" : "success"}
            title={rejecting ? "رفض البضاعة" : "تأكيد استلام البضاعة"} subtitle={`من ${sender}`}
            description={rejecting ? "الكميات كلها تعود لمخزن الفرع المرسل." : "اكتب الكمية التي وصلت فعلاً لكل صنف. الناقص يعود تلقائياً لمخزن الفرع المرسل."}
            chips={[{ label: "الأصناف", value: rows.length }, { label: "الكمية المرسلة", value: rows.reduce((t, r) => t + Number(r.quantity), 0) }]}
            primaryLabel={rejecting ? "تأكيد الرفض" : "تأكيد الاستلام"} primaryTestId={rejecting ? "stock-reject-confirm" : "stock-receive-confirm"}
            problem={rejecting && !rejReason.trim() ? "اكتب سبب الرفض" : null}
            onPrimary={() => (rejecting ? (rejReason.trim() ? submitReject() : toast.error("اكتب سبب الرفض")) : submitReceive())}
            review={{ rows: [...rows.map((r: any) => { const got = rejecting ? 0 : Number(recvQty[r.id] ?? r.quantity); return { label: r.products?.name ?? "—", value: `أُرسل ${r.quantity} — ${rejecting ? "يعود كله للمرسل" : `وصل ${got}${Number(r.quantity) - got > 0 ? ` ويعود ${Number(r.quantity) - got} للمرسل` : ""}`}` }; }),
              rejecting && { label: "سبب الرفض", value: rejReason.trim() }] }}
            footerExtra={rejecting
              ? <Button variant="outline" disabled={busy} onClick={() => { setRejOpen(false); openReceive(rows, from); }} data-testid="stock-receive-back">رجوع للاستلام</Button>
              : <Button variant="outline" disabled={busy} className="text-destructive border-destructive/40" onClick={() => { setRecvOpen(false); openReject(rows, from, groupOf(rows)); }} data-testid="stock-reject"><X className="w-4 h-4 ml-1" /> رفض</Button>}>
            <div className="space-y-2">
              {rows.map((r) => {
                const entered = Number(recvQty[r.id] ?? r.quantity);
                const diff = Number(r.quantity) - (Number.isFinite(entered) ? entered : 0);
                return (
                  <div key={r.id} className="rounded-lg border p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-semibold">{r.products?.name ?? "—"}</div>
                      <div className="text-xs text-muted-foreground tabular-nums">المرسل: {r.quantity}</div>
                    </div>
                    {!rejecting && (
                      <div className="flex items-center gap-2">
                        <Label className="shrink-0">وصل فعلاً</Label>
                        <Input type="number" min={0} max={r.quantity} value={recvQty[r.id] ?? String(r.quantity)}
                          onChange={(e) => setRecvQty((m) => ({ ...m, [r.id]: e.target.value }))} className="w-28 h-9 font-bold" aria-label={`الكمية المستلمة — ${r.products?.name ?? ""}`} />
                        {diff > 0 && <span className="text-xs font-semibold text-warning">يعود {diff} للمرسل</span>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {rejecting && (
              <ShellField label="سبب الرفض" required hint="يصل للفرع المرسل في الإشعار.">
                <Textarea rows={3} value={rejReason} onChange={(e) => setRejReason(e.target.value)} placeholder="اكتب سبب الرفض…" data-testid="stock-reject-reason" />
                <div className="mt-2"><CancelReasonChips value={rejReason} onChange={setRejReason} kind="reject" /></div>
              </ShellField>
            )}
            <EffectBox>
              <EffectLine label="يدخل مخزنك" before={rejecting ? 0 : got} />
              {(rejecting || back > 0) && <EffectLine label="يعود للفرع المرسل" before={rejecting ? rows.reduce((t, r) => t + Number(r.quantity), 0) : back} warn />}
            </EffectBox>
          </FormShell>
        );
      })()}



      {(() => {
        const ed = editRow ? stockTransferEditParts(editRow, { qty: items[0]?.quantity ?? "", to: toBranch, note: reason },
          { isOwner, graceHours, branchName: (id) => allBranches.find((b) => b.id === id)?.name ?? "" }) : null;
        const editProblem = ed ? (ed.problem ?? (!editReason.trim() ? "اكتب سبب التعديل" : null)) : null;
        const fromId = editRow?.from_branch_id ?? branchId;
        const close = () => { if (editRow) setEditRow(null); else { setOpen(false); resetForm(); } };
        const saveEdit = async () => {
          if (!ed) return;
          if (editProblem) return toast.error(editProblem);
          if (await saveStockTransferEdit(ed.args, editReason)) { setEditRow(null); load(); }
        };
        const branchOpts = ed ? allBranches.filter((b) => b.id !== fromId) : branches;
        return (
      <Dialog open={open || !!editRow} onOpenChange={(v) => { if (!v) close(); }}>
        <DialogContent className="max-w-2xl w-[calc(100vw-2rem)] max-h-[90vh] overflow-y-auto" data-testid={ed ? "edit-stock-transfer" : "new-stock-transfer"}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {ed ? <><Pencil className="w-5 h-5" /> تعديل تحويل {editRow.products?.name ?? "الصنف"}</> : <><ArrowLeftRight className="w-5 h-5" /> طلب نقل بضاعة</>}
            </DialogTitle>
            {ed && <p className="text-sm text-muted-foreground" data-testid="edit-stock-desc">{ed.description} — الحالة: {ed.stateLabel}</p>}
          </DialogHeader>
          <div className="space-y-4 min-w-0">
            {!ed && fulfillReq && (
              <div className="rounded-md border border-primary/30 bg-primary/5 p-3 text-sm" data-testid="fulfill-banner">
                <div className="font-semibold">تنفيذ الطلب {fulfillReq.request_number}</div>
                <div className="text-muted-foreground">المطلوب: {requestSummary(fulfillReq, formatEGP)}</div>
                <div className="text-xs text-muted-foreground">يمكنك إرسال الكل أو جزء منه أو أصناف أخرى — ما ترسله هو ما يصل إليهم.</div>
              </div>
            )}
            <Field label="الفرع المستلم" required hint={ed && toBranch !== editRow.to_branch_id ? "فرع جديد — يستلمه من جديد" : undefined}>
              <select value={toBranch} onChange={(e) => setToBranch(e.target.value)} disabled={!ed && !!fulfillReq} data-testid="edit-stock-to"
                className="h-10 w-full bg-surface border border-border rounded-md px-3 text-sm">
                <option value="">— اختر —</option>
                {branchOpts.map((b: any) => <option key={b.id} value={b.id}>{b.name}{b.code ? ` (${b.code})` : ""}</option>)}
              </select>
            </Field>

            <div className="min-w-0">
              <div className="flex items-center justify-between mb-1.5 gap-2">
                <FieldTitle required>الأصناف</FieldTitle>
                {!ed && (
                  <Button type="button" size="sm" variant="outline" onClick={() => setItems([...items, { product_id: "", quantity: "" }])} className="gap-1 shrink-0">
                    <Plus className="w-3 h-3" /> إضافة صنف
                  </Button>
                )}
              </div>
              <div className="space-y-2">
                {items.map((it, idx) => {
                  const prod = products.find((p) => p.id === it.product_id);
                  return (
                    <div key={idx} className="flex gap-2 items-start min-w-0">
                      {ed ? (
                        <div className="min-w-0 flex-1"><ReadOnlyBox testId="edit-stock-product" title="الصنف لا يتغير من التعديل — ألغِ وأرسل صنفًا آخر">{editRow.products?.name ?? prod?.name ?? "الصنف"}</ReadOnlyBox></div>
                      ) : (
                        <ProductCombobox
                          products={products}
                          value={it.product_id}
                          excludeIds={items.map((x, i) => i !== idx ? x.product_id : "").filter(Boolean)}
                          onChange={(id) => {
                            const next = [...items]; next[idx] = { ...next[idx], product_id: id }; setItems(next);
                          }}
                        />
                      )}
                      <Input type="number" min={1} max={ed ? undefined : prod?.quantity} placeholder="الكمية" value={it.quantity} data-testid={ed ? "edit-stock-qty" : undefined}
                        onChange={(e) => { const next = [...items]; next[idx] = { ...next[idx], quantity: e.target.value }; setItems(next); }}
                        className="h-10 w-24 shrink-0 tabular-nums" />
                      {!ed && (
                        <Button type="button" size="icon" variant="ghost" onClick={() => {
                          const next = items.filter((_, i) => i !== idx);
                          setItems(next.length ? next : [{ product_id: "", quantity: "" }]);
                        }} className="text-destructive shrink-0">
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <Field label="السبب" hint={ed ? "يتغير من التعديل ويظهر للفرع الآخر" : undefined}>
              <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className="w-full" data-testid="edit-stock-note" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="المستلم"><LockedRecipientInput value={recipientName} className="w-full" /></Field>
              <Field label="تاريخ ووقت التحويل" hint={ed ? "يبقى يوم التحويل نفسه" : undefined}>
                <DateTimeBoxes date={transferDate} onDate={setTransferDate} max={cairoToday()} dateDisabled={!!ed || !canTransferDate} timeDisabled={!!ed} testId="stock-transfer-moment" />
              </Field>
            </div>
            <Field label="الملاحظات" hint={ed ? "لا تتغير من التعديل" : undefined}>
              <Textarea rows={2} value={transferNotes} onChange={(e) => setTransferNotes(e.target.value)} disabled={!!ed} className="w-full" />
            </Field>
            {ed && (<>
              <EffectBox testId="edit-stock-diff" note={ed.mode === "request" ? "لا يتغير شيء الآن — ينتظر موافقة الفرع المستلم أو المالك." : ed.effect ?? undefined}>
                {ed.diff.length ? ed.diff.map((d) => <EffectLine key={d.label} label={d.label} before={d.before} after={d.after} />)
                  : <div className="text-muted-foreground">غيّر أي خانة وستظهر هنا «قبل ← بعد».</div>}
              </EffectBox>
              <EditReasonField value={editReason} onChange={setEditReason} />
            </>)}
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={close}>إلغاء</Button>
            {ed
              ? <Button onClick={saveEdit} data-testid="edit-stock-save" disabled={!!editProblem && ed.diff.length === 0}>{ed.mode === "request" ? "إرسال طلب التعديل" : "حفظ التعديلات"}</Button>
              : <Button onClick={submit}>إرسال الطلب</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
        );
      })()}
    </ConditionalLayout>
  );
}

function ProductCombobox({
  products, value, onChange, excludeIds = [],
}: {
  products: any[];
  value: string;
  onChange: (id: string) => void;
  excludeIds?: string[];
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const selected = products.find((p) => p.id === value);
  const available = products.filter((p) => !excludeIds.includes(p.id));
  // 0143: the same search as the sale screen + codes one or two letters away («أكواد قريبة»)
  const hits = matchProducts(q, available);
  const near = similarCodes(q, available, new Set(hits.map((p) => p.id)));
  const item = (p: any, hint?: string) => (
    <CommandItem key={p.id} value={p.id} onSelect={() => { onChange(p.id); setOpen(false); setQ(""); }} className="group">
      <Check className={`w-4 h-4 ml-2 ${value === p.id ? "opacity-100" : "opacity-0"}`} />
      <div className="flex-1 flex items-center justify-between gap-2">
        <div>
          <div className="text-sm">{p.name}</div>
          <div className="text-xs text-muted-foreground">{p.sku}{p.legacy_code ? ` • ${p.legacy_code}` : ""}{hint ? ` — ${hint}` : ""}</div>
        </div>
        <span className="shrink-0 text-xs font-medium px-2 py-0.5 rounded-md bg-muted/80 text-foreground border border-border/50 group-data-[selected=true]:bg-white/20 group-data-[selected=true]:text-white group-data-[selected=true]:border-white/30">
          متاح: {p.quantity}
        </span>
      </div>
    </CommandItem>
  );
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="flex-1 min-w-0 justify-between font-normal"
        >
          <span className="truncate text-right">
            {selected ? `${selected.name} (متاح: ${selected.quantity})` : "— اختر منتج —"}
          </span>
          <ChevronsUpDown className="w-4 h-4 opacity-50 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="p-0 w-[min(420px,calc(100vw-2rem))]" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="بحث بالاسم أو الكود… (أي كلمة، بأي ترتيب)" value={q} onValueChange={setQ} />
          <CommandList>
            {hits.length === 0 && near.length === 0 && <CommandEmpty>لا توجد نتائج</CommandEmpty>}
            {hits.length > 0 && (
              <CommandGroup heading={q.trim() ? `النتائج (${hits.length})` : undefined}>
                {hits.map((p) => item(p))}
              </CommandGroup>
            )}
            {near.length > 0 && (
              <CommandGroup heading="أكواد قريبة مما كتبته">
                {near.map((n) => item(n.item, n.distance === 1 ? "فرق حرف" : "فرق حرفين"))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
