// «حوالة بين حسابين» (migration 0333, owner 2026-12-05): «عميل لنا عنده فلوس حول لمورد له عندنا فلوس ومفيش حاجة اتاثرت من
// الاوعية ولا ليمت ولا اي حاجة غير الدفاتر» — every customer / supplier of the company is searchable, both directions.
// 0341 (owner «نفذ» 2026-12-09): the receiver may be in ANOTHER branch → a request the other branch approves / refuses
// (`contact_transfer.approve`), the owner's runs at once; dated the request day; the receipt sits on the hawala itself.
// ONE screen (owner «نفذ» 2026-12-13): no «في نفس الفرع / مع فرع آخر» tabs — each account gets its branch («في أنهي فرع؟» when he has
// a balance in several, else his one branch, confirmed by the person); two different branches = the 0341 request as before.
import { FieldTitle } from "@/components/forms/Field";
import { DateTimeBoxes } from "@/components/forms/DateTimeBoxes";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EffectRow, PartnerChips } from "@/components/partners/PartnerFormParts";
import { ContactLookup } from "@/components/ContactLookup";
import { getContactsByIds, type ContactLookupRow } from "@/lib/contactLookup";
import { fetchSideBalances } from "@/lib/ledger";
import { netOfSides, netText, netTone } from "@/lib/netBalance";
import { branchChoices, branchProblem, defaultSide, hawalaFeeAmounts, requestBranch, sidesOf, sideWord, transferEffect, transferProblem, type BranchChoice, type HawalaFeeBearer, type Side } from "@/lib/contactTransfer";
import { cairoTodayDay } from "@/lib/cairoDate";
import { cairoNowTime } from "@/lib/movementTime";
import { formatEGP } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import { useAuth } from "@/contexts/AuthContext";
import { confirmAlert } from "@/components/ConfirmDialog";
import { ArrowLeftRight } from "lucide-react";
import { PaymentProofInput } from "@/components/payments/PaymentProofInput";
import { loadAllPaymentMethods, choosable, type PaymentMethodOption } from "@/lib/paymentMethods";
import { uploadRecordAttachment } from "@/lib/attachmentUpload";
import { toast } from "sonner";
import { useReview, useReviewBase } from "@/components/review/ReviewBeforeSave";
import { netText as netTextR } from "@/lib/netBalance";
import { hawalaNeedsApproval } from "@/lib/internalBranches";

interface Row {
  id: string; transfer_number: string; transfer_date: string; transfer_time: string | null; amount: number; status: string; notes: string | null;
  from_side: Side; to_side: Side; from_contact: { name: string } | null; to_contact: { name: string } | null;
  branch_id: string; to_branch_id: string | null; approval_status: string | null; reject_reason: string | null;
}

function SidePick({ type, value, onChange, testId }: { type: string | null | undefined; value: Side; onChange: (s: Side) => void; testId: string }) {
  const sides = sidesOf(type);
  if (sides.length < 2) return <span className="text-xs text-muted-foreground">({sideWord(sides[0])})</span>;
  return (
    <div className="flex gap-1" data-testid={testId}>
      {sides.map((s) => (
        <button key={s} type="button" onClick={() => onChange(s)}
          className={`rounded-full border px-2.5 py-0.5 text-xs ${value === s ? "border-primary bg-primary text-primary-foreground" : "bg-background"}`}>
          حسابه ك{sideWord(s)}
        </button>
      ))}
    </div>
  );
}

function BranchPick({ choices, value, ok, onPick, onConfirm, testId }: { choices: BranchChoice[]; value: string | null; ok: boolean;
  onPick: (id: string) => void; onConfirm: () => void; testId: string }) {
  if (!choices.length) return null;
  if (choices.length === 1) {
    const b = choices[0];
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs" data-testid={testId}>
        <span>فرع الحساب: <b>{b.name}</b>{b.net ? <> — <span className={netTone(b.net)}>{netText(b.net)}</span></> : null}{b.net == null && <span className="text-muted-foreground"> — رصيده هناك غير ظاهر لك</span>}</span>
        {ok ? <span className="text-success font-semibold" data-testid={`${testId}-ok`}>✓ مؤكَّد</span>
          : <button type="button" onClick={onConfirm} className="rounded-full border border-primary px-2.5 py-0.5 font-semibold text-primary" data-testid={`${testId}-confirm`}>تأكيد الفرع</button>}
      </div>
    );
  }
  return (
    <div className="space-y-1" data-testid={testId}>
      <div className="text-xs font-semibold">في أنهي فرع؟</div>
      <div className="flex flex-wrap gap-1">
        {choices.map((b) => (
          <button key={b.id} type="button" onClick={() => onPick(b.id)} aria-pressed={value === b.id} data-testid={`${testId}-${b.id}`}
            className={`rounded-full border px-2.5 py-0.5 text-xs ${value === b.id ? "border-primary bg-primary text-primary-foreground" : "bg-background"}`}>
            {b.name} — {b.net == null ? "رصيده غير ظاهر لك" : netText(b.net)}
          </button>
        ))}
      </div>
    </div>
  );
}

// 0395 (owner 2026-12-16 «تعديل» للحوالة): editId opens the same screen filled with the saved hawala (no button of its own);
// the branches stay as saved, and saving goes through edit_contact_transfer with «سبب التعديل».
export function ContactTransferButton({ branchId, onDone, editId, onEditClose }: { branchId: string; onDone?: () => void;
  editId?: string | null; onEditClose?: () => void }) {
  const { isOwner, canInBranch, isAdmin, hasRole } = useAuth();
  const allowed = isOwner || canInBranch("contact_transfer.create", branchId);
  const canBackdate = isAdmin || hasRole("owner") || canInBranch("doc_backdate.create", branchId);
  const canTime = isAdmin || hasRole("owner") || canInBranch("doc_time.create", branchId);
  const [open, setOpenRaw] = useState(false);
  const setOpen = (o: boolean) => { setOpenRaw(o); if (!o && editId) onEditClose?.(); };
  const [editRow, setEditRow] = useState<any | null>(null);
  const [editWhy, setEditWhy] = useState("");
  const seed = useRef<{ from?: { side: Side; br: string }; to?: { side: Side; br: string } }>({});
  const [fromId, setFromId] = useState<string | null>(null);
  const [toId, setToId] = useState<string | null>(null);
  const [from, setFrom] = useState<ContactLookupRow | null>(null);
  const [to, setTo] = useState<ContactLookupRow | null>(null);
  const [fromSide, setFromSide] = useState<Side>("customer");
  const [toSide, setToSide] = useState<Side>("supplier");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(cairoTodayDay());
  const [time, setTime] = useState(cairoNowTime());
  const [notes, setNotes] = useState("");
  // how the payer really paid the receiver (owner 2026-12-05): the method is required, the numbers / operation optional,
  // the receipt goes on the transfer's two vouchers — information only, no till moves
  const [method, setMethod] = useState("");
  const [fromAcc, setFromAcc] = useState("");
  const [toAcc, setToAcc] = useState("");
  const [reference, setReference] = useState("");
  // 0394: the hawala's fee and who carries it (on a side = our income «عمولات تحويل», on us = our expense)
  const [feeBearer, setFeeBearer] = useState<HawalaFeeBearer>("none");
  const [feeAmt, setFeeAmt] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [methods, setMethods] = useState<PaymentMethodOption[]>([]);
  const [nets, setNets] = useState<{ from: number | null; to: number | null } | null>(null);
  const [saving, setSaving] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [why, setWhy] = useState("");
  // each account's branch (owner 2026-12-13): picked when he has a balance in several, else his one branch confirmed
  const [allBranches, setAllBranches] = useState<{ id: string; name: string }[]>([]);
  const [fromChoices, setFromChoices] = useState<BranchChoice[]>([]);
  const [toChoices, setToChoices] = useState<BranchChoice[]>([]);
  const [fromBr, setFromBr] = useState<string | null>(null);
  const [toBr, setToBr] = useState<string | null>(null);
  const [fromOk, setFromOk] = useState(false);
  const [toOk, setToOk] = useState(false);
  const cross = !!fromBr && !!toBr && fromBr !== toBr;
  // the request is made from our own branch (owner 2026-12-16 «في الفرع بتاعوا يعمل الحوالة … وينتظر موافقته»); only the owner from any
  const reqBranch = fromBr && toBr ? requestBranch(branchId, fromBr, toBr, isOwner) : null;
  const branchName = (id: string | null) => allBranches.find((b) => b.id === id)?.name ?? "";

  const review = useReview(branchId);
  const reviewBase = useReviewBase(branchId);
  const reset = () => {
    setFromId(null); setToId(null); setFrom(null); setTo(null); setAmount(""); setNotes(""); setNets(null);
    setMethod(""); setFromAcc(""); setToAcc(""); setReference(""); setFiles([]); setFeeBearer("none"); setFeeAmt("");
    setDate(cairoTodayDay()); setTime(cairoNowTime()); setEditRow(null); setEditWhy(""); seed.current = {};
    setFromChoices([]); setToChoices([]); setFromBr(null); setToBr(null); setFromOk(false); setToOk(false);
  };
  const loadRows = async () => {
    const { data } = await supabase.from("contact_transfers" as any)
      .select("id, transfer_number, transfer_date, transfer_time, amount, status, notes, from_side, to_side, branch_id, to_branch_id, approval_status, reject_reason, from_contact:contacts!contact_transfers_from_contact_id_fkey(name), to_contact:contacts!contact_transfers_to_contact_id_fkey(name)")
      .or(`branch_id.eq.${branchId},to_branch_id.eq.${branchId}`).order("created_at", { ascending: false }).limit(20);
    setRows((data ?? []) as unknown as Row[]);
  };
  useEffect(() => { if (open) loadRows(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!editId) return;
    setOpenRaw(true);
    (supabase.from("contact_transfers" as any) as any).select("*").eq("id", editId).maybeSingle().then(({ data: r }: any) => {
      if (!r) { toast.error("الحوالة غير موجودة"); setOpen(false); return; }
      const toBranch = r.to_branch_id ?? r.branch_id;
      seed.current = { from: { side: r.from_side, br: r.branch_id }, to: { side: r.to_side, br: toBranch } };
      setEditRow(r);
      setFromId(r.from_contact_id); setToId(r.to_contact_id); setAmount(String(Number(r.amount)));
      setDate(r.transfer_date); setTime(r.transfer_time ? String(r.transfer_time).slice(0, 5) : cairoNowTime()); setNotes(r.notes ?? "");
      setMethod(r.pay_method ?? ""); setFromAcc(r.pay_from_account ?? ""); setToAcc(r.pay_to_account ?? ""); setReference(r.pay_reference ?? "");
      setFeeBearer((r.fee_bearer ?? "none") as HawalaFeeBearer); setFeeAmt(Number(r.fee_amount) > 0 ? String(Number(r.fee_amount)) : "");
    });
  }, [editId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    supabase.from("branches").select("id, name, code, is_system").order("code").then(({ data }) =>
      setAllBranches(((data ?? []) as any[]).filter((b) => !b.is_system && b.code !== "PARTNER-CASH" && b.code !== "MAIN-TREASURY")));
  }, [open]);
  useEffect(() => { if (cross) setDate(cairoTodayDay()); }, [cross]);
  useEffect(() => {
    if (!open) return;
    loadAllPaymentMethods().then((m) => setMethods(m.filter((x) => choosable(x) && x.kind !== "virtual" && x.value !== "hawala"))).catch(() => setMethods([]));
  }, [open]);
  // the account's balance in every branch (0393: every branch where he reads OR his hawala key is open, like the owner);
  // a branch left out is one he may not see (net null). Before 0393 is applied: each branch read on its own, a refused one = null.
  const branchNets = async (id: string): Promise<{ id: string; name: string; net: number | null }[]> => {
    const { data, error } = await supabase.rpc("contact_transfer_branch_balances" as any, { p_contact: id } as any);
    if (!error) {
      const m = new Map(((data ?? []) as any[]).map((r) => [r.branch_id as string, r]));
      return allBranches.map((b) => ({ id: b.id, name: b.name, net: m.has(b.id) ? netOfSides(m.get(b.id)) : null }));
    }
    return Promise.all(allBranches.map((b) => fetchSideBalances([id], b.id)
      .then((m) => ({ id: b.id, name: b.name, net: netOfSides(m.get(id)) as number | null }), () => ({ id: b.id, name: b.name, net: null as number | null }))));
  };
  // each account's balance in every branch → its branch choices
  const loadChoices = async (id: string | null, which: "from" | "to") => {
    const setC = which === "from" ? setFromChoices : setToChoices, setB = which === "from" ? setFromBr : setToBr, setOk = which === "from" ? setFromOk : setToOk;
    setC([]); setB(null); setOk(false);
    if (!id || !allBranches.length) return;
    // a branch he may not read is refused by the server: it stays a choice with an unknown balance (net null) instead of failing all
    const [per, c] = await Promise.all([branchNets(id), getContactsByIds(branchId, [id])]);
    const row = c.find((x) => x.id === id) ?? null;
    if (which === "from") { setFrom(row); if (row) setFromSide(defaultSide(row.type, "from")); } else { setTo(row); if (row) setToSide(defaultSide(row.type, "to")); }
    const ch = branchChoices(per, (row as any)?.branch_id ?? branchId);
    setC(ch);
    if (ch.length === 1) setB(ch[0].id);
    // edit: the saved side and branch (the branches of a hawala do not change)
    const sd = seed.current[which];
    if (sd) { (which === "from" ? setFromSide : setToSide)(sd.side); setB(sd.br); setOk(true); }
  };
  useEffect(() => { loadChoices(fromId, "from").catch(() => {}); }, [fromId, allBranches]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadChoices(toId, "to").catch(() => {}); }, [toId, allBranches]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!fromId && !toId) { setNets(null); return; }
    const f = fromChoices.find((b) => b.id === fromBr), t = toChoices.find((b) => b.id === toBr);
    setNets({ from: f ? f.net : 0, to: t ? t.net : 0 });
  }, [fromId, toId, fromBr, toBr, fromChoices, toChoices]);

  if (!allowed && !editId) return null;
  const amt = Number(amount) || 0;
  const fee = feeBearer === "none" ? 0 : Math.max(Number(feeAmt) || 0, 0);
  const feeAm = hawalaFeeAmounts(amt, fee, feeBearer);
  const effect = !editRow && nets && amt > 0 && nets.from != null && nets.to != null ? transferEffect(nets.from, nets.to, feeAm.from, feeAm.to) : null;
  const tmNow = canTime ? time : "";
  const ourNameNow = allBranches.find((b) => b.id === branchId)?.name ?? "";
  const brProblem = branchProblem({ fromId, toId, fromBr, toBr, fromOk, toOk, current: branchId, currentName: ourNameNow, isOwner });
  const problem = transferProblem({ fromId, toId, amount, date, time: tmNow, method }, cairoTodayDay(), cairoNowTime()) ?? brProblem;
  const otherBr = cross ? (reqBranch === fromBr ? toBr! : fromBr!) : "";
  const needsOk = cross && !!reqBranch && hawalaNeedsApproval(reqBranch, otherBr, isOwner);
  const ourName = branchName(branchId);

  const save = async () => {
    const tm = canTime ? time : "";
    const problem = transferProblem({ fromId, toId, amount, date, time: tm, method }, cairoTodayDay(), cairoNowTime());
    if (problem) return toast.error(problem);
    if (brProblem || !fromBr || !toBr || !reqBranch) return toast.error(brProblem ?? "اختر فرع كل حساب");
    if (editRow && !editWhy.trim()) return toast.error("اكتب سبب التعديل");
    const ok = await review({
      title: editRow ? `تعديل الحوالة ${editRow.transfer_number}` : "حوالة بين حسابين",
      rows: [...reviewBase(cross ? null : date, cross ? "" : tm),
        { label: "من حساب", value: `${from?.name ?? ""} (${fromSide === "customer" ? "عميل" : "مورد"}) — فرع ${branchName(fromBr)}` },
        { label: "إلى حساب", value: `${to?.name ?? ""} (${toSide === "customer" ? "عميل" : "مورد"}) — فرع ${branchName(toBr)}` },
        { label: "طريقة الدفع", value: `${methods.find((m) => m.value === method)?.label ?? method}${fromAcc.trim() ? ` — من ${fromAcc.trim()}` : ""}${toAcc.trim() ? ` — إلى ${toAcc.trim()}` : ""}${reference.trim() ? ` — رقم العملية ${reference.trim()}` : ""}` },
        fee > 0 && { label: "العمولة", value: `${formatEGP(fee)} — ${feeBearer === "us" ? "علينا (مصروف)" : `على ${feeBearer === "payer" ? from?.name ?? "المحوِّل" : to?.name ?? "المستلم"} (إيراد لصالحنا)`}` },
        fee > 0 && { label: "يتسجل", value: `من ${from?.name ?? ""}: ${formatEGP(feeAm.from)} — على ${to?.name ?? ""}: ${formatEGP(feeAm.to)}` },
        { label: "ملاحظات", value: notes.trim() },
        files.length > 0 && { label: "المرفقات", value: files.map((f) => f.name).join("، ") },
        editRow && { label: "قبل", value: `${formatEGP(Number(editRow.amount))}${Number(editRow.fee_amount) > 0 ? ` — عمولة ${formatEGP(Number(editRow.fee_amount))}` : ""}` },
        editRow && { label: "سبب التعديل", value: editWhy.trim() }],
      amount: amt,
      effects: effect && nets ? [
        { label: `حساب ${from?.name ?? ""}`, before: netTextR(nets.from ?? 0), after: netTextR(effect.fromAfter) },
        { label: `حساب ${to?.name ?? ""}`, before: netTextR(nets.to ?? 0), after: netTextR(effect.toAfter) },
      ] : [],
      note: needsOk ? `تُرسل لفرع «${branchName(otherBr)}» — لا يتغير شيء حتى يوافق.` : "الخزينة والمحافظ لا تتأثر — يتغير رصيد الحسابين فقط.",
    });
    if (!ok) return;
    setSaving(true);
    const common = {
      p_from: fromId, p_from_side: fromSide, p_to: toId, p_to_side: toSide, p_amount: amt,
      p_date: cross ? null : date, p_time: !cross && tm && !(date === cairoTodayDay() && tm === cairoNowTime()) ? tm : null, p_notes: notes || null,
      p_method: method, p_from_account: fromAcc.trim() || null, p_to_account: toAcc.trim() || null, p_reference: reference.trim() || null,
      p_fee_amount: fee, p_fee_bearer: fee > 0 ? feeBearer : "none",
    };
    // one door: the same branch twice = the 0333 hawala in that branch; two branches = 0341's request
    // 0395: an edit keeps its number; between branches a non-owner's edit is a request to the other branch
    const { data, error } = editRow
      ? await supabase.rpc("edit_contact_transfer" as any, { p_id: editRow.id, p_req_branch: reqBranch, ...common,
          p_date: cross ? null : date, p_reason: editWhy.trim() } as any)
      : await supabase.rpc("create_contact_transfer_x" as any, { p_req_branch: reqBranch, p_from_branch: fromBr, p_to_branch: toBr, ...common } as any);
    if (error) { setSaving(false); return toast.error(rpcErrorText(error)); }
    const res = (data as any) ?? {};
    if (editRow) toast.success(res.approval_status === "pending" && cross && editRow.approval_status !== "pending"
      ? `تم إرسال طلب تعديل الحوالة ${editRow.transfer_number} — في انتظار موافقة «${branchName(otherBr)}»`
      : `تم تعديل الحوالة ${editRow.transfer_number}`);
    else toast.success(res.approval_status === "pending"
      ? `تم إرسال طلب الحوالة ${res.transfer_number ?? ""} — في انتظار موافقة «${branchName(otherBr)}»`
      : `تم حفظ الحوالة ${res.transfer_number ?? ""}`);
    if (files.length) {
      const { data: auth } = await supabase.auth.getUser();
      // same branch: on both vouchers (each shows its 📎); between branches: on the hawala itself
      const targets: [any, string][] = cross || editRow
        ? (res.id ? [["contact_transfer", res.id]] : [])
        : ([res.from_voucher_id, res.to_voucher_id].filter(Boolean) as string[]).map((v) => ["voucher", v] as [any, string]);
      let n = 0;
      for (const [kind, id] of targets) for (const f of files) {
        try { await uploadRecordAttachment(kind, id, f, auth.user?.id ?? null); n += 1; } catch (e: any) { toast.error(`${f.name}: ${e?.message ?? "فشل الرفع"}`); }
      }
      if (n) toast.success("تم رفع الإيصال");
    }
    setSaving(false);
    // owner 2026-12-13: a saved hawala / sent request closes the screen (an error keeps it open with what was typed)
    reset(); setOpen(false); onDone?.();
  };
  const cancel = async (r: Row) => {
    if (!why.trim()) return toast.error("اكتب سبب الإلغاء");
    const ok = await confirmAlert({ title: `إلغاء الحوالة ${r.transfer_number}`, description: `يعود رصيد «${r.from_contact?.name}» و«${r.to_contact?.name}» كما كان قبلها (${formatEGP(r.amount)}).`, tone: "warning" });
    if (!ok) return;
    const { error } = await supabase.rpc("cancel_contact_transfer" as any, { p_id: r.id, p_reason: why.trim() });
    if (error) return toast.error(rpcErrorText(error));
    toast.success("تم إلغاء الحوالة"); setCancelId(null); setWhy(""); loadRows(); onDone?.();
  };

  return (
    <>
      {!editId && (
        <Button variant="outline" onClick={() => setOpen(true)} className="gap-1.5" data-testid="contact-transfer-open">
          <ArrowLeftRight className="h-4 w-4" /> حوالة بين حسابين
        </Button>
      )}
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
        <DialogContent dir="rtl" className="max-w-2xl p-0 gap-0 overflow-hidden max-h-[92vh] flex flex-col text-right" data-testid="ct-dialog">
          <DialogHeader className="px-6 pt-6 pb-4 border-b bg-primary/5">
            <div className="flex items-start gap-3">
              <div className="shrink-0 rounded-full p-2.5 bg-primary/15 text-primary"><ArrowLeftRight className="w-5 h-5" /></div>
              <div className="min-w-0 text-right">
                <DialogTitle className="text-lg">{editRow ? `تعديل الحوالة ${editRow.transfer_number}` : "حوالة بين حسابين"}</DialogTitle>
                <div className="text-sm font-semibold text-muted-foreground mt-0.5">{ourName}</div>
              </div>
            </div>
            <DialogDescription className="text-xs leading-5 mt-2 text-right">
              عميل أو مورد حوّل مبلغاً لعميل أو مورد آخر مباشرة. يتغير رصيد الحسابين فقط — لا تتأثر الخزينة ولا المحافظ ولا حدود الإرسال ولا الربح.
            </DialogDescription>
            {nets && (fromId || toId) && (
              <PartnerChips items={[
                ...(fromId && from ? [{ label: `رصيد «${from.name}»`, value: nets.from == null ? "غير ظاهر لك" : netText(nets.from) }] : []),
                ...(toId && to ? [{ label: `رصيد «${to.name}»`, value: nets.to == null ? "غير ظاهر لك" : netText(nets.to) }] : []),
              ]} />
            )}
          </DialogHeader>

          <div className="px-6 py-5 space-y-5 overflow-y-auto">
            <section className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5" data-testid="ct-from">
                <FieldTitle>الحساب المُحوِّل</FieldTitle>
                <ContactLookup branchId={branchId} kind="any" value={fromId} onChange={(id) => setFromId(id || null)} placeholder="ابحث بالاسم أو التليفون" />
                {fromId && !editRow && <BranchPick choices={fromChoices} value={fromBr} ok={fromOk} onPick={(id) => { setFromBr(id); setFromOk(true); }} onConfirm={() => setFromOk(true)} testId="ct-from-branch" />}
                {from && <SidePick type={from.type} value={fromSide} onChange={setFromSide} testId="ct-from-side" />}
                {nets && fromId && nets.from != null && <div className="text-xs">رصيده الآن: <b className={netTone(nets.from)}>{netText(nets.from)}</b>
                  {effect && <> ← بعد الحوالة: <b className={netTone(effect.fromAfter)} data-testid="ct-from-after">{netText(effect.fromAfter)}</b></>}</div>}
              </div>
              <div className="space-y-1.5" data-testid="ct-to">
                <FieldTitle>الحساب المستلِم</FieldTitle>
                <ContactLookup branchId={branchId} kind="any" value={toId} onChange={(id) => setToId(id || null)} placeholder="ابحث بالاسم أو التليفون" />
                {toId && !editRow && <BranchPick choices={toChoices} value={toBr} ok={toOk} onPick={(id) => { setToBr(id); setToOk(true); }} onConfirm={() => setToOk(true)} testId="ct-to-branch" />}
                {to && <SidePick type={to.type} value={toSide} onChange={setToSide} testId="ct-to-side" />}
                {nets && toId && nets.to != null && <div className="text-xs">رصيده الآن: <b className={netTone(nets.to)}>{netText(nets.to)}</b>
                  {effect && <> ← بعد الحوالة: <b className={netTone(effect.toAfter)} data-testid="ct-to-after">{netText(effect.toAfter)}</b></>}</div>}
              </div>
            </section>

            <section>
              <Label htmlFor="ct-amount">المبلغ</Label>
              <div className="relative mt-1.5">
                <Input id="ct-amount" type="number" inputMode="decimal" min={0} value={amount} onChange={(e) => setAmount(e.target.value)}
                  className="h-14 text-2xl font-bold tabular-nums pl-14" placeholder="0" data-testid="ct-amount" />
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">ج.م</span>
              </div>
              {amt > 0 && <div className="mt-1 text-xs text-muted-foreground tabular-nums">{formatEGP(amt)}</div>}
            </section>

            <section className="grid gap-4 md:grid-cols-2">
              <div className="md:col-span-2">
                <DateTimeBoxes dateLabel="تاريخ التحويل" date={date} onDate={setDate} time={time} onTime={setTime} dateDisabled={!canBackdate || cross} timeDisabled={!canTime || cross} testId="ct" />
                <div className="mt-0.5 text-[11px] text-muted-foreground">{cross ? "بين فرعين: تاريخ يوم الطلب" : canBackdate ? "اليوم الذي حوّل فيه فعلاً" : "تاريخ قديم يحتاج صلاحية من صاحب الشركة"}</div>
              </div>
            </section>

            <section data-testid="ct-pay">
              <FieldTitle htmlFor="ct-method">طريقة الدفع</FieldTitle>
              <select id="ct-method" value={method} onChange={(e) => setMethod(e.target.value)} className="mt-1.5 h-11 w-full rounded-md border bg-background px-3" data-testid="ct-method">
                <option value="">اختر…</option>
                {methods.map((m) => <option key={m.value} value={m.value}>{m.label.replace(/^[^\p{L}]+/u, "")}</option>)}
              </select>
              <div className="mt-1 text-[11px] text-muted-foreground">كيف دفع له فعلاً — بيانات للتسجيل فقط، لا تحرّك أي خزينة ولا حدود الأرقام.</div>
              <div className="mt-3 grid gap-3 md:grid-cols-3">
                <div><FieldTitle>من رقم / حساب <span className="text-muted-foreground">(اختياري)</span></FieldTitle><Input dir="ltr" className="text-right" value={fromAcc} onChange={(e) => setFromAcc(e.target.value)} data-testid="ct-from-acc" /></div>
                <div><FieldTitle>إلى رقم / حساب <span className="text-muted-foreground">(اختياري)</span></FieldTitle><Input dir="ltr" className="text-right" value={toAcc} onChange={(e) => setToAcc(e.target.value)} data-testid="ct-to-acc" /></div>
                <div><FieldTitle>رقم العملية <span className="text-muted-foreground">(اختياري)</span></FieldTitle><Input dir="ltr" className="text-right" value={reference} onChange={(e) => setReference(e.target.value)} data-testid="ct-ref" /></div>
              </div>
              <div className="mt-3 rounded-md border border-warning/30 bg-warning/5 p-2.5 text-sm space-y-2" data-testid="ct-fee">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold">العمولة:</span>
                  {([["none", "لا يوجد"], ["payer", `على ${from?.name ?? "المحوِّل"}`], ["receiver", `على ${to?.name ?? "المستلم"}`], ["us", "علينا"]] as [HawalaFeeBearer, string][]).map(([k, l]) => (
                    <button key={k} type="button" aria-pressed={feeBearer === k} data-testid={`ct-fee-${k}`}
                      onClick={() => { setFeeBearer(k); if (k === "none") setFeeAmt(""); }}
                      className={`text-xs px-3 py-1.5 rounded-full border ${feeBearer === k ? "bg-primary text-primary-foreground border-primary" : "bg-background"}`}>{l}</button>
                  ))}
                  {feeBearer !== "none" && (
                    <Input type="number" min={0} step="0.01" className="h-8 w-28" value={feeAmt} placeholder="مثلاً 250" aria-label="مبلغ العمولة"
                      onChange={(e) => setFeeAmt(e.target.value)} data-testid="ct-fee-amount" />
                  )}
                </div>
                {fee > 0 && amt > 0 && (
                  <p className="text-xs leading-6 text-muted-foreground" data-testid="ct-fee-hint">
                    💡 يتسجل لـ{from?.name ?? "المحوِّل"} {formatEGP(feeAm.from)}، وعلى {to?.name ?? "المستلم"} {formatEGP(feeAm.to)}، و{formatEGP(fee)} {feeBearer === "us" ? "مصروف «عمولات تحويل» (خسارة)" : "إيراد «عمولات تحويل» تحت الوعاء (ربح)"} في فرع {ourName || "الحوالة"}.
                  </p>
                )}
              </div>
            </section>

            <section>
              <FieldTitle htmlFor="ct-notes">ملاحظات</FieldTitle>
              <Textarea id="ct-notes" value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-1.5" rows={2} placeholder="مثلاً: حوّل له ثمن البضاعة من محفظته" />
            </section>

            <section data-testid="ct-proof">
              <div className="text-sm font-semibold">الإثبات <span className="font-normal text-muted-foreground text-xs">(صورة إيصال أو تحويل — اختياري)</span></div>
              <div className="mt-1.5"><PaymentProofInput files={files} onChange={setFiles} /></div>
            </section>

            {cross && (
              <div className="rounded-xl border border-primary/30 bg-primary/5 p-3 text-xs leading-5" data-testid="ct-cross-note">
                الحسابان في فرعين مختلفين («{branchName(fromBr)}» و«{branchName(toBr)}»): {needsOk ? `يصل طلب لفرع «${branchName(otherBr)}» ويُنفَّذ بعد موافقته (أو يُرفض بسبب).` : "تُنفَّذ فوراً لأنك صاحب الشركة."}
                {" "}التاريخ = يوم الطلب. تظهر في «الفروع الداخلية»: فرعنا أخذ وفرعه أعطى.
              </div>
            )}

            {effect && from && to && (
              <section className="rounded-xl border bg-muted/40 p-4 space-y-2 text-sm" data-testid="ct-effect">
                <div className="font-semibold text-xs text-muted-foreground">ما سيحدث</div>
                <EffectRow label={`«${from.name}»`} before={netText(nets!.from)} after={netText(effect.fromAfter)} changed />
                <EffectRow label={`«${to.name}»`} before={netText(nets!.to)} after={netText(effect.toAfter)} changed />
                <div className="text-[11px] text-muted-foreground pt-1 border-t">لن تتغير الخزينة ولا المحافظ ولا الربح.</div>
              </section>
            )}

            {editRow && (
              <section data-testid="ct-edit-why">
                <FieldTitle htmlFor="ct-edit-why">سبب التعديل *</FieldTitle>
                <Textarea id="ct-edit-why" value={editWhy} onChange={(e) => setEditWhy(e.target.value)} className="mt-1.5" rows={2} />
              </section>
            )}

            {rows.length > 0 && !editRow && (
              <section className="border-t pt-4" data-testid="ct-list">
                <div className="mb-2 text-sm font-bold">آخر الحوالات في الفرع</div>
                <div className="max-h-52 space-y-1.5 overflow-y-auto">
                  {rows.map((r) => (
                    <div key={r.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs ${r.status === "cancelled" ? "opacity-60 line-through" : ""}`}>
                      <span><b dir="ltr">{r.transfer_number}</b> · {r.transfer_date}{r.transfer_time ? ` ${r.transfer_time.slice(0, 5)}` : ""} · «{r.from_contact?.name}» ({sideWord(r.from_side)}{r.to_branch_id && r.to_branch_id !== r.branch_id ? ` — ${branchName(r.branch_id)}` : ""}) ← «{r.to_contact?.name}» ({sideWord(r.to_side)}{r.to_branch_id && r.to_branch_id !== r.branch_id ? ` — ${branchName(r.to_branch_id)}` : ""})
                        {r.approval_status === "pending" && <b className="mr-1 text-warning"> · في انتظار الموافقة</b>}
                        {r.approval_status === "rejected" && r.reject_reason && <b className="mr-1 text-destructive"> · مرفوضة: {r.reject_reason}</b>}</span>
                      <span className="flex items-center gap-2"><b className="tabular-nums">{formatEGP(r.amount)}</b>
                        {r.status === "active" ? <Button size="sm" variant="ghost" className="h-6 px-2 text-destructive" onClick={() => { setCancelId(cancelId === r.id ? null : r.id); setWhy(""); }}>{r.approval_status === "pending" ? "سحب الطلب" : "إلغاء"}</Button> : <span>{r.approval_status === "rejected" ? "مرفوضة" : "ملغاة"}</span>}</span>
                      {cancelId === r.id && (
                        <div className="flex w-full flex-wrap items-center gap-2">
                          <CancelReasonChips value={why} onChange={setWhy} />
                          <Input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="سبب الإلغاء" className="h-7 text-xs" data-testid="ct-cancel-why" />
                          <Button size="sm" variant="destructive" className="h-7" onClick={() => cancel(r)} data-testid="ct-cancel-confirm">تأكيد الإلغاء</Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>

          <div className="flex items-center gap-2 border-t bg-background px-6 py-3">
            <Button onClick={save} disabled={saving} className={problem ? "opacity-60" : undefined} data-testid="ct-save">
              {saving ? "جاري الحفظ..." : editRow ? (needsOk && editRow.approval_status !== "pending" ? "إرسال طلب التعديل" : "حفظ التعديل") : needsOk ? "إرسال الطلب" : "حفظ الحوالة"}
            </Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>رجوع</Button>
            {problem && (amount !== "" || fromId || toId) && <span className="text-xs text-muted-foreground mr-auto" data-testid="ct-problem">{problem}</span>}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
