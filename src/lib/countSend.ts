/**
 * «إرسال للمراجعة» of a stock count (migration 0349, owner «طبق» 2026-12-09): an item left empty is sent as ZERO.
 * Two confirmations on the screen: how many are empty, then the list of what he typed («متأكد من الكميات؟»).
 */
export interface CountItem { id: string; product_code?: string | null; product_name?: string | null; unit?: string | null }

export function countSendSummary(items: CountItem[], vals: Record<string, string>) {
  const counted: (CountItem & { qty: number })[] = [];
  let empty = 0;
  for (const it of items) {
    const v = (vals[it.id] ?? "").trim();
    if (v === "") { empty++; continue; }
    counted.push({ ...it, qty: Number(v) });
  }
  return { empty, counted };
}

/** the first step of the send: null = go to the list straight away */
export function emptyNotice(empty: number): string | null {
  if (empty <= 0) return null;
  return empty === 1 ? "يوجد صنف واحد لم تُكتب أمامه كمية — سيُحسب «صفرًا»." : `يوجد ${empty} صنفًا لم تُكتب أمامها كمية — ستُحسب «صفرًا».`;
}

/** the review: uncounted items, and how many of them the system says are there (they will show as a shortage) */
export function uncountedSummary(items: { not_counted?: boolean | null; system_quantity: number | string; actual_quantity: number | string | null }[]) {
  const un = items.filter((i) => i.not_counted);
  const withStock = un.filter((i) => Number(i.system_quantity) > 0);
  const kept = un.filter((i) => Number(i.actual_quantity) === Number(i.system_quantity) && Number(i.system_quantity) > 0).length;
  return { total: un.length, withStock: withStock.length, kept };
}
