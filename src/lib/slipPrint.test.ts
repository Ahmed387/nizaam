import { describe, expect, it } from "vitest";
import { slipHtml } from "@/lib/slipPrint";

describe("إذن (slip) print (owner 2026-11-28)", () => {
  const lines: [string, string][] = [["من", "نقدي"], ["إلى", "فودافون كاش"], ["المبلغ", "5,000 ج.م"], ["ملاحظات", ""]];
  it("prints every line, an empty value as «—», and escapes text", () => {
    const h = slipHtml("إذن تحويل بين الأوعية VT00012", [...lines, ["السبب", "<b>x</b>"]], "a4");
    expect(h).toContain("إذن تحويل بين الأوعية VT00012");
    expect(h).toContain("فودافون كاش");
    expect(h).toContain("<td>—</td>");
    expect(h).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(h).toContain("size: A4 portrait");
  });
  it("80 mm is a receipt-width page", () => {
    expect(slipHtml("x", lines, "80mm")).toContain("size: 80mm auto");
  });
});
