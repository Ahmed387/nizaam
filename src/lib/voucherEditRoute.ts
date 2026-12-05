// owner 2026-12-05: «تعديل السند» opens what made the voucher. A manual voucher opens its own form; a voucher the system made
// from a document (an invoice / return payment) is edited ON that document — the manual edit would cancel it and write a manual
// voucher no longer tied to its document (RV-7853 of IN48396); the two vouchers of a «حوالة بين حسابين» move only together.
import { fetchTreasuryLinks, srcPath, SRC_LABEL } from "@/lib/treasuryLinks";

export type VoucherEditRoute =
  | { kind: "manual" }
  | { kind: "source"; path: string; message: string }
  | { kind: "blocked"; message: string };

interface V { source?: string | null; payment_method?: string | null; treasury_id?: string | null; branch_id: string }

/** decided without the network when it can be (manual / حوالة); else asks which document the till row belongs to */
export async function voucherEditRoute(v: V, links = fetchTreasuryLinks): Promise<VoucherEditRoute> {
  if (v.payment_method === "hawala") {
    return { kind: "blocked", message: "هذا السند جزء من «حوالة بين حسابين» — تُلغى الحوالة نفسها من قائمة الإجراءات في الخزينة ثم تُسجَّل من جديد" };
  }
  if (v.source !== "system") return { kind: "manual" };
  if (!v.treasury_id) return { kind: "blocked", message: "هذا سند تلقائي — يُعدَّل من العملية التي أنشأته" };
  const l = (await links([v.treasury_id])).get(v.treasury_id);
  const path = l ? srcPath(v.branch_id, l) : null;
  if (l && path) return { kind: "source", path, message: `هذا السند من ${SRC_LABEL[l.src_type!] ?? "مستند"} ${l.src_number ?? ""} — يُعدَّل من المستند نفسه` };
  return { kind: "blocked", message: "هذا سند تلقائي — يُعدَّل من العملية التي أنشأته (التحويل أو التسوية أو المستند)" };
}
