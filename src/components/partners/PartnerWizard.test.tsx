import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
const rpc = vi.fn();
const invoke = vi.fn();
const table = (rows: unknown[]) => {
  const q: any = { select: () => q, eq: () => q, not: () => q, order: () => Promise.resolve({ data: rows, error: null }),
    then: (r: any) => Promise.resolve({ data: rows, error: null }).then(r) };
  return q;
};
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...a: unknown[]) => rpc(...a),
    functions: { invoke: (...a: unknown[]) => invoke(...a) },
    from: (t: string) => table(t === "employees" ? [{ id: "e1", name: "م/محمد ناصر" }, { id: "e2", name: "أحمد" }]
      : t === "equity_partners" ? [{ employee_id: "e2" }] : [{ id: "b1", name: "سكة تلة" }]),
  },
}));

const nav = vi.fn();
vi.mock("react-router-dom", () => ({ useNavigate: () => nav }));

import { PartnerWizard } from "./PartnerWizard";

const pick = (t: string) => fireEvent.click(screen.getByText(t));

describe("«شريك جديد» wizard (agreed steps)", () => {
  beforeEach(() => {
    rpc.mockReset(); invoke.mockReset(); nav.mockReset(); sessionStorage.clear();
    rpc.mockResolvedValue({ data: "p1", error: null });
    invoke.mockResolvedValue({ data: { ok: true }, error: null });
  });

  it("step 1 «موظف وشريك» / «شريك فقط», then the second choice", () => {
    render(<PartnerWizard onClose={() => {}} onDone={() => {}} />);
    expect(screen.getByText("موظف وشريك")).toBeInTheDocument();
    expect(screen.getByText("شريك فقط")).toBeInTheDocument();
    expect(screen.queryByText("موظف موجود بالفعل")).toBeNull();
    pick("موظف وشريك");
    expect(screen.getByText("موظف موجود بالفعل")).toBeInTheDocument();
    expect(screen.getByText("موظف وشريك جديد")).toBeInTheDocument();
    pick("شريك فقط");
    expect(screen.getByText("بحساب إلكتروني")).toBeInTheDocument();
    expect(screen.getByText("بدون حساب")).toBeInTheDocument();
  });

  it("«بحساب إلكتروني»: account details + the fields; saves the partner with «يُحاسَب من», then makes his account", async () => {
    const done = vi.fn();
    render(<PartnerWizard onClose={() => {}} onDone={done} />);
    pick("شريك فقط"); pick("بحساب إلكتروني");
    fireEvent.change(screen.getByLabelText("البريد الإلكتروني"), { target: { value: "Naser@Gmail.com" } });
    fireEvent.change(screen.getByLabelText("كلمة السر"), { target: { value: "abc12345" } });
    fireEvent.change(screen.getByLabelText("رقم الدخول"), { target: { value: "٠١٠١٢٣٤٥٦٧٨" } });
    fireEvent.change(screen.getByLabelText("الاسم في شاشة الشريك"), { target: { value: "الحاج ناصر" } });
    fireEvent.change(screen.getByLabelText("بداية الشراكة"), { target: { value: "2026-01-01" } });
    fireEvent.change(screen.getByLabelText("يُحاسَب من متى"), { target: { value: "2026-03-01" } });
    fireEvent.click(screen.getByRole("button", { name: "أضف" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("partner-account", { body: { partner_id: "p1", email: "naser@gmail.com", password: "abc12345", phone: "01012345678" } }));
    expect(rpc).toHaveBeenCalledWith("save_partner", expect.objectContaining({ p: expect.objectContaining({
      role_kind: "partner", name: "الحاج ناصر", start_date: "2026-01-01", accounting_from: "2026-03-01" }) }));
    expect(done).toHaveBeenCalledWith("p1");
  });

  it("«بدون حساب» makes no account; «يُحاسَب من» before the start is refused before anything is saved", async () => {
    render(<PartnerWizard onClose={() => {}} onDone={() => {}} />);
    pick("شريك فقط"); pick("بدون حساب");
    expect(screen.queryByLabelText("البريد الإلكتروني")).toBeNull();
    fireEvent.change(screen.getByLabelText("الاسم في شاشة الشريك"), { target: { value: "س" } });
    fireEvent.change(screen.getByLabelText("بداية الشراكة"), { target: { value: "2026-05-01" } });
    fireEvent.change(screen.getByLabelText("يُحاسَب من متى"), { target: { value: "2026-04-01" } });
    fireEvent.click(screen.getByRole("button", { name: "أضف" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(rpc).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("يُحاسَب من متى"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "أضف" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    expect(invoke).not.toHaveBeenCalled();
  });

  it("«موظف موجود بالفعل»: pick him, his name is the default on the partner screen; after «ضيف» → «تحديد حصة التشغيل»", async () => {
    const setPay = vi.fn();
    render(<PartnerWizard onClose={() => {}} onDone={() => {}} onSetPay={setPay}
      resume={{ employeeId: "e1", draft: { name: "", start_date: "2026-02-01", accounting_from: "", notes: "" } }} />);
    await waitFor(() => expect((screen.getByLabelText("الاسم في شاشة الشريك") as HTMLInputElement).value).toBe("م/محمد ناصر"));
    fireEvent.change(screen.getByLabelText("الاسم في شاشة الشريك"), { target: { value: "محمد" } });
    fireEvent.click(screen.getByRole("button", { name: "أضف" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "تحديد حصة التشغيل" })).toBeInTheDocument());
    expect(rpc).toHaveBeenCalledWith("save_partner", expect.objectContaining({ p: expect.objectContaining({
      role_kind: "employee_partner", employee_id: "e1", name: "محمد", start_date: "2026-02-01" }) }));
    fireEvent.click(screen.getByRole("button", { name: "تحديد حصة التشغيل" }));
    expect(setPay).toHaveBeenCalledWith("p1");
  });

  it("«موظف وشريك جديد»: keeps what was typed and goes to the employees page to make him (nothing saved yet)", () => {
    const close = vi.fn();
    render(<PartnerWizard onClose={close} onDone={() => {}} />);
    pick("موظف وشريك"); pick("موظف وشريك جديد");
    expect(screen.queryByLabelText("الموظف")).toBeNull();
    fireEvent.change(screen.getByLabelText("الاسم في شاشة الشريك"), { target: { value: "كريم" } });
    fireEvent.change(screen.getByLabelText("يُحاسَب من متى"), { target: { value: "2099-01-01" } });
    fireEvent.click(screen.getByRole("button", { name: "أضف — وأنشئ له حساب موظف" }));
    expect(rpc).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
    expect(nav).toHaveBeenCalledWith(expect.stringMatching(/^\/admin\/employees\?new=1&for_partner=1&name=/));
    expect(JSON.parse(sessionStorage.getItem("partner-wizard-draft") ?? "{}")).toMatchObject({ name: "كريم", accounting_from: "2099-01-01" });
    expect(close).toHaveBeenCalled();
  });
});
