import { useCallback, useEffect, useState } from "react";
import { Loader2, Wallet, ArrowLeftRight } from "lucide-react";
import { toast } from "sonner";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { formatEGP } from "@/lib/format";
import { shortDateTime } from "@/lib/shiftRows";
import { fetchShiftLedger, ledgerLines, ledgerTotals, setRowInDrawer, type ShiftLedger } from "@/lib/shiftDrawer";
import { cn } from "@/lib/utils";

/**
 * «حركة درج النقدية» (0368): every cash row of the shift in time order with the drawer after it.
 * A row marked «خارج الدرج» (money the owner paid from his pocket while the shift was open) does not count;
 * the owner / an admin can move a row in or out of the drawer while the shift is still open.
 */
export function ShiftCashLedger({ shiftId, canToggle, onExpected, compact }: { shiftId: string; canToggle?: boolean; onExpected?: (n: number) => void; compact?: boolean }) {
  const [d, setD] = useState<ShiftLedger | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    fetchShiftLedger(shiftId).then((x) => { setD(x); onExpected?.(x.expected); }).catch((e) => setErr(e?.message ?? "تعذّر تحميل حركة الدرج"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shiftId]);
  useEffect(load, [load]);

  const toggle = async (id: string, inDrawer: boolean) => {
    setBusy(id);
    try { await setRowInDrawer(id, inDrawer); toast.success(inDrawer ? "احتُسبت من الدرج" : "استُبعدت من حساب الدرج"); load(); }
    catch (e: any) { toast.error(e?.message ?? "تعذّر التعديل"); }
    finally { setBusy(null); }
  };

  if (err) return <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{err}</div>;
  if (!d) return <div className="flex justify-center p-6"><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>;
  if (d.blind) return null;

  const lines = ledgerLines(d.opening, d.rows);
  const t = ledgerTotals(d.rows);
  return (
    <div className="space-y-2" data-testid="shift-cash-ledger">
      <div className="flex items-center gap-2 font-bold">
        <Wallet className="h-5 w-5 text-primary" />
        حركة درج النقدية
        <span className="text-xs font-normal text-muted-foreground">(النقدي فقط — باقي الوسائل في محافظها)</span>
      </div>
      <div className="rounded-lg border overflow-x-auto">
        <Table noFilter>
          <TableHeader>
            <TableRow>
              <TableHead className="whitespace-nowrap">الوقت</TableHead>
              {!compact && <TableHead className="whitespace-nowrap">المستند</TableHead>}
              <TableHead>البيان</TableHead>
              {!compact && <TableHead className="whitespace-nowrap">بواسطة</TableHead>}
              <TableHead className="whitespace-nowrap text-center">داخل</TableHead>
              <TableHead className="whitespace-nowrap text-center">خارج</TableHead>
              <TableHead className="whitespace-nowrap text-center">الدرج بعدها</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow className="bg-muted/40">
              <TableCell colSpan={compact ? 4 : 6} className="font-semibold">رصيد الدرج عند فتح الوردية</TableCell>
              <TableCell className="text-center font-bold tabular-nums">{formatEGP(d.opening)}</TableCell>
            </TableRow>
            {lines.length === 0 && (
              <TableRow><TableCell colSpan={compact ? 5 : 7} className="text-center text-sm text-muted-foreground py-6">لا توجد حركة نقدية في هذه الوردية</TableCell></TableRow>
            )}
            {lines.map((l) => (
              <TableRow key={l.id} className={cn(!l.counted && "opacity-60")} data-testid={l.counted ? "ledger-row" : "ledger-row-outside"}>
                <TableCell className="whitespace-nowrap tabular-nums text-xs">{shortDateTime(l.at)}</TableCell>
                {!compact && <TableCell className="whitespace-nowrap tabular-nums text-xs">{l.doc ?? "—"}</TableCell>}
                <TableCell className="text-sm">
                  <div className="truncate max-w-[200px]" title={`${l.category ?? ""}${l.description ? ` — ${l.description}` : ""}`}>{l.category ?? ""}{l.description ? ` — ${l.description}` : ""}</div>
                  <div className="flex flex-wrap items-center gap-2 mt-1 empty:hidden">
                    {!l.counted && <Badge variant="outline" className="text-[11px] whitespace-nowrap" title="لا تُحسب في الوردية">خارج الدرج</Badge>}
                    {canToggle && (
                      <button type="button" disabled={busy === l.id} onClick={() => toggle(l.id, !l.counted)} data-testid="ledger-toggle"
                              className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline disabled:opacity-50"
                              title={l.counted ? "هذا المبلغ لم يخرج من الدرج" : "هذا المبلغ من الدرج"}>
                        {busy === l.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <ArrowLeftRight className="h-3 w-3" />}
                        {l.counted ? "ليست من الدرج" : "من الدرج"}
                      </button>
                    )}
                  </div>
                </TableCell>
                {!compact && <TableCell className="whitespace-nowrap text-xs">{l.by ?? "—"}</TableCell>}
                <TableCell className="text-center tabular-nums whitespace-nowrap text-success">{l.inAmt ? formatEGP(l.inAmt) : ""}</TableCell>
                <TableCell className="text-center tabular-nums whitespace-nowrap text-destructive">{l.outAmt ? formatEGP(l.outAmt) : ""}</TableCell>
                <TableCell className={cn("text-center tabular-nums whitespace-nowrap font-semibold", l.balance < 0 && "text-destructive")}>{formatEGP(l.balance)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={compact ? 2 : 4} className="font-bold">المتوقع في الدرج الآن</TableCell>
              <TableCell className="text-center tabular-nums text-success">{formatEGP(t.in)}</TableCell>
              <TableCell className="text-center tabular-nums text-destructive">{formatEGP(t.out)}</TableCell>
              <TableCell className={cn("text-center tabular-nums font-bold", d.expected < 0 ? "text-destructive" : "text-primary")} data-testid="ledger-expected">{formatEGP(d.expected)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>
      {t.outsideCount > 0 && (
        <div className="text-xs text-muted-foreground">{t.outsideCount} حركة خارج الدرج (صافيها {formatEGP(t.outside)}) — موجودة في الخزينة ولا تدخل في حساب الوردية.</div>
      )}
      {d.expected < 0 && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive" data-testid="ledger-negative">
          المتوقع بالسالب: صُرف من الدرج أكثر مما كان فيه. غالبًا صُرفت مبالغ من خارج الدرج — {canToggle ? "علّمها «ليست من الدرج»" : "أبلغ المالك ليعلّمها «ليست من الدرج»"}، أو لم يُسجَّل مبلغ دخل الدرج.
        </div>
      )}
    </div>
  );
}
