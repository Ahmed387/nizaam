import { describe, expect, it } from "vitest";
import { defaultLayout, footerLines, layoutOf, layoutToSave, shows, fontCss, sizeScale, PARTS } from "./invoiceLayout";

describe("invoice layout (owner 2026-12-05 «اظبط كل حاجة بالفاتورة بنفسي»)", () => {
  it("nothing saved → everything shown, thanks line by default", () => {
    const l = layoutOf(null);
    for (const p of PARTS) expect(l.a4.show[p.key]).toBe(true);
    expect(l.receipt.show.discount_col).toBe(false);
    expect(footerLines(l, "a4").map((x) => x.text)).toEqual(["شكرًا لتعاملكم معنا"]);
  });

  it("the old setting still counts: its note is the extra line, show_logo false hides the logo", () => {
    const l = layoutOf(undefined, { footer_note: "الاسترجاع 14 يوم", show_logo: false });
    expect(l.extra_text).toBe("الاسترجاع 14 يوم");
    expect(l.a4.show.logo).toBe(false);
    expect(l.receipt.show.logo).toBe(false);
    expect(footerLines(l, "receipt").map((x) => x.key)).toEqual(["thanks", "extra"]);
  });

  it("a saved layout wins; unknown keys / bad values fall back to the defaults", () => {
    const l = layoutOf({ a4: { show: { balances: false, nonsense: true }, font: "cairo", size: "lg" }, receipt: { font: "comic", size: "xl" },
      thanks_text: "", return_policy_text: "الاسترجاع خلال 14 يوم بالفاتورة" });
    expect(l.a4.show.balances).toBe(false);
    expect((l.a4.show as any).nonsense).toBeUndefined();
    expect(l.a4.font).toBe("cairo");
    expect(l.a4.size).toBe("lg");
    expect(l.receipt.font).toBe("vazir");
    expect(l.receipt.size).toBe("md");
    // an empty thanks text prints nothing even when the switch is on
    expect(footerLines(l, "a4").map((x) => x.text)).toEqual(["الاسترجاع خلال 14 يوم بالفاتورة"]);
  });

  it("each paper has its own switches", () => {
    const l = defaultLayout();
    l.receipt.show.customer_phone = false;
    expect(shows(l, "a4", "customer_phone", "010")).toBe(true);
    expect(shows(l, "receipt", "customer_phone", "010")).toBe(false);
  });

  it("a part with nothing to print is not shown", () => {
    const l = defaultLayout();
    expect(shows(l, "a4", "tax_number", "")).toBe(false);
    expect(shows(l, "a4", "tax_number", "  ")).toBe(false);
    expect(shows(l, "a4", "qr", null)).toBe(false);
    expect(shows(l, "a4", "tax_number", "000-111")).toBe(true);
  });

  it("font / size helpers and the saved copy", () => {
    expect(fontCss("cairo")).toContain("Cairo");
    expect(sizeScale("sm")).toBeLessThan(sizeScale("lg"));
    const l = defaultLayout();
    l.extra_text = "x".repeat(900);
    expect(layoutToSave(l).extra_text.length).toBe(400);
  });
});
