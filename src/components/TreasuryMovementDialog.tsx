import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatDate, formatEGP, resolveTreasuryOperationNumber, sanitizeOperationalDescription, treasuryCategoryLabel } from "@/lib/format";
import { useEffect, useState } from "react";
import { PAYMENT_METHOD_LABELS, PaymentMethod, loadAllPaymentMethods } from "@/lib/paymentMethods";

export interface TreasuryMovement {
  id: string;
  type: "income" | "expense";
  category: string;
  amount: number;
  description: string | null;
  payment_method: string | null;
  reference_id?: string | null;
  reference_number?: string | null;
  voucher_number?: string | null;
  invoice_number?: string | null;
  transaction_date?: string | null;
  created_at: string;
}

interface Props {
  movement: TreasuryMovement | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  branchName?: string;
  /** the vessel in words as the page knows it (vessels made in the settings: «حوالات بين الحسابات», PayMob …) */
  methodLabel?: string;
}

/** «طريقة الدفع» never shows a stored code in English (owner 2026-12-09: «hawala» on PV-9595) */
export const movementMethodText = (method: string | null | undefined, label?: string) => {
  if (label && label.trim()) return label;
  const known = PAYMENT_METHOD_LABELS[(method ?? "cash") as PaymentMethod];
  if (known) return known;
  if (!method) return "—";
  return /^[A-Za-z][A-Za-z0-9_]*$/.test(method) ? "وعاء آخر" : method;
};

export function TreasuryMovementDialog({ movement, open, onOpenChange, branchName, methodLabel }: Props) {
  const description = sanitizeOperationalDescription(movement?.description);
  // a vessel made in the settings («حوالات بين الحسابات»، PayMob …) by its own name when the page passed none
  const [names, setNames] = useState<Record<string, string>>({});
  const method = movement?.payment_method ?? null;
  useEffect(() => {
    if (!open || methodLabel || !method || PAYMENT_METHOD_LABELS[method as PaymentMethod]) return;
    let alive = true;
    loadAllPaymentMethods().then((l) => { if (alive) setNames(Object.fromEntries(l.map((o) => [o.value, o.label]))); }).catch(() => {});
    return () => { alive = false; };
  }, [open, methodLabel, method]);
  const reference = resolveTreasuryOperationNumber(movement?.voucher_number, movement?.invoice_number, movement?.reference_number);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" dir="rtl">
        <DialogHeader><DialogTitle>تفاصيل حركة الخزينة</DialogTitle></DialogHeader>
        {movement && (
          <div className="grid grid-cols-2 gap-3 rounded-md border border-border bg-surface-2 p-4 text-sm">
            <div><span className="text-muted-foreground">رقم العملية:</span> <b dir="ltr" className="unicode-isolate">{reference}</b></div>
            <div><span className="text-muted-foreground">تاريخ السند / الحركة:</span> {formatDate(movement.transaction_date ?? movement.created_at)}</div>
            {branchName && <div><span className="text-muted-foreground">الفرع:</span> {branchName}</div>}
            <div><span className="text-muted-foreground">النوع:</span> {movement.type === "income" ? "وارد" : "صادر"}</div>
            <div><span className="text-muted-foreground">التصنيف:</span> {treasuryCategoryLabel(movement.category, movement.type)}</div>
            <div><span className="text-muted-foreground">طريقة الدفع:</span> {movementMethodText(movement.payment_method, methodLabel ?? (method ? names[method] : undefined))}</div>
            <div className="col-span-2"><span className="text-muted-foreground">المبلغ:</span> <b>{formatEGP(Number(movement.amount))}</b></div>
            <div className="col-span-2"><span className="text-muted-foreground">الملاحظات / البيان:</span> <span dir="rtl" className="unicode-isolate whitespace-pre-wrap">{description || "—"}</span></div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}