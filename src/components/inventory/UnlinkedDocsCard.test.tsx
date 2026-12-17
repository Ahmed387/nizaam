import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: any[]) => rpc(...a) } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { UnlinkedDocsCard } from "./UnlinkedDocsCard";

const doc = { item_id: "i1", code: "1239", name: "صنف", difference: 2, kind: "purchase" as const, doc_id: "d1", number: "PO25287", at: "2026-12-16", effect: 2 };

describe("UnlinkedDocsCard (0404)", () => {
  it("nothing to answer → nothing shown", () => {
    const { container } = render(<UnlinkedDocsCard docs={[]} canEdit onDone={() => {}} />);
    expect(container.innerHTML).toBe("");
  });
  it("«حركة عادية» marks the document and reloads", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const done = vi.fn();
    render(<UnlinkedDocsCard docs={[doc]} canEdit onDone={done} />);
    expect(screen.getByText("PO25287")).toBeTruthy();
    fireEvent.click(screen.getByTestId("unlinked-normal-d1"));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(rpc).toHaveBeenCalledWith("count_mark_doc_normal", { p_item: "i1", p_kind: "purchase", p_doc: "d1", p_undo: false });
  });
  it("«اربطه بالجرد» uses the 0353 link", async () => {
    rpc.mockReset(); rpc.mockResolvedValue({ data: { effect: 2, number: "PO25287", difference: 0 }, error: null });
    const done = vi.fn();
    render(<UnlinkedDocsCard docs={[doc]} canEdit onDone={done} />);
    fireEvent.click(screen.getByTestId("unlinked-link-d1"));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(rpc).toHaveBeenCalledWith("inventory_item_link_doc", { p_item: "i1", p_kind: "purchase", p_doc: "d1" });
  });
  it("without the review permission there are no buttons", () => {
    render(<UnlinkedDocsCard docs={[doc]} canEdit={false} onDone={() => {}} />);
    expect(screen.queryByTestId("unlinked-link-d1")).toBeNull();
  });
});
