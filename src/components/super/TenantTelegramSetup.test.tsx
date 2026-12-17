import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("qrcode", () => ({ default: { toDataURL: vi.fn(() => Promise.resolve("data:image/png;base64,QR")) } }));
const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { TenantTelegramSetup } from "./TenantTelegramSetup";

const LINK = "https://t.me/Nizam_Taxes_bot?start=a1b2c3d4e5f6a7b8c9d0e1f2";
const base = {
  bot_ready: true, bot_username: "Nizam_Taxes_bot", group_linked: false, group_title: null, tg_linked: false, tg_username: null,
  docs_enabled: false, daily_report_enabled: false, owner_name: "ناصر", owner_phone: "01001234567", plan_daily_report: true,
  docs_sent_today: 0, docs_failed: 0, waiting: null,
};
let ops: any;
beforeEach(() => {
  ops = { ...base };
  rpc.mockReset();
  rpc.mockImplementation((name: string, args: any) => {
    if (name === "super_tg_company_link") return Promise.resolve({ data: { url: LINK, expires_at: new Date(Date.now() + 86400000).toISOString() }, error: null });
    if (name === "super_tg_docs_set") { ops = { ...ops, docs_enabled: args.p_enabled }; return Promise.resolve({ data: ops, error: null }); }
    if (name === "super_tg_daily_set") { ops = { ...ops, daily_report_enabled: args.p_enabled }; return Promise.resolve({ data: ops, error: null }); }
    return Promise.resolve({ data: ops, error: null }); // super_tenant_ops_get
  });
});

describe("تليجرام الشركة عند صاحب المنصة — QR واحد (0402)", () => {
  it("0 of 4, the QR of THIS company from super_tg_company_link, WhatsApp to the owner's mobile", async () => {
    render(<TenantTelegramSetup tenantId="t1" />);
    expect((await screen.findByTestId("tg-setup-progress")).textContent).toContain("0 من 4");
    fireEvent.click(screen.getByTestId("tg-company-make"));
    await screen.findByTestId("tg-company-link");
    expect(rpc).toHaveBeenCalledWith("super_tg_company_link", { p_tenant: "t1" });
    expect(screen.getByRole("link", { name: /ابعته واتساب/ }).getAttribute("href")).toMatch(/^https:\/\/wa\.me\/201001234567\?text=/);
  });

  it("documents wait for the group; daily waits for the owner", async () => {
    render(<TenantTelegramSetup tenantId="t1" />);
    expect((await screen.findByTestId("tg-step-docs")).textContent).toContain("اربط المجموعة الأول");
    expect(screen.getByTestId("tg-step-daily").textContent).toContain("اربط تليجرام صاحب الشركة الأول");
  });

  it("once linked by the QR the page shows it by itself (4 of 4)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<TenantTelegramSetup tenantId="t1" />);
    fireEvent.click(await screen.findByTestId("tg-company-make"));
    await screen.findByTestId("tg-company-link");
    ops = { ...base, tg_linked: true, group_linked: true, docs_enabled: true, daily_report_enabled: true };
    await act(async () => { vi.advanceTimersByTime(3100); });
    expect((await screen.findByTestId("tg-setup-progress")).textContent).toContain("4 من 4");
    expect(screen.queryByTestId("tg-company-link")).toBeNull();
    vi.useRealTimers();
  });

  it("the platform owner can still switch documents off", async () => {
    ops = { ...base, tg_linked: true, group_linked: true, docs_enabled: true };
    render(<TenantTelegramSetup tenantId="t1" />);
    await screen.findByTestId("tg-step-docs");
    fireEvent.click(screen.getByRole("switch", { name: /أرسل كل المستندات/ }));
    await act(async () => { await Promise.resolve(); });
    expect(rpc).toHaveBeenCalledWith("super_tg_docs_set", { p_tenant: "t1", p_enabled: false });
  });
});
