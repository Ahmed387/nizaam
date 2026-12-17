import { describe, expect, it } from "vitest";
import { companyLinkWhatsappHref, companyTgRows, linkExpiryText, linkWaitingFor } from "./companyTelegramLink";

describe("company Telegram QR (0402)", () => {
  it("WhatsApp text carries the link and the two steps", () => {
    const h = decodeURIComponent(companyLinkWhatsappHref("https://t.me/bot?start=abc", "01012345678"));
    expect(h).toContain("https://t.me/bot?start=abc");
    expect(h).toContain("Start");
    expect(h).toContain("مجموعة الشركة");
    expect(h.startsWith("https://wa.me/2")).toBe(true);
  });
  it("no phone → WhatsApp asks whom", () => expect(companyLinkWhatsappHref("u", null).startsWith("https://wa.me/?text=")).toBe(true));
  it("expiry text", () => {
    expect(linkExpiryText("2026-12-24T08:30:00Z")).toContain("صالح لحد");
    expect(linkExpiryText("x")).toBe("");
  });
  it("rows and what it waits for", () => {
    const s = { owner: true, group: false, docs: false, daily: true, planDaily: true };
    expect(companyTgRows(s).map((r) => r.done)).toEqual([true, false, false, true]);
    expect(linkWaitingFor(s)).toBe("group");
    expect(linkWaitingFor({ ...s, owner: false })).toBe("owner");
    expect(linkWaitingFor({ ...s, group: true })).toBeNull();
    expect(companyTgRows({ ...s, planDaily: false })[3].note).toBe("مش في باقة الشركة");
  });
});
