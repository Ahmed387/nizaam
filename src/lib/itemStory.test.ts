import { describe, expect, it } from "vitest";
import { storyHint, storyLine, storySummary, type StoryDoc } from "./itemStory";

const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
// 1999 شاشة ارماديلو 32 — سكة تلة (real documents, 10/12)
const d1999: StoryDoc[] = [
  { d: null, k: "رصيد أول المدة وتسويات", no: null, c: null, i: 0, o: 0, b: 0, u: null },
  { d: "2026-10-27", k: "فاتورة شراء", no: "PO25066", c: "المخزن الرئيسي", i: 10, o: 0, b: 10, u: 4370 },
  { d: "2026-10-29", k: "فاتورة شراء", no: "PO25075", c: "المخزن الرئيسي", i: 2, o: 0, b: 12, u: 4150 },
  { d: "2026-11-01", k: "فاتورة شراء", no: "PO25089", c: "المخزن الرئيسي", i: 10, o: 0, b: 22, u: 4075 },
  { d: "2026-11-05", k: "فاتورة شراء", no: "PO25106", c: "المخزن الرئيسي", i: 9, o: 0, b: 31, u: 4075 },
  { d: "2026-11-10", k: "فاتورة شراء", no: "PO25134", c: "المخزن الرئيسي", i: 1, o: 0, b: 32, u: 4100 },
  { d: "2026-11-25", k: "مرتجع شراء", no: "PR09740", c: "المخزن الرئيسي", i: 0, o: 2, b: 30, u: 4075 },
  { d: "2026-12-03", k: "فاتورة بيع", no: "IN48394", c: "رضا محمد", i: 0, o: 1, b: 29, u: 4200 },
  { d: "2026-12-06", k: "فاتورة بيع", no: "IN48426", c: "عبدة ضيف", i: 0, o: 1, b: 28, u: 4150 },
  { d: "2026-12-07", k: "فاتورة بيع", no: "IN48422", c: "الحاج جمعه", i: 0, o: 1, b: 27, u: 4150 },
];

describe("itemStory", () => {
  it("1999: bought 32 for 133,525, returned 2, sold 3 → 27, counted 1 → short 26 × 4,172.66", () => {
    const s = storySummary(d1999, "2026-12-09", 1, 27, 4172.66);
    expect([s.bought, s.boughtValue, s.purchaseReturns, s.sold, s.diff, s.value]).toEqual([32, 133525, 2, 3, -26, 108489.16]);
    expect(storyLine(s, money)).toBe("اشتُري 32 بـ 133,525 ← رُدّ للمورد 2 ← بِيع 3 ← المتوقع 27 ← المعدود 1 ← عجز 26 × 4,172.66 = 108,489.16");
    expect(storyHint(s)).toContain("العجز (26) أكبر من كل ما بِيع (3)");
  });
  it("a document after the count day is left out of the sentence and counted apart", () => {
    const s = storySummary([...d1999, { d: "2026-12-10", k: "فاتورة بيع", no: "IN9", c: "x", i: 0, o: 1, b: 26, u: 4150 }], "2026-12-09", 1, 27, 4172.66);
    expect(s.sold).toBe(3);
    expect(s.afterCount).toBe(1);
  });
  it("183: nothing since March, counted 2 → a transfer without a document", () => {
    const docs: StoryDoc[] = [{ d: "2026-03-29", k: "فاتورة بيع", no: "IN01280", c: "مدحت ضوخ", i: 0, o: 1, b: 0, u: 5700 }];
    const s = storySummary(docs, "2026-12-09", 2, 0, 5500);
    expect(storyHint(s)).toContain("على الأرجح نُقل من فرع دون مستند");
  });
});
