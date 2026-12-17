import { statementChain, type StatementRow } from "@/lib/vesselAccountPdf";

/**
 * «كشف حركة الرقم» tabs (owner 2026-12-17 «تابة للملغاة وتابة للنشطة»):
 * - active: every row whose voucher is not cancelled, minus the «إلغاء سند» reversals; «الرصيد بعدها» is re-chained
 *   from the period's opening over these rows only.
 * - cancelled: each cancelled voucher's row followed by its reversal (a reversal carries the original's number in
 *   reference_number and has no voucher of its own).
 */
export const REVERSAL_CATEGORY = "إلغاء سند";

export type NsRow = StatementRow & { moved_at?: string | null };

/** The voucher a row opens: its own, or (for a reversal) the cancelled original. */
export const rowVoucherNumber = (r: NsRow): string | null =>
  r.voucher_number || (r.category === REVERSAL_CATEGORY ? r.reference_number || null : null);

export const isReversal = (r: NsRow) => !r.voucher_number && r.category === REVERSAL_CATEGORY;

const r2 = (n: number) => Math.round(n * 100) / 100;

export function splitStatement(rows: NsRow[], cancelled: Set<string>) {
  const opening = statementChain(rows).opening;
  const isCancelled = (r: NsRow) => {
    const n = rowVoucherNumber(r);
    return isReversal(r) || (!!n && cancelled.has(n));
  };
  let run = opening;
  const active: NsRow[] = rows.filter((r) => !isCancelled(r)).map((r) => {
    if (run == null) return { ...r, balance_after: null };
    run = r2(run + (r.type === "income" ? 1 : -1) * Number(r.amount));
    return { ...r, balance_after: run };
  });
  const gone = rows.filter(isCancelled);
  const order: string[] = [];
  const groups = new Map<string, NsRow[]>();
  gone.forEach((r) => {
    const k = rowVoucherNumber(r) ?? r.id;
    if (!groups.has(k)) { groups.set(k, []); order.push(k); }
    groups.get(k)!.push(r);
  });
  const cancelledRows = order.flatMap((k) => {
    const g = groups.get(k)!;
    return [...g.filter((r) => !isReversal(r)), ...g.filter(isReversal)];
  });
  const sum = (xs: NsRow[], t: "income" | "expense") => r2(xs.filter((r) => r.type === t).reduce((s, r) => s + Number(r.amount), 0));
  return {
    active, cancelled: cancelledRows,
    activeChain: { opening, inSum: sum(active, "income"), outSum: sum(active, "expense"), closing: active.length ? (active[active.length - 1].balance_after as number | null) : opening },
    cancelledSums: { inSum: sum(cancelledRows, "income"), outSum: sum(cancelledRows, "expense") },
  };
}
