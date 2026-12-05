// owner 2026-12-05 «عاوزين كل حاجة بالتاريخ والوقت … ليه هنقعد نكرر الكلام كتير»: every screen that RECORDS something shows
// its date and hour — its own date / time inputs (back-dating forms) or <RecordMoment> (saved at the moment of saving).
// A new form that calls a recording RPC without either fails here.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..");
const RECORDING_RPC = /supabase\.rpc\(\s*["'`(]?\s*["'](create_|record_|add_|transfer_|request_|submit_|register_|process_)/;
const HAS_MOMENT = /RecordMoment|InvoiceDateInput|type="date"|type="datetime-local"|type="time"|DateTimeInput|MoveTimeInput|voucher_date|p_date|p_payment_date|_date:/;
// not forms: pickers / admin set-up screens that create settings rows, and the platform owner's company set-up
const NOT_FORMS = new Set([
  "components/ProductPicker.tsx", "pages/admin/Branches.tsx", "components/CycleCountAlert.tsx", "components/PaymentPlansPanel.tsx",
]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name)) out.push(p);
  }
  return out;
}

describe("every recording form shows its date and hour", () => {
  it("has a date / time field or <RecordMoment>", () => {
    const missing = walk(ROOT)
      .map((p) => ({ rel: p.slice(ROOT.length + 1), src: readFileSync(p, "utf8") }))
      .filter(({ rel, src }) => RECORDING_RPC.test(src) && !NOT_FORMS.has(rel) && !HAS_MOMENT.test(src))
      .map(({ rel }) => rel);
    expect(missing).toEqual([]);
  });
});
