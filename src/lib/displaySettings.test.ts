import { describe, expect, it } from "vitest";
import { DEFAULT_DISPLAY, normDisplay, pagePeriod, periodRange, startPeriodState } from "./displaySettings";
import { EMPTY_STATE, periodOfFilter, withPeriod } from "./tableFilter";

describe("«البحث والعرض» (owner 2026-12-10)", () => {
  it("the default is the current month, remembered per device, zero hidden", () => {
    expect(DEFAULT_DISPLAY.period).toBe("this_month");
    expect(DEFAULT_DISPLAY.remember).toBe(true);
    expect(DEFAULT_DISPLAY.hideZero).toBe(true);
    expect([DEFAULT_DISPLAY.pageSize, DEFAULT_DISPLAY.filtersOpen, DEFAULT_DISPLAY.decimals, DEFAULT_DISPLAY.searchMin, DEFAULT_DISPLAY.print])
      .toEqual([50, false, "auto", 2, "a4"]);
  });
  it("the other choices keep only known values", () => {
    expect(DEFAULT_DISPLAY.sideTab).toBe(true);
    expect(normDisplay({ sideTab: false }).sideTab).toBe(false);
    expect(normDisplay({ sideTab: "no" }).sideTab).toBe(true);
    expect(DEFAULT_DISPLAY.autoSearch).toBe(false);   // «بحث تلقائي» (owner 2026-12-19): off until the owner turns it on
    expect(normDisplay({ autoSearch: true }).autoSearch).toBe(true);
    expect(normDisplay({ autoSearch: "yes" }).autoSearch).toBe(false);
    const s = normDisplay({ pageSize: 100, filtersOpen: true, decimals: "always", searchMin: 1, print: "thermal" });
    expect([s.pageSize, s.filtersOpen, s.decimals, s.searchMin, s.print]).toEqual([100, true, "always", 1, "thermal"]);
    const b = normDisplay({ pageSize: 7, decimals: "x", searchMin: 5, print: "pdf" });
    expect([b.pageSize, b.decimals, b.searchMin, b.print]).toEqual([50, "auto", 2, "a4"]);
  });
  it("each choice is a from / to (Cairo day)", () => {
    const d = "2026-12-10";
    expect(periodRange("today", d)).toEqual({ from: d, to: d });
    expect(periodRange("yesterday", d)).toEqual({ from: "2026-12-09", to: "2026-12-09" });
    expect(periodRange("last7", d)).toEqual({ from: "2026-12-04", to: d });
    expect(periodRange("this_month", d)).toEqual({ from: "2026-12-01", to: d });
    expect(periodRange("last_month", d)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(periodRange("last_month", "2026-01-15")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(periodRange("this_year", d)).toEqual({ from: "2026-01-01", to: d });
    expect(periodRange("all", d)).toEqual({ from: "", to: "" });
  });
  it("a page follows the general choice unless it has its own", () => {
    const s = { ...DEFAULT_DISPLAY, period: "last7" as const, pages: { treasury: "today" as const } };
    expect(pagePeriod(s, "treasury")).toBe("today");
    expect(pagePeriod(s, "documents")).toBe("last7");
  });
  it("a bad saved value falls back to the defaults", () => {
    expect(normDisplay({ period: "weird", pages: { treasury: "nope", documents: "today" }, remember: "x" }))
      .toEqual({ ...DEFAULT_DISPLAY, pages: { documents: "today" } });
    expect(normDisplay(null)).toEqual(DEFAULT_DISPLAY);
  });
  it("the start: nothing remembered → the page's period; remember off → the page's period over what was left", () => {
    const s = { ...DEFAULT_DISPLAY };
    const st = startPeriodState(EMPTY_STATE, s, "treasury", "transaction_date", "2026-12-10");
    expect(periodOfFilter(st, "transaction_date")).toEqual({ from: "2026-12-01", to: "2026-12-10" });
    const kept = withPeriod(EMPTY_STATE, "transaction_date", "2026-10-01", "2026-10-31");
    expect(startPeriodState(kept, s, "treasury", "transaction_date", "2026-12-10")).toBe(kept);
    const off = startPeriodState(kept, { ...s, remember: false, period: "today" }, "treasury", "transaction_date", "2026-12-10");
    expect(periodOfFilter(off, "transaction_date")).toEqual({ from: "2026-12-10", to: "2026-12-10" });
    const all = startPeriodState(EMPTY_STATE, { ...s, period: "all" }, "treasury", "transaction_date", "2026-12-10");
    expect(periodOfFilter(all, "transaction_date")).toEqual({ from: "", to: "" });
  });
});

import { formatEGP, setAmountDecimals } from "./format";
import { printFormatsFirst } from "./displaySettings";
describe("«البحث والعرض» on the screens", () => {
  it("decimals «always» shows .00 on whole amounts", () => {
    setAmountDecimals("always");
    expect(formatEGP(1500)).toMatch(/1,500\.00/);
    setAmountDecimals("auto");
    expect(formatEGP(1500)).not.toMatch(/\.00/);
    expect(formatEGP(1500.5)).toMatch(/1,500\.50/);
  });
  it("the default print size comes first", () => {
    expect(printFormatsFirst()).toEqual(["a4", "thermal"]);
  });
});
