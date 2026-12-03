import { describe, expect, it } from "vitest";
import { balanceShown, balanceTitle } from "./balanceTitle";

const V = [
  { value: "cash", label: "الكاش", balance: -8933 },
  { value: "vodafone", label: "فودافون كاش", balance: 42300 },
  { value: "instapay", label: "إنستاباي", balance: 0 },
];

describe("كارت رصيد الخزينة", () => {
  it("يجمع الأوعية المعلّم عليها ويسمّيها في العنوان", () => {
    expect(balanceShown(V, ["cash", "vodafone"], 33367)).toBe(33367);
    expect(balanceTitle(V, ["cash", "vodafone"])).toBe("رصيد الخزينة — الكاش (الدرج) + فودافون كاش");
  });
  it("وعاء واحد يعرض رصيده واسمه", () => {
    expect(balanceShown(V, ["cash"], 33367)).toBe(-8933);
    expect(balanceTitle(V, ["cash"])).toBe("رصيد الخزينة — الكاش (الدرج)");
  });
  it("كل الأوعية = رصيد الخزينة كله", () => {
    expect(balanceShown(V, ["cash", "vodafone", "instapay"], 33367)).toBe(33367);
    expect(balanceTitle(V, ["cash", "vodafone", "instapay"])).toBe("رصيد الخزينة الآن (كل الأوعية)");
  });
  it("بلا اختيار يطلب اختيار وعاء والرقم صفر", () => {
    expect(balanceShown(V, [], 33367)).toBe(0);
    expect(balanceTitle(V, [])).toBe("رصيد الخزينة — اختر وعاءً");
  });
});
