import { describe, expect, it } from "vitest";
import { staffCounts, staffEmployees, staffFindingLink, staffShown, type StaffFinding } from "./staffBehavior";

const row = (o: Partial<StaffFinding>): StaffFinding => ({
  check_code: "I1", severity: "warning", area: "sales", title: "t", details: null, employee_id: "u1", employee_name: "أ",
  branch_id: "b1", branch_name: "ف", doc_type: "invoice", doc_id: "d1", doc_number: "IN1", amount: 10, happened_at: "2026-12-10T10:00:00Z", ...o,
});

describe("staff behavior audit", () => {
  const rows = [
    row({ severity: "info", happened_at: "2026-12-12T10:00:00Z" }),
    row({ severity: "error", employee_id: "u2", employee_name: "ب", area: "shift", doc_type: "shift" }),
    row({ severity: "warning", happened_at: "2026-12-11T10:00:00Z" }),
    row({ severity: "warning", happened_at: "2026-12-13T10:00:00Z" }),
  ];
  it("counts by severity", () => {
    expect(staffCounts(rows)).toEqual({ error: 1, warning: 2, info: 1 });
  });
  it("lists employees with errors first", () => {
    expect(staffEmployees(rows).map((e) => [e.id, e.count, e.errors])).toEqual([["u2", 1, 1], ["u1", 3, 0]]);
  });
  it("filters and sorts errors first then newest", () => {
    const all = staffShown(rows, { sev: "all", area: "all", emp: "all" });
    expect(all.map((r) => r.severity)).toEqual(["error", "warning", "warning", "info"]);
    expect(all[1].happened_at).toBe("2026-12-13T10:00:00Z");
    expect(staffShown(rows, { sev: "all", area: "all", emp: "u2" })).toHaveLength(1);
    expect(staffShown(rows, { sev: "warning", area: "sales", emp: "u1" })).toHaveLength(2);
  });
  it("links each document to its page", () => {
    expect(staffFindingLink(row({}))).toBe("/branch/b1/sales/d1");
    expect(staffFindingLink(row({ doc_type: "voucher" }))).toBe("/branch/b1/vouchers/d1");
    expect(staffFindingLink(row({ doc_type: "return" }))).toBe("/branch/b1/sale-returns/d1");
    expect(staffFindingLink(row({ doc_type: "shift" }))).toBe("/admin/shifts");
    expect(staffFindingLink(row({ doc_type: null, doc_id: null }))).toBeNull();
  });
});
