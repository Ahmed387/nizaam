import { useState } from "react";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { toast } from "sonner";
import { Ban, ExternalLink, MoreVertical, Pencil, PieChart, Printer } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { printPartnerMove } from "@/lib/partnerMovePrint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AttachmentsDialogButton } from "@/components/AttachmentsDialogButton";
import { formatEGP } from "@/lib/format";
import { cairoTodayDay } from "@/lib/cairoDate";
import { editKindOf, editPartnerCapitalMove, monthLabel, moveStatusText, suggestCountsFrom, TX_LABEL, type PartnerCards, type PartnerMovement } from "@/lib/partners";
import { CountsFromFields } from "./PartnerFormParts";
import { ExistingCapitalDialog } from "./ExistingCapitalDialog";

/**
 * 0288 (owner 2026-11-26): the actions of one partner movement — «تعديل» (existing capital: amount / بيتحسب من /
 * اتدفعت إمتى / notes; a till contribution / capital withdrawal: amount / day / notes — any day, reason required),
 * the proof files (📎, also on cancelled ones, read only) and «إلغاء» (handled by the caller).
 */
export function PartnerMoveActions({ m, cards, active, canWrite, onCancel, onChanged, menu }: {
  m: PartnerMovement; cards?: PartnerCards | null; active: PartnerCards[]; canWrite: boolean;
  onCancel?: (m: PartnerMovement) => void; onChanged: () => void;
  /** «حركات الشركاء» (owner 2026-11-30): the same actions in ⋮ + print receipt / open the distribution / open the partner */
  menu?: { partnerId: string; partnerName: string; place: string };
}) {
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const kind = canWrite ? editKindOf(m) : null;
  const dialogs = (
    <>
      {open && kind === "existing" && cards && (
        <ExistingCapitalDialog cards={cards} active={active} editing={m} onClose={() => setOpen(false)} onDone={onChanged} />
      )}
      {open && kind === "till" && <TillMoveEditDialog m={m} onClose={() => setOpen(false)} onDone={() => { setOpen(false); onChanged(); }} />}
    </>
  );
  if (menu) {
    // a share / salary / distribution row is cancelled only with its whole distribution («إلغاء التوزيع»)
    const fromDistribution = !!m.distribution_id || DISTRIBUTION_TYPES.includes(m.type);
    return (
      <div className="flex items-center gap-1 whitespace-nowrap">
        <AttachmentsDialogButton recordType="partner_transaction" recordId={m.id} canEdit={canWrite && !m.void} count={m.files ?? 0}
          label="إثبات الحركة (إيصال / عقد)" />
        <DropdownMenu dir="rtl">
          <DropdownMenuTrigger asChild>
            <button type="button" className="dots-btn h-8 w-8" aria-label="الإجراءات" data-testid={`move-menu-${m.id}`}>
              <MoreVertical className="w-4 h-4" strokeWidth={3} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[12rem]">
            {kind && <DropdownMenuItem className="gap-2" onSelect={() => setOpen(true)}><Pencil className="w-4 h-4" /> تعديل</DropdownMenuItem>}
            {canWrite && m.cancellable && !fromDistribution && onCancel && (
              <DropdownMenuItem className="gap-2 text-destructive" onSelect={() => onCancel(m)}><Ban className="w-4 h-4" /> إلغاء</DropdownMenuItem>
            )}
            <DropdownMenuItem className="gap-2" onSelect={() => void printPartnerMove(m, menu.partnerName, menu.place)}><Printer className="w-4 h-4" /> طباعة إيصال</DropdownMenuItem>
            {fromDistribution && (
              <DropdownMenuItem className="gap-2" onSelect={() => nav("/admin/financial-position?tab=distribution")}><PieChart className="w-4 h-4" /> افتح التوزيع</DropdownMenuItem>
            )}
            <DropdownMenuItem className="gap-2" onSelect={() => nav(`/admin/financial-position/partner/${menu.partnerId}`)}><ExternalLink className="w-4 h-4" /> افتح صفحة الشريك</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {dialogs}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1 whitespace-nowrap">
      {kind && (
        <Button size="sm" variant="ghost" data-testid={`edit-move-${m.id}`} onClick={() => setOpen(true)}>
          <Pencil className="w-4 h-4 ml-1" /> تعديل
        </Button>
      )}
      <AttachmentsDialogButton recordType="partner_transaction" recordId={m.id} canEdit={canWrite && !m.void} count={m.files ?? 0}
        label="إثبات الحركة (إيصال / عقد)" />
      {canWrite && m.cancellable && onCancel && (
        <Button size="sm" variant="ghost" className="text-destructive" data-testid={`cancel-move-${m.id}`} onClick={() => onCancel(m)}>
          <Ban className="w-4 h-4 ml-1" /> إلغاء
        </Button>
      )}
      {dialogs}
    </div>
  );
}

/** movements that come from a profit distribution / period shares — never cancelled one by one */
export const DISTRIBUTION_TYPES = ["profit_share", "operating_share", "salary_share", "advance_settle"];

/** the status cell: «شغال», or who edited / cancelled it, when and why (0288) — a box, not a pill (long text) */
export function PartnerMoveStatus({ m }: { m: PartnerMovement }) {
  if (!m.void && !m.replaces) return <span className="inline-block rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold">نشط</span>;
  return (
    <div data-testid={`move-status-${m.id}`} className={`min-w-[190px] max-w-[260px] rounded-md border px-2 py-1 text-[11px] leading-5 ${m.void
      ? "border-destructive/30 bg-destructive/10 text-destructive" : "border-primary/30 bg-primary/5 text-foreground"}`}>
      {moveStatusText(m)}
    </div>
  );
}

/** a contribution / capital withdrawal that went through the till: cancelled on its own day + the corrected one */
function TillMoveEditDialog({ m, onClose, onDone }: { m: PartnerMovement; onClose: () => void; onDone: () => void }) {
  const today = cairoTodayDay();
  const [amount, setAmount] = useState(String(m.amount));
  const [date, setDate] = useState(m.date);
  const dir = m.type === "contribution" ? "in" as const : "out" as const;
  // 0295: the month it counts from (old rows had none → the old rule: the month after the day)
  const oldMonth = m.counts_from ?? suggestCountsFrom("in", m.date);
  const [month, setMonth] = useState(oldMonth);
  const [touched, setTouched] = useState(true);
  const [notes, setNotes] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const amt = Number(amount || 0);
  const inFlow = m.type === "contribution";
  const changed = amt !== Number(m.amount) || date !== m.date || month !== oldMonth || notes.trim() !== "";
  const save = async () => {
    if (!(amt > 0)) return toast.error("اكتب المبلغ");
    if (!date || date > today) return toast.error("لا يمكن أن يكون التاريخ بعد اليوم");
    if (!reason.trim()) return toast.error("اكتب سبب التعديل");
    setBusy(true);
    try {
      await editPartnerCapitalMove(m.id, { amount: amt, date, notes: notes.trim() || null, reason: reason.trim(), countsFrom: month });
      toast.success(`تم تعديل ${TX_LABEL[m.type]}: ${formatEGP(Number(m.amount))} ← ${formatEGP(amt)}`);
      onDone();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent dir="rtl" className="max-w-lg">
        <DialogHeader>
          <DialogTitle>تعديل {TX_LABEL[m.type]}</DialogTitle>
          <DialogDescription>الحركة القديمة يتم إلغاؤها في يومها والجديدة يتم تسجيلها بنفس الفرع والوعاء، ويبقى مسجلاً من عدّل ولماذا.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div><Label htmlFor="tm-amount">المبلغ الصح</Label><Input id="tm-amount" type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></div>
          <CountsFromFields prefix="tm" dir={dir} day={date} onDay={setDate} month={month} onMonth={setMonth}
            touched={touched} onTouched={() => setTouched(true)} today={today} minDay="2026-01-01" />
          <button type="button" className="text-xs text-primary underline justify-self-start" onClick={() => setMonth(suggestCountsFrom(dir, date))}>أعد الشهر للقاعدة</button>
          <div><Label htmlFor="tm-notes">البيان (اتركه فارغ = كما هو)</Label><Textarea id="tm-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
          <div><Label htmlFor="tm-reason">سبب التعديل (إجباري)</Label><Input id="tm-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثلاً: تمت كتابة يوم خطأ" /></div>
          <CancelReasonChips value={reason} onChange={setReason} kind="edit" />
          {changed && (
            <div className="rounded-lg bg-muted p-3 text-xs space-y-1" data-testid="till-edit-effect">
              <div>• يوم {m.date}: {inFlow ? "يخرج" : "يرجع"} {formatEGP(Number(m.amount))} {inFlow ? "من" : "لـ"} الخزينة (إلغاء الحركة القديمة) والقيد يتم عكسه في نفس اليوم.</div>
              <div>• يوم {date}: {inFlow ? "يدخل" : "يخرج"} {formatEGP(amt)} {inFlow ? "الخزينة" : "من الخزينة"} بنفس الفرع والوعاء.</div>
              {amt !== Number(m.amount) && (
                <div>• رأس ماله {(inFlow ? amt > Number(m.amount) : amt < Number(m.amount)) ? "يزيد" : "يقل"} {formatEGP(Math.abs(amt - Number(m.amount)))}.</div>
              )}
              <div>• يتم احتسابه من {monthLabel(month)}{month !== oldMonth ? ` (كان ${monthLabel(oldMonth)})` : ""}.</div>
            </div>
          )}
        </div>
        <DialogFooter className="gap-2 sm:justify-start">
          <Button onClick={save} disabled={busy || !changed || !reason.trim()}>احفظ التعديل</Button>
          <Button variant="ghost" onClick={onClose}>رجوع</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
