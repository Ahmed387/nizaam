import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

let saved: unknown = undefined;
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: () => { const q: any = { select: () => q, eq: () => q, limit: () => q, maybeSingle: async () => ({ data: saved === undefined ? null : { value: saved }, error: null }) }; return q; } },
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ tenantId: "t1" }), useAuthMaybe: () => ({ tenantId: "t1" }) }));

import { OptionHint } from "./OptionHint";
import { __resetOptionHints, setOptionHintsLocal } from "@/lib/optionHints";

describe("OptionHint (i)", () => {
  beforeEach(() => { __resetOptionHints(); saved = undefined; });

  it("shows the (i); a click opens what the choice does and the example, without picking the choice", async () => {
    const pick = vi.fn();
    render(<button onClick={pick}>اختيار <OptionHint title="الحد فقط" text="المتاح = الباقي من الحد" example="الحد 60,000 → المتاح 40,000" /></button>);
    const i = await screen.findByLabelText("شرح: الحد فقط");
    fireEvent.click(i);
    expect(pick).not.toHaveBeenCalled();
    expect(await screen.findByText("المتاح = الباقي من الحد")).toBeTruthy();
    expect(screen.getByText(/الحد 60,000/)).toBeTruthy();
  });

  it("is hidden when the owner switched it off, and follows the switch at once", async () => {
    saved = { enabled: false };
    render(<OptionHint title="x" text="y" />);
    await waitFor(() => expect(screen.queryByLabelText("شرح: x")).toBeNull());
    setOptionHintsLocal(true);
    expect(await screen.findByLabelText("شرح: x")).toBeTruthy();
  });
});
