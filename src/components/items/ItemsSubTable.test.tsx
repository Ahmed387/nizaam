import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ItemsSubTable } from "./ItemsSubTable";
import type { SubLine } from "@/lib/subTableLines";

let canProfit = true;
vi.mock("@/lib/netProfitAccess", () => ({ useCanViewNetProfit: () => canProfit }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ can: () => true, isAdmin: false, isOwner: false }) }));
vi.mock("@/contexts/PermCustomize", () => ({
  useCurrentPermPage: () => null,
  usePermCustomize: () => ({ active: false, preview: false }),
  autoPartId: (p: string, l: string) => `${p}_${l}`,
}));
vi.mock("@/components/PermTable", () => ({ PermTable: ({ noFilter: _n, ...p }: any) => <table {...p} /> }));
vi.mock("@/lib/export", () => ({ exportToExcel: vi.fn(), printReport: vi.fn() }));

const lines: SubLine[] = [
  { id: "a", productId: "p1", name: "زيت", qty: 2, price: 100, total: 200, profit: 50, after: 8 },
  { id: "b", productId: "p2", name: "سكر", qty: 1, price: 90, total: 90, profit: null, after: null },
];

beforeEach(() => { canProfit = true; });

describe("ItemsSubTable", () => {
  it("shows the columns in order for someone allowed to see profit", () => {
    render(<ItemsSubTable lines={lines} title="t" />);
    const heads = screen.getAllByRole("columnheader").map((h) => h.textContent?.trim());
    expect(heads).toEqual(["#", "تحديد", "الصنف / المنتج", "الكمية", "سعر البيع بعد الخصم", "تكلفة القطعة وقت البيع", "الربح", "الكمية المتاحة بعد", "السعر", "الإجمالي"]);
  });

  it("IN47513: the screen sold after its share of the 350 discount, against the cost of 1/9 — the loss reads on one line", () => {
    const tv: SubLine[] = [{ id: "s", productId: "p", name: "شاشة 32 فريش 32LH223", qty: 1, price: 5600, total: 5589.3, profit: -165.48, after: 3, net: 5589.3, unitCost: 5754.78 }];
    render(<ItemsSubTable lines={tv} title="t" />);
    const row = screen.getAllByRole("row")[1];
    const cells = Array.from(row.querySelectorAll("td")).map((c) => c.textContent ?? "");
    expect(cells[4]).toContain("5,589.30");
    expect(cells[5]).toContain("5,754.78");
    expect(cells[6]).toContain("165.48");
  });

  it("removes the profit column entirely without net_profit.view (no «غير مصرح» text)", () => {
    canProfit = false;
    render(<ItemsSubTable lines={lines} title="t" />);
    expect(screen.queryByText("الربح")).toBeNull();
    expect(screen.queryByText("غير مصرح")).toBeNull();
    expect(screen.queryByText("تكلفة القطعة وقت البيع")).toBeNull();
    expect(screen.queryByText("سعر البيع بعد الخصم")).toBeNull();
    expect(screen.getAllByRole("columnheader")).toHaveLength(7);
  });

  it("shows «—» for unknown profit / stock", () => {
    render(<ItemsSubTable lines={lines} title="t" />);
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(2);
  });

  it("sums the ticked lines, select-all ticks everything", () => {
    render(<ItemsSubTable lines={lines} title="t" />);
    fireEvent.click(screen.getByLabelText("تحديد زيت"));
    expect(screen.getByTestId("sub-sum").textContent).toContain("الكمية 2");
    fireEvent.click(screen.getByLabelText("تحديد الكل"));
    expect(screen.getByTestId("sub-sum").textContent).toContain("المحدد: 2");
  });

  it("the pickers variant has no profit / stock-after column", () => {
    render(<ItemsSubTable lines={lines} title="t" withProfit={false} withAfter={false} />);
    const heads = screen.getAllByRole("columnheader").map((h) => h.textContent?.trim());
    expect(heads).toEqual(["#", "تحديد", "الصنف / المنتج", "الكمية", "السعر", "الإجمالي"]);
  });
});
