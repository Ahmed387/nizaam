// «حوالة بين حسابين» (migration 0333, owner 2026-12-05): «عميل لنا عنده فلوس حول لمورد له عندنا فلوس ومفيش حاجة اتاثرت من
// الاوعية ولا ليمت ولا اي حاجة غير الدفاتر» — every customer / supplier of the company is searchable, both directions.
// 0341 (owner «نفذ» 2026-12-09): the receiver may be in ANOTHER branch → a request the other branch approves / refuses
// (`contact_transfer.approve`), the owner's runs at once; dated the request day; the receipt sits on the hawala itself.
import { DateTimeBoxes } from "@/components/forms/DateTimeBoxes";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { useEffect, useState } from "react";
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
import { defaultSide, sidesOf, sideWord, transferEffect, transferProblem, type Side } from "@/lib/contactTransfer";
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

export function ContactTransferButton({ branchId, onDone }: { branchId: string; onDone?: () => void }) {
  const { isOwner, canInBranch, isAdmin, hasRole } = useAuth();
  const allowed = isOwner || canInBranch("contact_transfer.create", branchId);
  const canBackdate = isAdmin || hasRole("owner") || canInBranch("doc_backdate.create", branchId);
  const canTime = isAdmin || hasRole("owner") || canInBranch("doc_time.create", branchId);
  const [open, setOpen] = useState(false);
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
  const [files, setFiles] = useState<File[]>([]);
  const [methods, setMethods] = useState<PaymentMethodOption[]>([]);
  const [nets, setNets] = useState<{ from: number; to: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [why, setWhy] = useState("");
  // 0341: the receiver's branch (same branch = the old hawala)
  // two tabs (owner 2026-12-09): «في نفس الفرع» (opens first) / «مع فرع آخر»
  const [tab, setTab] = useState<"same" | "cross">("same");
  const [toBranch, setToBranch] = useState(branchId);
  const [allBranches, setAllBranches] = useState<{ id: string; name: string }[]>([]);
  const cross = tab === "cross";
  const others = allBranches.filter((b) => b.id !== branchId);
  const pickTab = (t: "same" | "cross") => {
    setTab(t); setToId(null); setTo(null);
    setToBranch(t === "same" ? branchId : (others[0]?.id ?? ""));
  };
  const branchName = (id: string | null) => allBranches.find((b) => b.id === id)?.name ?? "";

  const review = useReview(branchId);
  const reviewBase = useReviewBase(branchId);
  const reset = () => {
    setFromId(null); setToId(null); setFrom(null); setTo(null); setAmount(""); setNotes(""); setNets(null);
    setMethod(""); setFromAcc(""); setToAcc(""); setReference(""); setFiles([]);
    setDate(cairoTodayDay()); setTime(cairoNowTime()); setToBranch(branchId); setTab("same");
  };
  const loadRows = async () => {
    const { data } = await supabase.from("contact_transfers" as any)
      .select("id, transfer_number, transfer_date, transfer_time, amount, status, notes, from_side, to_side, branch_id, to_branch_id, approval_status, reject_reason, from_contact:contacts!contact_transfers_from_contact_id_fkey(name), to_contact:contacts!contact_transfers_to_contact_id_fkey(name)")
      .or(`branch_id.eq.${branchId},to_branch_id.eq.${branchId}`).order("created_at", { ascending: false }).limit(20);
    setRows((data ?? []) as unknown as Row[]);
  };
  useEffect(() => { if (open) loadRows(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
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
  useEffect(() => {
    if (!fromId && !toId) { setNets(null); return; }
    let live = true;
    const ids = [fromId, toId].filter(Boolean) as string[];
    Promise.all([fetchSideBalances(ids, branchId), getContactsByIds(branchId, ids), fetchSideBalances(ids, toBranch)]).then(([b, c, bt]) => {
      if (!live) return;
      setNets({ from: fromId ? netOfSides(b.get(fromId)) : 0, to: toId ? netOfSides(bt.get(toId)) : 0 });
      const f = c.find((x) => x.id === fromId) ?? null; const t = c.find((x) => x.id === toId) ?? null;
      setFrom(f); setTo(t);
      if (f) setFromSide(defaultSide(f.type, "from"));
      if (t) setToSide(defaultSide(t.type, "to"));
    }).catch(() => {});
    return () => { live = false; };
  }, [fromId, toId, branchId, toBranch]);

  if (!allowed) return null;
  const amt = Number(amount) || 0;
  const effect = nets && amt > 0 ? transferEffect(nets.from, nets.to, amt) : null;
  const tmNow = canTime ? time : "";
  const problem = cross && (!toBranch || toBranch === branchId) ? "اختر فرع الحساب المستلِم"
    : transferProblem({ fromId, toId, amount, date, time: tmNow, method }, cairoTodayDay(), cairoNowTime());
  const needsOk = cross && hawalaNeedsApproval(branchId, toBranch, isOwner);
  const ourName = branchName(branchId);

  const save = async () => {
    const tm = canTime ? time : "";
    const problem = transferProblem({ fromId, toId, amount, date, time: tm, method }, cairoTodayDay(), cairoNowTime());
    if (problem) return toast.error(problem);
    if (cross && (!toBranch || toBranch === branchId)) return toast.error("اختر فرع الحساب المستلِم");
    const ok = await review({
      title: "حوالة بين حسابين",
      rows: [...reviewBase(cross ? null : date, cross ? "" : tm),
        { label: "من حساب", value: `${from?.name ?? ""} (${fromSide === "customer" ? "عميل" : "مورد"})` },
        { label: "إلى حساب", value: `${to?.name ?? ""} (${toSide === "customer" ? "عميل" : "مورد"})${cross ? ` — فرع ${branchName(toBranch)}` : ""}` },
        { label: "طريقة الدفع", value: `${methods.find((m) => m.value === method)?.label ?? method}${fromAcc.trim() ? ` — من ${fromAcc.trim()}` : ""}${toAcc.trim() ? ` — إلى ${toAcc.trim()}` : ""}${reference.trim() ? ` — رقم العملية ${reference.trim()}` : ""}` },
        { label: "ملاحظات", value: notes.trim() },
        files.length > 0 && { label: "المرفقات", value: files.map((f) => f.name).join("، ") }],
      amount: amt,
      effects: effect && nets ? [
        { label: `حساب ${from?.name ?? ""}`, before: netTextR(nets.from), after: netTextR(effect.fromAfter) },
        { label: `حساب ${to?.name ?? ""}`, before: netTextR(nets.to), after: netTextR(effect.toAfter) },
      ] : [],
      note: needsOk ? "تُرسل للفرع الآخر — لا يتغير شيء حتى يوافق." : "الخزينة والمحافظ لا تتأثر — يتغير رصيد الحسابين فقط.",
    });
    if (!ok) return;
    setSaving(true);
    const common = {
      p_from: fromId, p_from_side: fromSide, p_to: toId, p_to_side: toSide, p_amount: amt,
      p_date: cross ? null : date, p_time: !cross && tm && !(date === cairoTodayDay() && tm === cairoNowTime()) ? tm : null, p_notes: notes || null,
      p_method: method, p_from_account: fromAcc.trim() || null, p_to_account: toAcc.trim() || null, p_reference: reference.trim() || null,
    };
    // one branch = the 0333 door as before; two branches = 0341's request
    const { data, error } = cross
      ? await supabase.rpc("create_contact_transfer_x" as any, { p_req_branch: branchId, p_from_branch: branchId, p_to_branch: toBranch, ...common } as any)
      : await supabase.rpc("create_contact_transfer" as any, { p_branch: branchId, ...common } as any);
    if (error) { setSaving(false); return toast.error(rpcErrorText(error)); }
    const res = (data as any) ?? {};
    toast.success(res.approval_status === "pending"
      ? `تم إرسال طلب الحوالة ${res.transfer_number ?? ""} — في انتظار موافقة «${branchName(toBranch)}»`
      : `تم حفظ الحوالة ${res.transfer_number ?? ""}`);
    if (files.length) {
      const { data: auth } = await supabase.auth.getUser();
      // same branch: on both vouchers (each shows its 📎); between branches: on the hawala itself
      const targets: [any, string][] = cross
        ? (res.id ? [["contact_transfer", res.id]] : [])
        : ([res.from_voucher_id, res.to_voucher_id].filter(Boolean) as string[]).map((v) => ["voucher", v] as [any, string]);
      let n = 0;
      for (const [kind, id] of targets) for (const f of files) {
        try { await uploadRecordAttachment(kind, id, f, auth.user?.id ?? null); n += 1; } catch (e: any) { toast.error(`${f.name}: ${e?.message ?? "فشل الرفع"}`); }
      }
      if (n) toast.success("تم رفع الإيصال");
    }
    setSaving(false);
    reset(); loadRows(); onDone?.();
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
      <Button variant="outline" onClick={() => setOpen(true)} className="gap-1.5" data-testid="contact-transfer-open">
        <ArrowLeftRight className="h-4 w-4" /> حوالة بين حسابين
      </Button>
      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset(); }}>
        <DialogContent dir="rtl" className="max-w-2xl p-0 gap-0 overflow-hidden max-h-[92vh] flex flex-col text-right" data-testid="ct-dialog">
          <DialogHeader className="px-6 pt-6 pb-4 border-b bg-primary/5">
            <div className="flex items-start gap-3">
              <div className="shrink-0 rounded-full p-2.5 bg-primary/15 text-primary"><ArrowLeftRight className="w-5 h-5" /></div>
              <div className="min-w-0 text-right">
                <DialogTitle className="text-lg">حوالة بين حسابين</DialogTitle>
                <div className="text-sm font-semibold text-muted-foreground mt-0.5">{ourName}</div>
              </div>
            </div>
            <DialogDescription className="text-xs leading-5 mt-2 text-right">
              عميل أو مورد حوّل مبلغاً لعميل أو مورد آخر مباشرة. يتغير رصيد الحسابين فقط — لا تتأثر الخزينة ولا المحافظ ولا حدود الإرسال ولا الربح.
            </DialogDescription>
            <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl border bg-background p-1" role="tablist" aria-label="نوع الحوالة">
              {([["same", "في نفس الفرع"], ["cross", "مع فرع آخر"]] as const).map(([v, t]) => (
                <button key={v} type="button" role="tab" aria-selected={tab === v} onClick={() => pickTab(v)} data-testid={`ct-tab-${v}`}
                  className={`rounded-lg px-3 py-2 text-sm font-semibold transition ${tab === v ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-muted"}`}>{t}</button>
              ))}
            </div>
            {nets && (fromId || toId) && (
              <PartnerChips items={[
                ...(fromId && from ? [{ label: `رصيد «${from.name}»`, value: netText(nets.from) }] : []),
                ...(toId && to ? [{ label: `رصيد «${to.name}»`, value: netText(nets.to) }] : []),
              ]} />
            )}
          </DialogHeader>

          <div className="px-6 py-5 space-y-5 overflow-y-auto">
            {cross && (
              <section>
                <Label htmlFor="ct-to-branch" className="text-sm font-semibold">فرع الحساب المستلِم</Label>
                <select id="ct-to-branch" value={toBranch} onChange={(e) => { setToBranch(e.target.value); setToId(null); setTo(null); }}
                  className="mt-1.5 h-11 w-full rounded-md border bg-background px-3 text-sm" data-testid="ct-to-branch">
                  {others.length === 0 && <option value="">لا يوجد فرع آخر</option>}
                  {others.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
                <div className="mt-1 text-[11px] text-muted-foreground">
                  {needsOk ? "يصل طلب لهذا الفرع، ويُنفَّذ بعد موافقته أو يُرفض بسبب." : "تُنفَّذ فوراً لأنك صاحب الشركة."}
                </div>
              </section>
            )}

            <section className="grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5" data-testid="ct-from">
                <Label className="text-sm font-semibold">الحساب المُحوِّل <span className="font-normal text-xs text-muted-foreground">({ourName})</span></Label>
                <ContactLookup branchId={branchId} kind="any" value={fromId} onChange={(id) => setFromId(id || null)} placeholder="ابحث بالاسم أو التليفون" />
                {from && <SidePick type={from.type} value={fromSide} onChange={setFromSide} testId="ct-from-side" />}
                {nets && fromId && <div className="text-xs">رصيده الآن: <b className={netTone(nets.from)}>{netText(nets.from)}</b>
                  {effect && <> ← بعد الحوالة: <b className={netTone(effect.fromAfter)} data-testid="ct-from-after">{netText(effect.fromAfter)}</b></>}</div>}
              </div>
              <div className="space-y-1.5" data-testid="ct-to">
                <Label className="text-sm font-semibold">الحساب المستلِم{cross && toBranch && <span className="font-normal text-xs text-muted-foreground"> ({branchName(toBranch)})</span>}</Label>
                <ContactLookup key={toBranch || "none"} branchId={toBranch || branchId} kind="any" value={toId} onChange={(id) => setToId(id || null)} placeholder="ابحث بالاسم أو التليفون" />
                {to && <SidePick type={to.type} value={toSide} onChange={setToSide} testId="ct-to-side" />}
                {nets && toId && <div className="text-xs">رصيده الآن: <b className={netTone(nets.to)}>{netText(nets.to)}</b>
                  {effect && <> ← بعد الحوالة: <b className={netTone(effect.toAfter)} data-testid="ct-to-after">{netText(effect.toAfter)}</b></>}</div>}
              </div>
            </section>

            <section>
              <Label htmlFor="ct-amount" className="text-sm font-semibold">المبلغ</Label>
              <div className="relative mt-1.5">
                <Input id="ct-amount" type="number" inputMode="decimal" min={0} value={amount} onChange={(e) => setAmount(e.target.value)}
                  className="h-14 text-2xl font-bold tabular-nums pl-14" placeholder="0" data-testid="ct-amount" />
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">ج.م</span>
              </div>
              {amt > 0 && <div className="mt-1 text-xs text-muted-foreground tabular-nums">{formatEGP(amt)}</div>}
            </section>

            <section className="grid gap-4 md:grid-cols-2">
              <div className="md:col-span-2">
                <Label className="text-sm font-semibold">تم التحويل متى</Label>
                <DateTimeBoxes className="mt-1.5" date={date} onDate={setDate} time={time} onTime={setTime} dateDisabled={!canBackdate || cross} timeDisabled={!canTime || cross} testId="ct" />
                <div className="mt-0.5 text-[11px] text-muted-foreground">{cross ? "بين فرعين: تاريخ يوم الطلب" : canBackdate ? "اليوم الذي حوّل فيه فعلاً" : "تاريخ قديم يحتاج صلاحية من صاحب الشركة"}</div>
              </div>
            </section>

            <section data-testid="ct-pay">
              <Label htmlFor="ct-method" className="text-sm font-semibold">طريقة الدفع</Label>
              <select id="ct-method" value={method} onChange={(e) => setMethod(e.target.value)} className="mt-1.5 h-11 w-full rounded-md border bg-background px-3" data-testid="ct-method">
                <option value="">اختر…</option>
                {methods.map((m) => <option key={m.value} value={m.value}>{m.label.replace(/^[^\p{L}]+/u, "")}</option>)}
              </select>
              <div className="mt-1 text-[11px] text-muted-foreground">كيف دفع له فعلاً — بيانات للتسجيل فقط، لا تحرّك أي خزينة ولا حدود الأرقام.</div>
              <div className="mt-3 grid gap-3 md:grid-cols-3">
                <div><Label className="text-xs">من رقم / حساب <span className="text-muted-foreground">(اختياري)</span></Label><Input dir="ltr" className="mt-1 text-right" value={fromAcc} onChange={(e) => setFromAcc(e.target.value)} data-testid="ct-from-acc" /></div>
                <div><Label className="text-xs">إلى رقم / حساب <span className="text-muted-foreground">(اختياري)</span></Label><Input dir="ltr" className="mt-1 text-right" value={toAcc} onChange={(e) => setToAcc(e.target.value)} data-testid="ct-to-acc" /></div>
                <div><Label className="text-xs">رقم العملية <span className="text-muted-foreground">(اختياري)</span></Label><Input dir="ltr" className="mt-1 text-right" value={reference} onChange={(e) => setReference(e.target.value)} data-testid="ct-ref" /></div>
              </div>
            </section>

            <section>
              <Label htmlFor="ct-notes" className="text-sm font-semibold">ملاحظات</Label>
              <Textarea id="ct-notes" value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-1.5" rows={2} placeholder="مثلاً: حوّل له ثمن البضاعة من محفظته" />
            </section>

            <section data-testid="ct-proof">
              <div className="text-sm font-semibold">الإثبات <span className="font-normal text-muted-foreground text-xs">(صورة إيصال أو تحويل — اختياري)</span></div>
              <div className="mt-1.5"><PaymentProofInput files={files} onChange={setFiles} /></div>
            </section>

            {cross && (
              <div className="rounded-xl border border-primary/30 bg-primary/5 p-3 text-xs leading-5" data-testid="ct-cross-note">
                الحساب المستلِم في فرع «{branchName(toBranch)}»: {needsOk ? "يصل طلب لفرعه ويُنفَّذ بعد موافقته (أو يُرفض بسبب)." : "تُنفَّذ فوراً لأنك صاحب الشركة."}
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

            {rows.length > 0 && (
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
              {saving ? "جاري الحفظ..." : needsOk ? "إرسال الطلب" : "حفظ الحوالة"}
            </Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>رجوع</Button>
            {problem && (amount !== "" || fromId || toId) && <span className="text-xs text-muted-foreground mr-auto" data-testid="ct-problem">{problem}</span>}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
