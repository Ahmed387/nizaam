import { describe, it, expect, vi, beforeEach } from "vitest";

const info = vi.fn();
const error = vi.fn();
vi.mock("sonner", () => ({ toast: { info: (...a: unknown[]) => info(...a), error: (...a: unknown[]) => error(...a) } }));

const realFetch = vi.fn();
(window as any).fetch = realFetch;

import { isViewAsBlocked, setViewAsGuard, viewAsBlockedText } from "./viewAs";
import { rpcErrorText } from "./rpcError";

const API = "https://x.supabase.co";

describe("«اكشف حساب» — read only for the owner (owner 2026-12-19)", () => {
  beforeEach(() => { realFetch.mockReset(); info.mockReset(); setViewAsGuard(null); });

  it("the server's read-only refusal reads as «يقدر يعمل الخطوة دي — ماتنفذتش»", () => {
    expect(isViewAsBlocked({ code: "25006", message: "cannot execute INSERT in a read-only transaction" })).toBe(true);
    expect(isViewAsBlocked({ code: "42501", message: "x" })).toBe(false);
    expect(rpcErrorText({ code: "25006", message: "cannot execute INSERT in a read-only transaction" }, "حفظ")).toContain("وضع «اكشف حساب»");
  });

  it("outside the mode nothing is touched", async () => {
    realFetch.mockResolvedValue(new Response("{}", { status: 200 }));
    setViewAsGuard("محمد طه");
    setViewAsGuard(null);
    await window.fetch(`${API}/functions/v1/manage-viewer`, { method: "POST" });
    expect(realFetch).toHaveBeenCalledTimes(1);
  });

  it("edge functions and uploads are refused in the browser; reads go through", async () => {
    realFetch.mockResolvedValue(new Response("[]", { status: 200 }));
    setViewAsGuard("محمد طه");
    const fn = await window.fetch(`${API}/functions/v1/manage-viewer`, { method: "POST" });
    expect(fn.status).toBe(403);
    expect((await fn.json()).message).toBe(viewAsBlockedText("محمد طه"));
    const up = await window.fetch(`${API}/storage/v1/object/product-images/a.webp`, { method: "POST" });
    expect(up.status).toBe(403);
    expect(realFetch).not.toHaveBeenCalled();
    await window.fetch(`${API}/rest/v1/products?select=*`);
    await window.fetch(`${API}/storage/v1/object/sign/product-images`, { method: "POST" });
    expect(realFetch).toHaveBeenCalledTimes(2);
  });

  it("a write the server refused comes back with the view-as words for the screen", async () => {
    realFetch.mockResolvedValue(new Response(JSON.stringify({ code: "25006", message: "cannot execute INSERT in a read-only transaction" }), { status: 400, headers: { "Content-Type": "application/json" } }));
    setViewAsGuard("محمد طه");
    const res = await window.fetch(`${API}/rest/v1/rpc/process_sale_full`, { method: "POST" });
    const j = await res.json();
    expect(j.code).toBe("25006");
    expect(j.message).toContain("«محمد طه» يقدر يعمل الخطوة دي");
  });
});
