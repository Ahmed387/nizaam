/**
 * The tabs of the contact file's movements (owner 2026-12-13 «نفذ»): كل الحركات · المقبوضات · المدفوعات · فواتير بيع ·
 * فواتير شراء · مرتجع بيع · مرتجع شراء · أخرى. A line's tab comes from the document it was made by (`src_table`):
 * a voucher that lowers what the account owes us (علينا / credit) is money we received («المقبوضات»), one that raises it
 * (لنا / debit) is money we paid («المدفوعات»). Everything else (رصيد أول المدة, a settlement, an instalment move …) is «أخرى».
 * The running balance only means something in «كل الحركات», so the other tabs show «المبلغ» instead of لنا / علينا / الرصيد.
 */
export type MoveTab = "all" | "receipts" | "payments" | "sales" | "purchases" | "sale_returns" | "purchase_returns" | "other";

export const MOVE_TABS: { key: MoveTab; label: string; noun: string }[] = [
  { key: "all", label: "كل الحركات", noun: "حركة" },
  { key: "receipts", label: "المقبوضات", noun: "سند" },
  { key: "payments", label: "المدفوعات", noun: "سند" },
  { key: "sales", label: "فواتير بيع", noun: "فاتورة" },
  { key: "purchases", label: "فواتير شراء", noun: "فاتورة" },
  { key: "sale_returns", label: "مرتجع بيع", noun: "مرتجع" },
  { key: "purchase_returns", label: "مرتجع شراء", noun: "مرتجع" },
  { key: "other", label: "أخرى", noun: "حركة" },
];

export const isMoveTab = (v: string | null | undefined): v is MoveTab => !!v && MOVE_TABS.some((t) => t.key === v);

type Line = { line_no: number; src_table: string | null; debit: number; credit: number; line_date?: string | null; reference?: string | null };

export function moveTabOf(l: Line): Exclude<MoveTab, "all"> {
  switch (l.src_table) {
    case "vouchers": return l.credit > 0.005 ? "receipts" : "payments";
    case "invoices": return "sales";
    case "shipments": return "purchases";
    case "returns": return "sale_returns";
    case "purchase_returns": return "purchase_returns";
    default: return "other";
  }
}

/** one line's amount in a single-kind tab */
export const moveAmount = (l: Line) => (l.debit > 0.005 ? l.debit : l.credit);

export type MoveSummary = Record<MoveTab, { count: number; amount: number }> & { last: Line | null };

/** counts and totals per tab; the opening line (line_no 0, «رصيد أول المدة» of a period) is not a movement */
export function moveSummary(lines: Line[]): MoveSummary {
  const out = Object.fromEntries(MOVE_TABS.map((t) => [t.key, { count: 0, amount: 0 }])) as unknown as MoveSummary;
  out.last = null;
  for (const l of lines) {
    if (l.line_no === 0) continue;
    const k = moveTabOf(l);
    out[k].count += 1; out[k].amount += moveAmount(l);
    out.all.count += 1; out.all.amount += moveAmount(l);
    if (!out.last || l.line_no > out.last.line_no) out.last = l;
  }
  for (const t of MOVE_TABS) out[t.key].amount = Math.round(out[t.key].amount * 100) / 100;
  return out;
}
