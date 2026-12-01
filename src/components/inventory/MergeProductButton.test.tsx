import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const auth = { isOwner: true, tenantId: "t1" };
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a), from: () => ({}) } }));

import { MergeProductButton } from "./MergeProductButton";

const CANDS = { mode: "similar", words: ["سخان"], results: [
  { sku: "273", name: "سخان ميكانيكال 50 لتر هيرو عادى", legacy_code: null, branches: 3, branch_names: "سكة، شلبى، عبدالمنعم",
    quantity: -37, selling_price: 4200, documents: 12, shared_words: 3 },
] };
const PREVIEW = {
  from: { sku: "273", name: "سخان ميكانيكال 50 لتر هيرو عادى", rows: 3 },
  into: { sku: "1412", name: "سخان ميكانيكال باكرة تحكم 50 لتر هيرو", rows: 3 },
  after: { sku: "1412", name: "سخان ميكانيكال باكرة تحكم 50 لتر هيرو", min_stock_level: 2, low_stock_alert: 0,
           old_code_in_legacy: true, legacy_rows: 3, legacy_full: 0 },
  branches: [{ branch_id: "b1", branch_name: "معرض سكة تلة", had_from: true, had_into: true, from_qty: -37, into_qty: 38,
               from_avg: 4000, into_avg: 3900, value_before: -1800, qty_after: 1, avg_after: 3950, value_after: 3950 }],
  months: [{ month: "2026-03", lines: 4, cogs_change: 400, profit_change: -400, distributed: false }],
  profit_change: -400, recost: null, moved: { invoice_items: 12, stock_movements: 20 }, ok: true, problems: [], applied: false,
};

const show = () => render(<MemoryRouter><MergeProductButton sku="1412" name="سخان ميكانيكال باكرة تحكم 50 لتر هيرو" me={{ documents: 40, quantity: 38 }} /></MemoryRouter>);

describe("«دمج صنف تاني» (0298)", () => {
  beforeEach(() => {
    auth.isOwner = true;
    rpc.mockReset();
    rpc.mockImplementation((name: string, args: any) => {
      if (name === "merge_product_candidates") return Promise.resolve({ data: CANDS, error: null });
      if (name === "merge_products") return Promise.resolve({ data: { ...PREVIEW, applied: !!args.p_apply }, error: null });
      return Promise.resolve({ data: null, error: null });
    });
  });

  it("is the owner's only", () => {
    auth.isOwner = false;
    show();
    expect(screen.queryByRole("button", { name: /دمج صنف تاني/ })).toBeNull();
  });

  it("lists similar codes, previews with the chosen min level, then confirms the same call with p_apply", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /دمج صنف تاني/ }));
    await screen.findByRole("button", { name: /سخان ميكانيكال 50 لتر هيرو عادى/ });
    expect(document.body.textContent).toContain("اسمها قريب");
    expect(rpc).toHaveBeenCalledWith("merge_product_candidates", { p_sku: "1412", p_query: null });
    fireEvent.click(screen.getByRole("button", { name: /سخان ميكانيكال 50 لتر هيرو عادى/ }));
    // this code has more documents → it stays
    expect(screen.getByText("كود 273")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("الحد الأدنى"), { target: { value: "٢" } });
    fireEvent.click(screen.getByRole("button", { name: "معاينة قبل الدمج" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("merge_products", {
      p_from_sku: "273", p_into_sku: "1412", p_apply: false, p_name: "سخان ميكانيكال باكرة تحكم 50 لتر هيرو",
      p_min_level: 2, p_low_alert: null,
    }));
    expect(await screen.findByText("مارس 2026")).toBeInTheDocument();
    expect(screen.getByText("سطور فواتير بيع")).toBeInTheDocument();
    expect(screen.getByText(/273 هيتحط في خانة «الكود القديم»/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "تأكيد الدمج" }));
    await waitFor(() => expect(rpc).toHaveBeenLastCalledWith("merge_products", expect.objectContaining({ p_apply: true, p_from_sku: "273" })));
  });

  it("a refused preview shows why and offers no confirm", async () => {
    rpc.mockImplementation((name: string) => name === "merge_product_candidates"
      ? Promise.resolve({ data: CANDS, error: null })
      : Promise.resolve({ data: { ...PREVIEW, ok: false, problems: [{ kind: "distributed", text: "الدمج هيغيّر تكلفة مبيعات في شهر أرباحه تم توزيعها على الشركاء: 2026-03" }] }, error: null }));
    show();
    fireEvent.click(screen.getByRole("button", { name: /دمج صنف تاني/ }));
    fireEvent.click(await screen.findByRole("button", { name: /سخان ميكانيكال 50 لتر هيرو عادى/ }));
    fireEvent.click(screen.getByRole("button", { name: "اعكس (مين يفضل)" }));
    fireEvent.click(screen.getByRole("button", { name: "معاينة قبل الدمج" }));
    expect(await screen.findByText(/أرباحه تم توزيعها على الشركاء/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "تأكيد الدمج" })).toBeNull();
    expect(rpc).toHaveBeenCalledWith("merge_products", expect.objectContaining({ p_from_sku: "1412", p_into_sku: "273" }));
  });
});
