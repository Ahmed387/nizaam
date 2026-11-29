import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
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

import { PartnerWizard } from "./PartnerWizard";

describe("«شريك جديد» wizard", () => {
  beforeEach(() => {
    rpc.mockReset(); invoke.mockReset();
    rpc.mockResolvedValue({ data: "p1", error: null });
    invoke.mockResolvedValue({ data: { ok: true }, error: null });
  });

  it("shows the four cases", () => {
    render(<PartnerWizard onClose={() => {}} onDone={() => {}} />);
    for (const t of ["موظف موجود", "موظف جديد + شريك", "شريك بحساب", "شريك من غير حساب"]) expect(screen.getByText(t)).toBeInTheDocument();
  });

  it("«شريك بحساب»: saves the partner, then makes his account with the one account form", async () => {
    const done = vi.fn();
    render(<PartnerWizard onClose={() => {}} onDone={done} />);
    fireEvent.click(screen.getByText("شريك بحساب"));
    fireEvent.change(screen.getByLabelText("الاسم"), { target: { value: "الحاج ناصر" } });
    fireEvent.change(screen.getByLabelText("الإيميل"), { target: { value: "Naser@Gmail.com" } });
    fireEvent.change(screen.getByLabelText("كلمة السر"), { target: { value: "abc12345" } });
    fireEvent.change(screen.getByLabelText("رقم الدخول"), { target: { value: "٠١٠١٢٣٤٥٦٧٨" } });
    fireEvent.click(screen.getByRole("button", { name: "ضيف الشريك" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("partner-account", { body: { partner_id: "p1", email: "naser@gmail.com", password: "abc12345", phone: "01012345678" } }));
    expect(rpc).toHaveBeenCalledWith("save_partner", expect.objectContaining({ p: expect.objectContaining({ role_kind: "partner", name: "الحاج ناصر" }) }));
    expect(done).toHaveBeenCalledWith("p1");
  });

  it("«شريك من غير حساب» makes no account; a weak password is refused before anything is saved", async () => {
    render(<PartnerWizard onClose={() => {}} onDone={() => {}} />);
    fireEvent.click(screen.getByText("شريك بحساب"));
    fireEvent.change(screen.getByLabelText("الاسم"), { target: { value: "س" } });
    fireEvent.change(screen.getByLabelText("الإيميل"), { target: { value: "s@x.com" } });
    fireEvent.change(screen.getByLabelText("كلمة السر"), { target: { value: "123" } });
    fireEvent.click(screen.getByRole("button", { name: "ضيف الشريك" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(rpc).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("شريك من غير حساب"));
    fireEvent.click(screen.getByRole("button", { name: "ضيف الشريك" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    expect(invoke).not.toHaveBeenCalled();
  });
});
