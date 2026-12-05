// «حوالة بين حسابين» (migration 0333, owner 2026-12-05): «عميل لنا عنده فلوس حول لمورد له عندنا فلوس ومفيش حاجة اتاثرت من
// الاوعية ولا ليمت ولا اي حاجة غير الدفاتر» — every customer / supplier of the company is searchable, both directions.
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
import { toast } from "sonner";

interface Row {
  id: string; transfer_number: string; transfer_date: string; transfer_time: string | null; amount: number; status: string; notes: string | null;
  from_side: Side; to_side: Side; from_contact: { name: string } | null; to_contact: { name: string } | null;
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
  const [nets, setNets] = useState<{ from: number; to: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [why, setWhy] = useState("");

  const reset = () => {
    setFromId(null); setToId(null); setFrom(null); setTo(null); setAmount(""); setNotes(""); setNets(null);
    setDate(cairoTodayDay()); setTime(cairoNowTime());
  };
  const loadRows = async () => {
    const { data } = await supabase.from("contact_transfers" as any)
      .select("id, transfer_number, transfer_date, transfer_time, amount, status, notes, from_side, to_side, from_contact:contacts!contact_transfers_from_contact_id_fkey(name), to_contact:contacts!contact_transfers_to_contact_id_fkey(name)")
      .eq("branch_id", branchId).order("created_at", { ascending: false }).limit(20);
    setRows((data ?? []) as unknown as Row[]);
  };
  useEffect(() => { if (open) loadRows(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!fromId && !toId) { setNets(null); return; }
    let live = true;
    const ids = [fromId, toId].filter(Boolean) as string[];
    Promise.all([fetchSideBalances(ids, branchId), getContactsByIds(branchId, ids)]).then(([b, c]) => {
      if (!live) return;
      setNets({ from: fromId ? netOfSides(b.get(fromId)) : 0, to: toId ? netOfSides(b.get(toId)) : 0 });
      const f = c.find((x) => x.id === fromId) ?? null; const t = c.find((x) => x.id === toId) ?? null;
      setFrom(f); setTo(t);
      if (f) setFromSide(defaultSide(f.type, "from"));
      if (t) setToSide(defaultSide(t.type, "to"));
    }).catch(() => {});
    return () => { live = false; };
  }, [fromId, toId, branchId]);

  if (!allowed) return null;
  const amt = Number(amount) || 0;
  const effect = nets && amt > 0 ? transferEffect(nets.from, nets.to, amt) : null;

  const save = async () => {
    const tm = canTime ? time : "";
    const problem = transferProblem({ fromId, toId, amount, date, time: tm }, cairoTodayDay(), cairoNowTime());
    if (problem) return toast.error(problem);
    setSaving(true);
    const { data, error } = await supabase.rpc("create_contact_transfer" as any, {
      p_branch: branchId, p_from: fromId, p_from_side: fromSide, p_to: toId, p_to_side: toSide, p_amount: amt,
      p_date: date, p_time: tm && !(date === cairoTodayDay() && tm === cairoNowTime()) ? tm : null, p_notes: notes || null,
    });
    setSaving(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success(`تم حفظ الحوالة ${(data as any)?.transfer_number ?? ""}`);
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
        <DialogContent dir="rtl" className="max-w-2xl text-right">
          <DialogHeader><DialogTitle>حوالة بين حسابين</DialogTitle></DialogHeader>
          <p className="text-xs text-muted-foreground">عميل أو مورد حوّل مبلغاً لعميل أو مورد آخر مباشرة. يتغير رصيد الحسابين فقط — لا تتأثر الخزينة ولا المحافظ ولا حدود الإرسال ولا الربح.</p>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1.5" data-testid="ct-from">
              <Label>الحساب المُحوِّل</Label>
              <ContactLookup branchId={branchId} kind="any" value={fromId} onChange={(id) => setFromId(id || null)} placeholder="ابحث بالاسم أو التليفون" />
              {from && <SidePick type={from.type} value={fromSide} onChange={setFromSide} testId="ct-from-side" />}
              {nets && fromId && <div className="text-xs">رصيده الآن: <b className={netTone(nets.from)}>{netText(nets.from)}</b>
                {effect && <> ← بعد الحوالة: <b className={netTone(effect.fromAfter)} data-testid="ct-from-after">{netText(effect.fromAfter)}</b></>}</div>}
            </div>
            <div className="space-y-1.5" data-testid="ct-to">
              <Label>الحساب المستلِم</Label>
              <ContactLookup branchId={branchId} kind="any" value={toId} onChange={(id) => setToId(id || null)} placeholder="ابحث بالاسم أو التليفون" />
              {to && <SidePick type={to.type} value={toSide} onChange={setToSide} testId="ct-to-side" />}
              {nets && toId && <div className="text-xs">رصيده الآن: <b className={netTone(nets.to)}>{netText(nets.to)}</b>
                {effect && <> ← بعد الحوالة: <b className={netTone(effect.toAfter)} data-testid="ct-to-after">{netText(effect.toAfter)}</b></>}</div>}
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <div><Label>المبلغ</Label><Input type="number" inputMode="decimal" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} className="mt-1.5" data-testid="ct-amount" /></div>
            <div><Label>التاريخ</Label><Input type="date" value={date} max={cairoTodayDay()} disabled={!canBackdate} onChange={(e) => setDate(e.target.value)} className="mt-1.5" data-testid="ct-date" /></div>
            <div><Label>الساعة</Label><Input type="time" value={time} disabled={!canTime} onChange={(e) => setTime(e.target.value)} className="mt-1.5" data-testid="ct-time" /></div>
          </div>
          <div><Label>ملاحظات</Label><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-1.5" rows={2} /></div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>إغلاق</Button>
            <Button onClick={save} disabled={saving} data-testid="ct-save">{saving ? "جاري الحفظ..." : "حفظ الحوالة"}</Button>
          </DialogFooter>
          {rows.length > 0 && (
            <div className="mt-2 border-t pt-2" data-testid="ct-list">
              <div className="mb-1 text-sm font-bold">آخر الحوالات في الفرع</div>
              <div className="max-h-52 space-y-1 overflow-y-auto">
                {rows.map((r) => (
                  <div key={r.id} className={`flex flex-wrap items-center justify-between gap-2 rounded border px-2 py-1 text-xs ${r.status === "cancelled" ? "opacity-60 line-through" : ""}`}>
                    <span><b dir="ltr">{r.transfer_number}</b> · {r.transfer_date}{r.transfer_time ? ` ${r.transfer_time.slice(0, 5)}` : ""} · «{r.from_contact?.name}» ({sideWord(r.from_side)}) ← «{r.to_contact?.name}» ({sideWord(r.to_side)})</span>
                    <span className="flex items-center gap-2"><b className="tabular-nums">{formatEGP(r.amount)}</b>
                      {r.status === "active" ? <Button size="sm" variant="ghost" className="h-6 px-2 text-destructive" onClick={() => { setCancelId(cancelId === r.id ? null : r.id); setWhy(""); }}>إلغاء</Button> : <span>ملغاة</span>}</span>
                    {cancelId === r.id && (
                      <div className="flex w-full items-center gap-2">
                        <Input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="سبب الإلغاء" className="h-7 text-xs" data-testid="ct-cancel-why" />
                        <Button size="sm" variant="destructive" className="h-7" onClick={() => cancel(r)} data-testid="ct-cancel-confirm">تأكيد الإلغاء</Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
