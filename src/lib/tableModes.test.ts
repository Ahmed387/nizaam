import { describe, expect, it } from "vitest";
import { FIXED_CAP, fixedWidth, isTableMode, KIND_MIN } from "@/lib/tableLayout";
import { firstTableAfter, selectionToolsFor, subscribeSelectionTools, useSelectionTools } from "@/components/table/selectionTools";

describe("عرض ثابت", () => {
  it("يقصّ العمود الطويل عند سقف نوعه ولا ينزل عن حدّه الأدنى", () => {
    expect(fixedWidth("text", 900)).toBe(FIXED_CAP.text);
    expect(fixedWidth("text", 10)).toBe(KIND_MIN.text);
    expect(fixedWidth("number", 400)).toBe(FIXED_CAP.number);
    expect(fixedWidth("date", 100)).toBe(100);
  });
  it("خانة الاختيار وعمود الإجراءات يحتفظان بعرضهما الطبيعي", () => {
    expect(fixedWidth("check", 36)).toBe(36);
    expect(fixedWidth("actions", 140)).toBe(140);
  });
  it("يتعرّف على أسماء الأنماط الصحيحة فقط", () => {
    expect(isTableMode("fixed")).toBe(true);
    expect(isTableMode("wrap")).toBe(true);
    expect(isTableMode("x")).toBe(false);
  });
});

describe("سجلّ أوامر التحديد", () => {
  it("يجد أول جدول يلي الشريط", () => {
    document.body.innerHTML = `<div id="a"><table id="t0"></table></div><div id="bar"></div><table id="t1"></table><table id="t2"></table>`;
    const bar = document.getElementById("bar")!;
    expect(firstTableAfter(bar)?.id).toBe("t1");
    expect(selectionToolsFor(document.getElementById("t1"))).toBeNull();
    expect(typeof subscribeSelectionTools(() => {})).toBe("function");
    expect(typeof useSelectionTools).toBe("function");
  });
});
