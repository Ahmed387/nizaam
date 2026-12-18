/**
 * «تسوية جماعية» on «تقرير فروقات الجرد» (0412, owner «نفذ» 2026-12-19): the approval of the whole count in one step.
 * The window lists ONLY the items that had an operation after the count — what was counted and when, what happened
 * after, what the stock is now and what it will be — then «راجع قبل التنفيذ» spells out what goes up / down, the value of
 * the stock before → after, and whether the variance touches this year's profit (by «من يتحمل الفرق»).
 */
import { useEffect, useMemo, useState } from "react";
import { History, Scale } from "lucide-react";
import { toast } from "sonner";
import { FormShell, EffectBox, EffectLine } from "@/components/forms/FormShell";
import { formatDateTime, formatEGP } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import type { ReviewSpec } from "@/lib/review";
import { fetchSettlePreview, MOVE_WORD, movedItems, moveText, settleAll, settleTotals, type BearerOfCode, type SettleItem, type SettleMove, type SettlePreview } from "@/lib/countSettle";

const signed = (x: number) => <span dir="ltr" className="tabular-nums">{x > 0 ? `+${x}` : x}</span>;
/** one line per item (a table row holds one line): the moves after the count, the ones before it marked «قبل العدّ» */
const oneMove = (m: SettleMove, k: string, before?: boolean) => (
  <span key={k} className={before ? "text-muted-foreground" : undefined}>
    {before ? "قبل العدّ: " : ""}{MOVE_WORD[m.kind] ?? m.kind}{m.doc_number ? <> <bdi>{m.doc_number}</bdi></> : null} {signed(m.effect)}
  </span>);
const movesLine = (i: SettleItem) => {
  const parts = [...i.before.map((m, k) => oneMove(m, `b${k}`, true)), ...i.after.map((m, k) => oneMove(m, `a${k}`))];
  return parts.flatMap((x, k) => (k ? [<span key={`s${k}`}>، </span>, x] : [x]));
};
const movesTitle = (i: SettleItem) => [
  ...i.before.map((m) => `${moveText(m)} — ${formatDateTime(m.doc_at)} — قبل عدّ الصنف، ليست فرقًا`),
  ...i.after.map((m) => `${moveText(m)} — ${formatDateTime(m.doc_at)}`),
].join("\n");

export function SettleAllDialog({ sessionId, open, onOpenChange, bearerOf, stockValue, onDone }: {
  sessionId: string; open: boolean; onOpenChange: (v: boolean) => void; bearerOf: BearerOfCode;
  /** «تكلفة البضاعة المتاحة حاليًا» of the report (the count's items in the branch) */
  stockValue: number; onDone: () => void;
}) {
  const [p, setP] = useState<SettlePreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setLoading(true); setP(null);
    fetchSettlePreview(sessionId).then(setP).catch((e) => { toast.error(rpcErrorText(e)); onOpenChange(false); }).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sessionId]);

  const moved = useMemo(() => (p ? movedItems(p.items) : []), [p]);
  const t = useMemo(() => settleTotals(p?.items ?? [], bearerOf), [p, bearerOf]);
  const changing = (p?.items ?? []).filter((i) => i.delta !== 0);
  const problem = loading || !p ? "جارٍ تجهيز التسوية…" : p.blocked.length ? p.blocked[0] : null;

  const review = (): ReviewSpec => ({
    title: "تسوية جماعية — اعتماد الجرد",
    rows: [
      { label: "أصناف تزيد", value: `${t.up} صنف — ${t.upQty} قطعة — ${formatEGP(t.upValue)}` },
      { label: "أصناف تقل", value: `${t.down} صنف — ${t.downQty} قطعة — ${formatEGP(t.downValue)}` },
      { label: "أصناف اتحركت بعد الجرد", value: moved.length ? `${moved.length} صنف — محسوبة على كميتها الحالية` : "لا يوجد" },
      { label: "الجرد", value: "يُقفل ويصبح «معتمد»" },
    ],
    amountLabel: "صافي الفرق", amount: formatEGP(t.net),
    effects: [
      { label: "تكلفة البضاعة المتاحة", before: formatEGP(stockValue), after: formatEGP(stockValue + t.net) },
      { label: "أرباح السنة الحالية (فروقات الجرد)", before: formatEGP(0), after: formatEGP(t.yearProfit), warn: t.yearProfit < 0 },
      ...(t.prior ? [{ label: "أرباح السنوات السابقة — لا تؤثر على ربح السنة", before: formatEGP(0), after: formatEGP(t.prior) }] : []),
      ...t.people.map((x) => ({ label: `على ${x.label} — لا يؤثر على ربح السنة`, before: formatEGP(0), after: formatEGP(-x.value) })),
    ],
    effectsNode: changing.length ? (
      <div className="mt-2 border-t pt-2 text-xs leading-6" data-testid="settle-review-items">
        <div className="font-semibold mb-1">الأصناف ({changing.length})</div>
        {changing.map((i) => (
          <div key={i.item_id} className="flex flex-wrap gap-x-2">
            <bdi className="font-medium">{i.product_code} — {i.product_name}</bdi>
            <span className="text-muted-foreground">{i.current} ← <b>{i.current + i.delta}</b> ({signed(i.delta)} × {formatEGP(i.unit_cost)} = {formatEGP(i.delta * i.unit_cost)})</span>
          </div>))}
      </div>) : undefined,
    confirmLabel: "تأكيد وتنفيذ",
  });

  const run = async () => {
    setBusy(true);
    try { await settleAll(sessionId); toast.success("تمت التسوية واعتُمد الجرد"); onOpenChange(false); onDone(); }
    catch (e) { toast.error(rpcErrorText(e)); }
    finally { setBusy(false); }
  };

  return (
    <FormShell open={open} onOpenChange={onOpenChange} xwide testId="settle-dialog" busy={busy} tone="warning"
      icon={<Scale className="h-5 w-5" />} title="تسوية جماعية" subtitle="تطبيق كل فروقات الجرد واعتماده"
      description="الكمية بعد التسوية = ما اتعدّ وقت جرد الصنف + ما حصل عليه بعد ذلك. الأصناف التي حصلت عليها عمليات بعد الجرد تظهر هنا لتراجعها."
      primaryLabel="التالي: راجع قبل التنفيذ" primaryTestId="settle-ok" onPrimary={run} problem={problem} review={review}>
      {p && p.blocked.length > 0 && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm space-y-1" data-testid="settle-blocked">
          {p.blocked.map((b, i) => <div key={i}>{b}</div>)}
        </div>)}
      {p && (
        <EffectBox testId="settle-summary">
          <EffectLine label="أصناف تزيد" before={`${t.up} صنف — ${formatEGP(t.upValue)}`} />
          <EffectLine label="أصناف تقل" before={`${t.down} صنف — ${formatEGP(t.downValue)}`} />
          <EffectLine label="تكلفة البضاعة المتاحة" before={formatEGP(stockValue)} after={formatEGP(stockValue + t.net)} warn={t.net < 0} />
        </EffectBox>)}
      {p && (
        <div className="space-y-2" data-testid="settle-moved">
          <div className="flex items-center gap-2 font-bold"><History className="h-4 w-4 text-warning" /> اتحرك بعد الجرد: {moved.length} صنف</div>
          {moved.length === 0
            ? <div className="rounded-lg border p-4 text-center text-sm text-muted-foreground">لا توجد أصناف حصلت عليها عمليات بعد الجرد</div>
            : (
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-xs">
                    <tr>
                      <th className="p-2 text-right">الكود</th><th className="p-2 text-right">الصنف</th>
                      <th className="p-2 text-center">كانت وقت الجرد</th><th className="p-2 text-right">وقت العدّ</th><th className="p-2 text-right">حصل عليها</th>
                      <th className="p-2 text-center">الحالية</th><th className="p-2 text-center">بعد التسوية</th>
                    </tr>
                  </thead>
                  <tbody>
                    {moved.map((i) => (
                      <tr key={i.item_id} className="border-t align-top" data-testid={`settle-row-${i.product_code}`}>
                        <td className="p-2 tabular-nums">{i.product_code}</td>
                        <td className="p-2">{i.product_name}</td>
                        <td className="p-2 text-center"><b className="tabular-nums">{i.actual}</b></td>
                        <td className="p-2 text-xs text-muted-foreground">{i.recorded ? formatDateTime(i.counted_at) : `فتح الجرد ${formatDateTime(p.snapshot_at)}`}</td>
                        <td className="p-2 text-xs" title={movesTitle(i)}>{movesLine(i)}</td>
                        <td className="p-2 text-center tabular-nums">{i.current}</td>
                        <td className="p-2 text-center"><b className="tabular-nums">{i.current + i.delta}</b>
                          {i.delta !== 0 && <span className="ms-1 text-[11px]">({signed(i.delta)})</span>}</td>
                      </tr>))}
                  </tbody>
                </table>
              </div>)}
        </div>)}
    </FormShell>
  );
}
