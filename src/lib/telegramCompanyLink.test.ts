import { describe, expect, it } from "vitest";
import { botCommandOf, linkCodeOf, linkReply } from "../../supabase/functions/telegram/format.ts";

describe("0402 — company QR link replies", () => {
  it("the QR's /start with the 24-letter link is a code", () =>
    expect(linkCodeOf("/start a1b2c3d4e5f6a7b8c9d0e1f2", false)).toEqual({ code: "a1b2c3d4e5f6a7b8c9d0e1f2" }));
  it("the startgroup payload in a group is a code", () =>
    expect(linkCodeOf("/start@Nizam_Taxes_bot a1b2c3d4e5f6a7b8c9d0e1f2", true)).toEqual({ code: "a1b2c3d4e5f6a7b8c9d0e1f2" }));
  it("owner linked → welcome + the add-to-group button", () => {
    const r = linkReply({ ok: true, company: "A & N", group: false, daily: true, group_url: "https://t.me/bot?startgroup=abc" }, "x");
    expect(r.text).toContain("A  N");
    expect(r.text).toContain("تقرير النشاط اليومي");
    expect(r.button).toEqual({ text: "➕ ضيف البوت لمجموعة الشركة", url: "https://t.me/bot?startgroup=abc" });
  });
  it("no button when the group is already linked", () =>
    expect(linkReply({ ok: true, company: "X", group: false, group_url: null }, "x").button).toBeNull());
  it("group linked", () => expect(linkReply({ ok: true, company: "X", group: true }, "x").text).toContain("المجموعة"));
  it("each refusal has its own words", () => {
    expect(linkReply({ ok: false, reason: "used" }, "x").text).toContain("اتستخدم");
    expect(linkReply({ ok: false, reason: "group_taken" }, "x").text).toContain("شركة أخرى");
    expect(linkReply({ ok: false, reason: "expired" }, "x").text).toContain("منتهٍ");
    expect(linkReply(null, "x").button).toBeNull();
  });
  it("bot commands", () => {
    expect(botCommandOf("/status")).toBe("status");
    expect(botCommandOf("/unlink@Nizam_Taxes_bot")).toBe("unlink");
    expect(botCommandOf("/start")).toBeNull();
    expect(botCommandOf("unlink")).toBeNull();
  });
});
