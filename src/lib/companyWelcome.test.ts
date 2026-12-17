import { describe, it, expect } from "vitest";
import { welcomeText, welcomeWhatsappHref } from "./companyWelcome";

const p = { origin: "https://app.example.com/", company: "شركة النور", email: "a@b.com", password: "Abc12345" };

describe("company welcome message", () => {
  it("has the login address, email, password and the setup card", () => {
    const t = welcomeText(p);
    expect(t).toContain("https://app.example.com/login");
    expect(t).toContain("a@b.com");
    expect(t).toContain("Abc12345");
    expect(t).toContain("جهّز شركتك");
  });
  it("opens WhatsApp to the phone when given, else lets him pick the chat", () => {
    expect(welcomeWhatsappHref({ ...p, phone: "01012345678" })).toMatch(/^https:\/\/wa\.me\/201012345678\?text=/);
    expect(welcomeWhatsappHref(p)).toMatch(/^https:\/\/wa\.me\/\?text=/);
  });
});
