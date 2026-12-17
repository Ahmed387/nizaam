import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("qrcode", () => ({ default: { toDataURL: vi.fn(() => Promise.resolve("data:image/png;base64,QR")) } }));
const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a), functions: { invoke: vi.fn() } } }));

import OwnerContactTelegram from "./OwnerContactTelegram";

const LINK = "https://t.me/Nizam_Taxes_bot?start=a1b2c3d4e5f6a7b8c9d0e1f2";
const base = { owner_name: "ناصر", owner_phone: "01001234567", owner_email: null, tg_linked: false, tg_username: null, tg_linked_at: null,
  group_linked: false, group_title: null, group_linked_at: null, tg_last_error: null, tg_last_error_at: null, tg_last_sent_at: null,
  bot_ready: true, bot_username: "Nizam_Taxes_bot", is_owner: true };

let contact: any;
let status: any;
beforeEach(() => {
  contact = { ...base };
  status = { owner_linked: false, group_linked: false, docs_enabled: false, daily_report_enabled: false, plan_daily_report: true };
  rpc.mockReset();
  rpc.mockImplementation((name: string) => Promise.resolve(
    name === "tg_company_link_start" ? { data: { url: LINK, expires_at: new Date(Date.now() + 86400000).toISOString() }, error: null }
      : name === "tg_link_status" ? { data: status, error: null }
      : { data: contact, error: null }));
});

describe("ربط تليجرام بـ QR واحد (0402, owner 2026-12-17)", () => {
  it("no old 6-digit steps; one QR card with the four lines", async () => {
    render(<OwnerContactTelegram />);
    await screen.findByTestId("tg-company-qr");
    expect(screen.queryByTestId("tg-owner-steps")).toBeNull();
    expect(screen.queryByTestId("tg-group-steps")).toBeNull();
    expect(screen.queryByRole("button", { name: /اربط تليجرامك/ })).toBeNull();
    for (const k of ["owner", "group", "docs", "daily"]) expect(screen.getByTestId(`tg-row-${k}`)).toBeTruthy();
  });

  it("«اعرض QR الربط» → QR, open Telegram, WhatsApp to the saved mobile, 24-hour note", async () => {
    render(<OwnerContactTelegram />);
    fireEvent.click(await screen.findByTestId("tg-company-make"));
    const box = await screen.findByTestId("tg-company-link");
    expect(rpc).toHaveBeenCalledWith("tg_company_link_start");
    expect(box.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,QR");
    expect(screen.getByRole("link", { name: /افتح تليجرام/ }).getAttribute("href")).toBe(LINK);
    expect(screen.getByRole("link", { name: /ابعته واتساب/ }).getAttribute("href")).toMatch(/^https:\/\/wa\.me\/201001234567\?text=/);
    expect(box.textContent).toContain("صالح لحد");
  });

  it("the page notices owner + group by itself and the QR goes away", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<OwnerContactTelegram />);
    fireEvent.click(await screen.findByTestId("tg-company-make"));
    await screen.findByTestId("tg-company-link");
    contact = { ...base, tg_linked: true, tg_username: "nasser", group_linked: true, group_title: "الشركة" };
    status = { ...status, owner_linked: true, group_linked: true, docs_enabled: true, daily_report_enabled: true };
    await act(async () => { vi.advanceTimersByTime(3100); });
    expect(await screen.findByTestId("tg-owner-done")).toBeTruthy();
    expect(screen.queryByTestId("tg-company-link")).toBeNull();
    expect(screen.queryByTestId("tg-company-make")).toBeNull();
    vi.useRealTimers();
  });

  it("a manager (not the owner) sees the state but can't make a link", async () => {
    contact = { ...base, is_owner: false };
    render(<OwnerContactTelegram />);
    await screen.findByTestId("tg-company-qr");
    expect(screen.queryByTestId("tg-company-make")).toBeNull();
  });

  it("group linked: a switch sends every document to the group (0268) and shows today's count", async () => {
    contact = { ...base, group_linked: true, group_title: "فواتير A&N" };
    status = { owner_linked: false, group_linked: true, docs_enabled: true, docs_sent_today: 7, docs_failed: 0 };
    render(<OwnerContactTelegram />);
    const box = await screen.findByTestId("tg-docs");
    expect(box.textContent).toContain("تم إرساله اليوم: 7");
    fireEvent.click(screen.getByRole("switch", { name: /أرسل كل المستندات/ }));
    await act(async () => { await Promise.resolve(); });
    expect(rpc).toHaveBeenCalledWith("tg_docs_set", { p_enabled: false });
  });
});
