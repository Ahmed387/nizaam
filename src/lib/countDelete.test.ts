import { describe, expect, it } from "vitest";
import { cancelKindLabel, inView, isCancelledCount, opsSummary, stockValueBack } from "./countDelete";

describe("0416 «الجرود النشطة / الملغاة» + «مسح الجرد»", () => {
  it("a cancelled or deleted count lives only in «الجرود الملغاة»", () => {
    for (const s of ["counting", "reviewing", "pending_approval", "closed"]) {
      expect(inView({ status: s }, "active")).toBe(true);
      expect(inView({ status: s }, "cancelled")).toBe(false);
    }
    expect(isCancelledCount({ status: "cancelled" })).toBe(true);
    expect(inView({ status: "cancelled" }, "cancelled")).toBe(true);
    expect(inView({ status: "cancelled" }, "active")).toBe(false);
  });
  it("names a deleted count «ممسوح» and a cancelled one «ملغى»", () => {
    expect(cancelKindLabel("deleted")).toBe("ممسوح");
    expect(cancelKindLabel("cancelled")).toBe("ملغى");
    expect(cancelKindLabel(null)).toBe("ملغى");
  });
  it("sums the operations after the approval by kind for the first warning", () => {
    const ops = [{ kind: "بيع", doc: "IN1", at: "", item: "a", qty: -1 }, { kind: "بيع", doc: "IN2", at: "", item: "b", qty: -2 },
      { kind: "شراء", doc: null, at: "", item: "a", qty: 3 }];
    expect(opsSummary(ops)).toBe("2 بيع، 1 شراء");
    expect(opsSummary([])).toBe("");
  });
  it("reads the stock value that comes back from the inventory lines of the reversal entries", () => {
    const line = (code: string, debit: number, credit: number) => ({ code, account: code, debit, credit, description: null });
    // the سكة dry run: shortage 993,232.09 reversed (Dr 1300), surplus 1,004,684.65 reversed (Cr 1300)
    const entries = [{ number: "JRDX-1", date: "2026-12-19", description: "", lines: [line("5600", 0, 993232.09), line("1300", 993232.09, 0),
      line("1300", 0, 1004684.65), line("4300", 1004684.65, 0)] }];
    expect(stockValueBack(entries)).toBe(-11452.56);
    expect(stockValueBack([])).toBe(0);
  });
});
