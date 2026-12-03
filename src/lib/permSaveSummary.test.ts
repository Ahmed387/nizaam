import { describe, it, expect } from "vitest";
import { saveSummary, linkedToggle } from "./permSaveSummary";

const roles = ["cashier"];
const rolePerms = { cashier: { "treasury.view": true, "treasury_balances.view": false } };
const NEED = "treasury_balances.view";
const card = { key: "part.treasury.card_a.view", label: "كارت «رصيد الخزينة»", need: NEED };
const filters = { key: "part.treasury.filters.view", label: "فلاتر حركات الخزينة" };

describe("saveSummary — what the owner confirms before saving", () => {
  it("lists the boxes of the page as shown / hidden, a box needing a closed permission is hidden", () => {
    const s = saveSummary({ roles, rolePerms, saved: {}, draft: {}, branch: null, parts: [card, filters] });
    expect(s.show).toEqual(["فلاتر حركات الخزينة"]);
    expect(s.hide).toEqual(["كارت «رصيد الخزينة»"]);
    expect(s.changed).toEqual([]);
  });

  it("names every change from the last save, with before → after", () => {
    const draft = { [NEED]: true, "part.treasury.filters.view": false };
    const s = saveSummary({ roles, rolePerms, saved: {}, draft, branch: null, parts: [card, filters], labelOf: (k) => (k === NEED ? "أرصدة الخزينة والأوعية" : k) });
    expect(s.show).toEqual(["كارت «رصيد الخزينة»"]);
    expect(s.hide).toEqual(["فلاتر حركات الخزينة"]);
    expect(s.changed).toEqual([
      { label: "أرصدة الخزينة والأوعية", from: false, to: true, branch: null },
      { label: "فلاتر حركات الخزينة", from: true, to: false, branch: null },
    ]);
  });

  it("a branch-only change carries its branch", () => {
    const s = saveSummary({ roles, rolePerms, saved: {}, draft: { [`${NEED}@b1`]: true }, branch: "b1", parts: [card], labelOf: () => "أرصدة" });
    expect(s.changed).toEqual([{ label: "أرصدة", from: false, to: true, branch: "b1" }]);
    expect(s.show).toEqual(["كارت «رصيد الخزينة»"]);
  });

  it("an override that changes nothing is not a change", () => {
    const s = saveSummary({ roles, rolePerms, saved: { "treasury.view": true }, draft: {}, branch: null, parts: [] });
    expect(s.changed).toEqual([]);
  });
});

describe("linkedToggle — one switch for a card and the permission it needs", () => {
  it("showing a hidden card also opens the permission it needs", () => {
    const d = linkedToggle({ roles, rolePerms, draft: {}, key: card.key, need: NEED, branch: null, writeBranch: null });
    expect(d).toEqual({ [NEED]: true });
  });

  it("hiding a shown card hides only that card, the permission stays", () => {
    const d = linkedToggle({ roles, rolePerms, draft: { [NEED]: true }, key: card.key, need: NEED, branch: null, writeBranch: null });
    expect(d).toEqual({ [NEED]: true, [card.key]: false });
  });

  it("a card switched off by itself comes back on with one click", () => {
    const d = linkedToggle({ roles, rolePerms, draft: { [NEED]: true, [card.key]: false }, key: card.key, need: NEED, branch: null, writeBranch: null });
    expect(d).toEqual({ [NEED]: true });
  });

  it("«هذا الفرع فقط» writes both for that branch", () => {
    const d = linkedToggle({ roles, rolePerms, draft: {}, key: card.key, need: NEED, branch: "b1", writeBranch: "b1" });
    expect(d).toEqual({ [`${NEED}@b1`]: true });
  });

  it("opening the permission from one card keeps the other cards that need it hidden", () => {
    const other = "part.treasury.card_b.view";
    const d = linkedToggle({ roles, rolePerms, draft: {}, key: card.key, need: NEED, branch: null, writeBranch: null, siblings: [card.key, other] });
    expect(d).toEqual({ [other]: false, [NEED]: true });
    // the other card then comes on by its own click, the permission is already open
    expect(linkedToggle({ roles, rolePerms, draft: d, key: other, need: NEED, branch: null, writeBranch: null, siblings: [card.key, other] })).toEqual({ [NEED]: true });
  });

  it("a box with no linked permission is a plain switch", () => {
    expect(linkedToggle({ roles, rolePerms, draft: {}, key: filters.key, branch: null, writeBranch: null })).toEqual({ [filters.key]: false });
  });
});

describe("pageForPath — the till belongs to «الخزينة» (owner 2026-12-03)", () => {
  it("a route shared by several pages goes to the page named like it", async () => {
    const { pageForPath } = await import("@/lib/permissionCatalog");
    expect(pageForPath("/branch/b1/treasury")?.key).toBe("treasury");
    expect(pageForPath("/branch/b1/invoices")?.key).toBe("invoices");
    expect(pageForPath("/branch/b1/invoices/123")?.key).toBe("invoices");
  });
});
