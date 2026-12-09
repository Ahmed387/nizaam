import { describe, expect, it } from "vitest";
import { movementMethodText } from "@/components/TreasuryMovementDialog";

describe("movementMethodText (owner 2026-12-09: «hawala» showed in English)", () => {
  it("the page's word wins", () => expect(movementMethodText("hawala", "حوالات بين الحسابات")).toBe("حوالات بين الحسابات"));
  it("built-ins in Arabic", () => expect(movementMethodText("cash")).not.toMatch(/[A-Za-z]/));
  it("an unknown stored code never shows", () => expect(movementMethodText("hawala")).toBe("وعاء آخر"));
  it("no method = cash (the till stores NULL for cash)", () => expect(movementMethodText(null)).toContain("نقدي"));
});
