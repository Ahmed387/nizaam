// Owner 2026-12-05 «لو عطيت الصلاحية لاي حد … صلاحية التعديل علي الفواتير ايا كانت (بيع شراء مرتجع سندات)»: the purchase invoice
// page hid «التعديل» behind `isAdmin || isManager`, so a storekeeper the owner gave «يعدل مباشرة» saw it on sales and not on
// purchases. Every edit entry of a document (sale, purchase, returns, vouchers) must be decided by the owner-given edit
// permission (`canEditDoc` / `docEditMode`) — never by a job title. This scans the screens and fails on a role gate.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const FILES = [
  "src/pages/branch/InvoiceView.tsx",
  "src/pages/branch/ShipmentView.tsx",
  "src/pages/branch/Invoices.tsx",
  "src/components/EditReturnButton.tsx",
  "src/components/VoucherViewDialog.tsx",
  "src/components/vouchers/VoucherActions.tsx",
  "src/pages/branch/VoucherView.tsx",
];
const ROLE_GATE = /\bisAdmin\b|\bisManager\b|hasRole\(|isOwner\b/;
const EDIT_ENTRY = /\/edit[`"'/]|\?edit=|openEdit\(|<EditReturnButton\b/;

/** variables of the file whose value comes from the permission helpers (e.g. `const canEdit = canEditDoc(...)`) */
function permVars(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/const\s+(\w+)\s*=\s*(?:\([^)]*\)\s*=>\s*)?[^;\n]*(canEditDoc|docEditMode)\(/g)) out.push(m[1]);
  return out;
}

describe("document edit buttons follow the owner-given edit permission, never the job title", () => {
  for (const f of FILES) {
    it(f, () => {
      const src = readFileSync(resolve(process.cwd(), f), "utf8");
      const vars = permVars(src);
      const lines = src.split("\n");
      const bad: string[] = [];
      lines.forEach((line, i) => {
        if (!EDIT_ENTRY.test(line) || line.trim().startsWith("//") || line.includes("import ")) return;
        // the condition that shows this entry: the nearest line above (≤ 3) with `&&` or a ternary on the same line
        const window = lines.slice(Math.max(0, i - 3), i + 1).join("\n");
        const cond = [...window.matchAll(/\{([^{}]*?&&)/g)].map((m) => m[1]).pop() ?? "";
        if (!cond) return;   // not shown conditionally here (e.g. the handler itself)
        const byPerm = /canEditDoc\(|docEditMode\(/.test(cond) || vars.some((v) => new RegExp(`\\b${v}\\b`).test(cond));
        if (!byPerm || ROLE_GATE.test(cond)) bad.push(`${f}:${i + 1} ${cond.trim()}`);
      });
      expect(bad).toEqual([]);
    });
  }
  it("the purchase page no longer gates «التعديل» by job title (the bug of 2026-12-05)", () => {
    const src = readFileSync(resolve(process.cwd(), "src/pages/branch/ShipmentView.tsx"), "utf8");
    expect(src).not.toMatch(/canEdit\s*&&\s*canEditDoc/);
  });
});
