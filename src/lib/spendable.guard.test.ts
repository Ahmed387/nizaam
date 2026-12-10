import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Owner 2026-12-10 «اية الحل انك متنساش؟»: the «مشترك / مخصص» switch (0339) once reached the numbers but not the money check,
 * so a branch with 0 in its books could not pay from a wallet holding 14,395.25. Every screen that checks «is there enough
 * money?» before paying must read the SAME rule as the server (`branch_spendable` through src/lib/spendable.ts).
 * A new paying screen is added to this list; if it reads `get_branch_wallet_balances` for the check, this test fails.
 */
const PAYING_SCREENS = [
  "src/components/VoucherDialog.tsx",      // سند صرف
  "src/pages/branch/Treasury.tsx",         // تحويل لفرع
  "src/pages/branch/NewShipment.tsx",      // دفع فاتورة الشراء
  "src/pages/branch/NewSale.tsx",          // رصيد الوعاء جنب الدفع
  "src/components/treasury/VesselsCard.tsx", // كارت الأوعية
];

describe("every paying screen follows the shared-wallet rule (0363)", () => {
  for (const f of PAYING_SCREENS) {
    it(`${f} reads branch_spendable`, () => {
      const src = readFileSync(f, "utf8");
      expect(src).toMatch(/fetchSpendable/);
    });
  }
  it("the voucher check is not on the branch's own `<method>_balance` any more", () => {
    const src = readFileSync("src/components/VoucherDialog.tsx", "utf8");
    expect(src).not.toMatch(/\$\{pm\.method\}_balance/);
  });
});
