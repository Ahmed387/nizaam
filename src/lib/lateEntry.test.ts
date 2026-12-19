import { describe, expect, it } from "vitest";
import { lateDrawerOf, lateEntryDay } from "./lateEntry";

describe("lateEntryDay", () => {
  it("is the Cairo day it was written on when after its own day", () => {
    expect(lateEntryDay("2026-12-15", "2026-12-16T15:42:00Z")).toBe("2026-12-16");
    // 19/12 00:35 Cairo = 18/12 22:35 UTC
    expect(lateEntryDay("2026-12-17", "2026-12-18T22:35:00Z")).toBe("2026-12-19");
  });
  it("is null on its own day or with nothing to compare", () => {
    expect(lateEntryDay("2026-12-19", "2026-12-19T10:00:00Z")).toBeNull();
    expect(lateEntryDay("2026-12-19", "2026-12-18T22:30:00Z")).toBeNull(); // 19/12 00:30 Cairo
    expect(lateEntryDay(null, "2026-12-19T10:00:00Z")).toBeNull();
    expect(lateEntryDay("2026-12-19", null)).toBeNull();
    expect(lateEntryDay("2026-12-19", "x")).toBeNull();
  });
});

describe("lateDrawerOf", () => {
  it("tells where the cash went", () => {
    expect(lateDrawerOf({ payment_method: "cash", in_drawer: false })).toBe("outside");
    expect(lateDrawerOf({ payment_method: null, in_drawer: true, drawer_shift_id: "s" })).toBe("drawer");
    expect(lateDrawerOf({ payment_method: "cash", in_drawer: true })).toBeNull();
    expect(lateDrawerOf({ payment_method: "instapay", in_drawer: false })).toBeNull();
  });
});
