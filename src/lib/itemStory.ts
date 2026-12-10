/**
 * «قصة الصنف» in «تسوية جماعية» (owner 2026-12-11 «اتباعوا امتي … اشترناهم امتي … تفاصيل التفاصيل»): the documents of
 * one item in one branch (`product_document_movements`: date, kind, number, account, in, out, balance after, piece price)
 * up to the count day, then the count and one sentence that says where the shortage / surplus comes from and its value.
 */
export interface StoryDoc { d: string | null; k: string; no: string | null; c: string | null; i: number; o: number; b: number; u: number | null }
export interface StorySummary {
  bought: number; boughtValue: number; purchaseReturns: number; sold: number; soldValue: number; saleReturns: number;
  other: number; systemAtCount: number; counted: number; diff: number; cost: number; value: number;
  lastDoc: StoryDoc | null; afterCount: number;
}
const dm = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "—");
const isOpening = (k: string) => k.startsWith("رصيد أول المدة");

export function storySummary(docs: StoryDoc[], countDay: string, counted: number, systemAtCount: number, cost: number): StorySummary {
  const before = docs.filter((x) => !x.d || x.d <= countDay);
  const sum = (f: (x: StoryDoc) => boolean, v: (x: StoryDoc) => number) => before.filter(f).reduce((s, x) => s + v(x), 0);
  const bought = sum((x) => x.k === "فاتورة شراء", (x) => Number(x.i));
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const diff = counted - systemAtCount;
  const real = before.filter((x) => !isOpening(x.k));
  return {
    bought, boughtValue: r2(sum((x) => x.k === "فاتورة شراء", (x) => Number(x.i) * Number(x.u ?? 0))),
    purchaseReturns: sum((x) => x.k === "مرتجع شراء", (x) => Number(x.o)),
    sold: sum((x) => x.k === "فاتورة بيع", (x) => Number(x.o)),
    soldValue: r2(sum((x) => x.k === "فاتورة بيع", (x) => Number(x.o) * Number(x.u ?? 0))),
    saleReturns: sum((x) => x.k.startsWith("مرتجع بيع"), (x) => Number(x.i)),
    other: sum((x) => isOpening(x.k), (x) => Number(x.i) - Number(x.o)),
    systemAtCount, counted, diff, cost, value: r2(Math.abs(diff) * cost),
    lastDoc: real.length ? real[real.length - 1] : null,
    afterCount: docs.filter((x) => x.d && x.d > countDay).length,
  };
}

/** the one sentence under the table */
export function storyLine(s: StorySummary, money: (n: number) => string): string {
  const parts: string[] = [];
  if (s.other) parts.push(`رصيد أول المدة وتسويات ${s.other}`);
  if (s.bought) parts.push(`اشتُري ${s.bought} بـ ${money(s.boughtValue)}`);
  if (s.purchaseReturns) parts.push(`رُدّ للمورد ${s.purchaseReturns}`);
  if (s.sold) parts.push(`بِيع ${s.sold}`);
  if (s.saleReturns) parts.push(`رجع من العملاء ${s.saleReturns}`);
  parts.push(`المتوقع ${s.systemAtCount}`, `المعدود ${s.counted}`);
  const what = s.diff < 0 ? `عجز ${-s.diff}` : s.diff > 0 ? `زيادة ${s.diff}` : "مطابق";
  return `${parts.join(" ← ")} ← ${what}${s.diff ? ` × ${money(s.cost)} = ${money(s.value)}` : ""}`;
}

/** a hint when the documents cannot explain the difference */
export function storyHint(s: StorySummary): string | null {
  if (s.diff > 0 && s.lastDoc && s.lastDoc.b === s.systemAtCount)
    return `آخر مستند لهذا الصنف في الفرع ${s.lastDoc.k} ${s.lastDoc.no ?? ""} يوم ${dm(s.lastDoc.d)} والرصيد بعده ${s.lastDoc.b} — عُدّ ${s.counted} دون شراء أو تحويل بعده: على الأرجح نُقل من فرع دون مستند`;
  if (s.diff > 0 && !s.lastDoc) return `لا يوجد أي مستند لهذا الصنف في الفرع — عُدّ ${s.counted}: على الأرجح نُقل من فرع دون مستند`;
  if (s.diff < 0 && -s.diff > s.sold && s.bought) return `العجز (${-s.diff}) أكبر من كل ما بِيع (${s.sold}) — راجع: بيع دون فاتورة، أو نقل لفرع دون تحويل، أو العدّ`;
  return null;
}
