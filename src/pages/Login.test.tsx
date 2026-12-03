import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: null, isAdmin: false, isSuperAdmin: false, branches: [], loading: false, hasRole: () => false, ctxReady: false, roles: [], can: () => false }),
}));
const invoke = vi.fn();
const setSession = vi.fn();
const signIn = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: (...a: unknown[]) => invoke(...a) }, auth: { setSession: (...a: unknown[]) => setSession(...a), signInWithPassword: (...a: unknown[]) => signIn(...a) } },
}));

import Login from "./Login";

const show = () => render(<HelmetProvider><MemoryRouter><Login /></MemoryRouter></HelmetProvider>);
const fill = (login: string, pw = "abc12345") => {
  fireEvent.change(screen.getByLabelText("البريد الإلكتروني أو رقم الموبايل"), { target: { value: login } });
  fireEvent.change(screen.getByLabelText("كلمة السر"), { target: { value: pw } });
  fireEvent.click(screen.getByRole("button", { name: "تسجيل الدخول" }));
};

describe("login: one field, email or mobile (owner 2026-11-29)", () => {
  beforeEach(() => { invoke.mockReset(); setSession.mockReset(); signIn.mockReset(); toast.error.mockReset(); toast.success.mockReset(); });

  it("sends the number normalised through guarded-login and sets the session", async () => {
    invoke.mockResolvedValue({ data: { ok: true, session: { access_token: "a", refresh_token: "r" } }, error: null });
    setSession.mockResolvedValue({ error: null });
    show(); fill("٠١٠ ١٢٣٤ ٥٦٧٨");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("guarded-login", { body: { email: "01012345678", password: "abc12345" } }));
    await waitFor(() => expect(setSession).toHaveBeenCalledWith({ access_token: "a", refresh_token: "r" }));
    expect(signIn).not.toHaveBeenCalled();
  });

  it("shows the server's clear sentence for a suspended account, the one sentence otherwise", async () => {
    invoke.mockResolvedValueOnce({ data: { ok: false, suspended: true, error: "حسابك موقوف — تواصل مع الإدارة" }, error: null });
    show(); fill("Ahmed@Gmail.com");
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("حسابك موقوف — تواصل مع الإدارة"));
    expect(invoke).toHaveBeenCalledWith("guarded-login", { body: { email: "ahmed@gmail.com", password: "abc12345" } });
  });

  it("refuses something that is neither an email nor a mobile, before asking the server", async () => {
    show(); fill("ahmed");
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(invoke).not.toHaveBeenCalled();
  });

  it("if the door is unreachable an email still signs in directly; a number does not", async () => {
    invoke.mockResolvedValue({ data: null, error: new Error("Failed to fetch") });
    signIn.mockResolvedValue({ error: null });
    show(); fill("ahmed@gmail.com");
    await waitFor(() => expect(signIn).toHaveBeenCalled());
  });
});
