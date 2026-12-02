import { describe, expect, it } from "vitest";
import { readTable, sheetHtml, sheetRows } from "./tableExport";

describe("tableExport", () => {
  it("يقرأ الجدول كما هو معروض ويسقط الأعمدة بلا عنوان وصفوف التفاصيل", () => {
    document.body.innerHTML = `<table><thead><tr><th></th><th>البيان</th><th>المبلغ</th></tr></thead><tbody>
      <tr><td>x</td><td>بيع</td><td>100</td></tr><tr><td colspan="3">تفاصيل</td></tr></tbody></table>`;
    const s = readTable(document.querySelector("table")!);
    expect(s.headers).toEqual(["البيان", "المبلغ"]);
    expect(s.rows).toEqual([["بيع", "100"]]);
    expect(sheetRows(s)).toEqual([{ "البيان": "بيع", "المبلغ": "100" }]);
  });
  it("يهرّب الرموز في HTML الطباعة", () => {
    expect(sheetHtml({ headers: ["a"], rows: [["<b>&"]] })).toContain("&lt;b&gt;&amp;");
  });
});
