import { FieldTitle } from "@/components/forms/Field";
import { useState } from "react";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { toast } from "sonner";
import { Ban, ExternalLink, MoreVertical, Pencil, PieChart, Printer } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { printPartnerMove } from "@/lib/partnerMovePrint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AttachmentsDialogButton } from "@/components/AttachmentsDialogButton";
import { formatEGP } from "@/lib/format";
import { cairoTodayDay } from "@/lib/cairoDate";
import { editKindOf, editPartnerCapitalMove, monthLabel, moveStatusText, suggestCountsFrom, TX_LABEL, type PartnerCards, type PartnerMovement } from "@/lib/partners";
import { CountsFromFields } from "./PartnerFormParts";
import { ExistingCapitalDialog } from "./ExistingCapitalDialog";
import { PartnerMoneyDialog } from "./PartnerMoneyDialog";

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
      {/* owner 2026-12-12 «أي تعديل يفتح الشاشة الأصلية»: the «مساهمة / سحب» window itself, filled */}
      {open && kind === "till" && cards && (
        <PartnerMoneyDialog kind={m.type === "contribution" ? "contribution" : "withdrawal"} cards={cards} active={active} editing={m}
          onClose={() => setOpen(false)} onDone={() => { setOpen(false); onChanged(); }} />
      )}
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

