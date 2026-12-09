import { describe, expect, it } from "vitest";
import { DEFAULT_REASONS, cleanReasons, reasonsFor, reasonsProblem } from "./commonReasons";

describe("«الأسباب الشائعة»", () => {
  it("a company with no saved list gets the built-in one", () => {
    expect(reasonsFor("edit", null)).toEqual(DEFAULT_REASONS.edit);
    expect(reasonsFor("reject", { reject: [] })).toEqual(DEFAULT_REASONS.reject);
  });
  it("a saved list wins", () => {
    expect(reasonsFor("cancel", { cancel: ["طلب العميل"] })).toEqual(["طلب العميل"]);
  });
  it("the agreed edit reasons are the starting list", () => {
    expect(DEFAULT_REASONS.edit).toEqual(["خطأ في المبلغ", "خطأ في اسم الحساب", "خطأ في طريقة الدفع أو الوعاء", "خطأ في التاريخ",
      "خطأ في الصنف أو الكمية", "بناءً على طلب العميل أو المورد", "تصحيح بقرار المالك"]);
  });
  it("saving drops blanks and duplicates, keeps the order", () => {
    expect(cleanReasons([" خطأ في المبلغ", "", "خطأ في التاريخ", "خطأ في المبلغ "])).toEqual(["خطأ في المبلغ", "خطأ في التاريخ"]);
  });
  it("refuses more than 20 reasons or a reason above 60 letters", () => {
    expect(reasonsProblem(Array.from({ length: 21 }, (_, i) => `سبب ${i}`))).toBe("أقصى عدد 20 سبباً في القائمة");
    expect(reasonsProblem(["س".repeat(61)])).toBe("السبب لا يزيد عن 60 حرفاً");
    expect(reasonsProblem(["خطأ"])).toBeNull();
  });
});
