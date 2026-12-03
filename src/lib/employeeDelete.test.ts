import { describe, it, expect, vi, beforeEach } from "vitest";

const invoke = vi.fn();
let stillThere: any = null;
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: { invoke: (...a: unknown[]) => invoke(...a) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: stillThere, error: null }) }) }) }),
  },
}));

import { deleteEmployee, deleteErrorText } from "./employeeDelete";

describe("deleteEmployee — a failed delete always says why, in Arabic (owner 2026-12-03)", () => {
  beforeEach(() => { invoke.mockReset(); stillThere = null; });

  it("success only when the employee is really gone", async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null });
    expect(await deleteEmployee("e1")).toEqual({ ok: true });
  });

  it("the server said ok but the employee is still there → an error, never «تم الحذف»", async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null });
    stillThere = { id: "e1" };
    const r = await deleteEmployee("e1");
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error).toMatch(/لم يتم الحذف/);
  });

  it("the server's own Arabic reason is shown (read from the error body of a non-2xx answer)", async () => {
    const body = () => Promise.resolve(JSON.stringify({ error: "هذا الحساب مرتبط بشريك — احذفه من شاشة الشركاء الأول" }));
    const context = { text: body, clone: () => ({ text: body }) };
    invoke.mockResolvedValue({ data: null, error: { message: "Edge Function returned a non-2xx status code", context } });
    stillThere = { id: "e1" };
    const r = await deleteEmployee("e1");
    expect(r).toEqual({ ok: false, error: "لم يتم الحذف: هذا الحساب مرتبط بشريك — احذفه من شاشة الشركاء الأول" });
  });

  it("a kept login account comes back as a warning", async () => {
    invoke.mockResolvedValue({ data: { ok: true, warning: "تم حذف الموظف، لكن حساب الدخول ما زال موجوداً: x" }, error: null });
    expect(await deleteEmployee("e1")).toEqual({ ok: true, warning: "تم حذف الموظف، لكن حساب الدخول ما زال موجوداً: x" });
  });
});

describe("deleteErrorText — English server text becomes Arabic", () => {
  it.each([
    ["Unauthorized", /انتهت الجلسة/],
    ["Forbidden — owner/admin only", /للمالك أو المدير فقط/],
    ["Failed to send a request to the Edge Function", /تعذر الاتصال بالخادم/],
    ["Edge Function returned a non-2xx status code", /رفض الخادم الطلب/],
    ['update or delete on table "employees" violates foreign key constraint "x" on table "salaries"', /مرتبط بسجلات/],
  ])("%s", (raw, re) => {
    expect(deleteErrorText(raw)).toMatch(/^لم يتم الحذف: /);
    expect(deleteErrorText(raw)).toMatch(re);
  });

  it("Arabic text is kept as it is", () => {
    expect(deleteErrorText("الموظف غير موجود")).toBe("لم يتم الحذف: الموظف غير موجود");
  });
});
