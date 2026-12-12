import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PermTable } from "@/components/PermTable";
import { formatDate, formatEGP } from "@/lib/format";
import { cn } from "@/lib/utils";
import { cancelContactSettlement, settleKindText, type ContactSettlement } from "@/lib/contactSettlement";

/**
 * The account's settlements (both kinds) with «إلغاء» — the only door that cancels a settlement (0291: its two vouchers
 * can't be cancelled, edited or restored one by one). Cancel is booked on the settlement's own day.
 */
export function SettlementList({ list, branchName, onChanged }: {
  list: ContactSettlement[]; branchName: (id: string) => string; onChanged: () => void;
}) {
  const [row, setRow] = useState<ContactSettlement | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  if (list.length === 0) return null;

  const doCancel = async () => {
    if (!row) return;
    if (!reason.trim()) return toast.error("اكتب سبب الإلغاء");
    setBusy(true);
    try {
      await cancelContactSettlement(row.id, reason);
      toast.success(`أُلغيت التسوية ${row.settlement_number} في يومها`);
      setRow(null); setReason("");
      onChanged();
    } catch (e: any) {
      toast.error(e?.message ?? "تعذر الإلغاء");
    } finally {
      setBusy(false);
    }
  };

  const pl = row?.kind === "profit_loss";
  return (
    <div className="min-w-0" data-testid="settle-list">
      <div className="mb-2 text-sm font-semibold">التسويات المسجَّلة على الحساب</div>
      {/* one line per cell, nothing cut: the window is wide enough and the box scrolls sideways on a phone */}
      <div className="max-w-full overflow-x-auto rounded-lg border">
      <PermTable noFilter noResize style={{ tableLayout: "auto", minWidth: "max-content" }} className="w-full text-sm [&_td]:!whitespace-nowrap [&_td]:!px-2.5 [&_td]:!py-2 [&_td]:!text-center [&_th]:!whitespace-nowrap [&_th]:!px-2.5 [&_th]:!py-2 [&_th]:!text-center">
        <thead className="bg-muted/50 text-xs text-muted-foreground"><tr><th className="text-right">الرقم</th><th className="text-right">التاريخ</th><th className="text-right">النوع</th>
          <th className="text-right">المبلغ</th><th className="text-right">الفرع</th><th className="text-right">الحالة</th><th className="text-center">إجراء</th></tr></thead>
        <tbody>
          {list.map((s) => (
            <tr key={s.id} data-testid={`settle-row-${s.settlement_number}`} className={cn("border-t", s.status === "cancelled" && "text-muted-foreground line-through")}>
              <td>{s.settlement_number}</td>
              <td>{formatDate(s.settlement_date)}</td>
              <td className={cn(s.kind === "profit_loss" && s.status === "active" && (s.result === "gain" ? "text-success" : "text-destructive"))}>
                {settleKindText(s)}
              </td>
              <td>{formatEGP(s.amount)}</td>
              <td>{branchName(s.branch_id)}</td>
              <td>{s.status === "active" ? "نشطة" : "ملغية"}</td>
              <td className="text-center">{s.status === "active" && (
                <Button size="sm" variant="outline" className="h-8 border-destructive/40 text-destructive hover:bg-destructive/10" data-testid={`settle-cancel-${s.settlement_number}`}
                  onClick={() => { setRow(s); setReason(""); }}>إلغاء</Button>
              )}</td>
            </tr>
          ))}
        </tbody>
      </PermTable>
      </div>

      <Dialog open={!!row} onOpenChange={(o) => !o && setRow(null)}>
        <DialogContent dir="rtl" className="max-w-sm">
          <DialogHeader>
            <DialogTitle>إلغاء التسوية {row?.settlement_number}</DialogTitle>
            <DialogDescription>
              {pl
                ? `يعود الرصيد كما كان، و${row?.result === "gain" ? "الربح" : "الخسارة"} (${formatEGP(row?.amount ?? 0)}) تُسحب من ربح شهرها. ولا تتحرك الخزن الحقيقية. وإذا كانت فترة يومها مقفلة فسيُرفض الإلغاء.`
                : "يعود الرصيد كما كان، ويُسجَّل الإلغاء في يوم التسوية نفسه. ولا تتحرك الخزن الحقيقية."}
            </DialogDescription>
          </DialogHeader>
          <CancelReasonChips value={reason} onChange={setReason} />
          <Textarea rows={2} placeholder="سبب الإلغاء" data-testid="settle-cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          <DialogFooter className="gap-2 sm:justify-start">
            <Button variant="destructive" onClick={doCancel} disabled={busy} data-testid="settle-cancel-go">تأكيد الإلغاء</Button>
            <Button variant="outline" onClick={() => setRow(null)}>رجوع</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** A branch card with his balance there — only branches where that side has a balance are offered. */
export function BranchBalancePick({ items, value, onPick, text, prefix }: {
  items: { id: string; name: string; net: number }[]; value: string | null; onPick: (id: string) => void;
  text: (net: number) => string; prefix: string;
}) {
  return (
    <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="الفرع">
      {items.map((b) => (
        <button key={b.id} type="button" role="radio" aria-checked={value === b.id} data-testid={`${prefix}-branch-${b.id}`}
          onClick={() => onPick(b.id)}
          className={cn("rounded-md border p-2 text-right transition-colors",
            value === b.id ? "border-primary bg-primary/10" : "border-border bg-background hover:bg-muted")}>
          <div className="text-xs text-muted-foreground">{b.name}</div>
          <div className="font-semibold tabular-nums">{text(b.net)}</div>
        </button>
      ))}
    </div>
  );
}

/** Two choices the owner decides between (above the balance / the other side). */
export function ChoiceCards({ prefix, value, onPick, options }: {
  prefix: string; value: string | null; onPick: (v: string) => void; options: { value: string; title: string; note: string }[];
}) {
  return (
    <div className="space-y-2" role="radiogroup">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} data-testid={`${prefix}-${o.value}`}
          onClick={() => onPick(o.value)}
          className={cn("w-full rounded-md border p-2 text-right transition-colors",
            value === o.value ? "border-primary bg-primary/10" : "border-border bg-background hover:bg-muted")}>
          <div className="font-semibold">{o.title}</div>
          <div className="text-xs text-muted-foreground">{o.note}</div>
        </button>
      ))}
    </div>
  );
}
