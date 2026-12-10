import type { TableSheet } from "@/lib/tableExport";

/**
 * Shared model of the expandable «أصناف المستند» sub-table (owner 2026-12-02): # | تحديد | الصنف | الكمية |
 * [سعر البيع بعد الخصم | تكلفة القطعة وقت البيع] | الربح | الكمية المتاحة بعد | السعر | الإجمالي — one set of rules for the
 * home page, the invoices page and the pickers. The two bracketed columns (owner 2026-12-10) sit right before the profit,
 * so «بعد الخصم − التكلفة = الربح» reads on one line; they follow the profit's permission (the cost is sensitive).
 */
export type SubKind = "sale" | "purchase" | "sale_return" | "purchase_return";

export interface SubLine {
  id: string;
  productId: string | null;
  name: string;
  attrs?: string;
  qty: number;
  price: number | null;
  total: number;
  /** null = unknown / not applicable → «—» */
  profit: number | null;
  /** stock balance of the product right after this operation; null → «—» */
  after: number | null;
  /** sale / sale return: the piece's price after its share of the bill discount (total ÷ quantity) — owner 2026-12-10 */
  net?: number | null;
  /** sale / sale return: the cost of one piece at the moment of the sale (moving average then, not today) */
  unitCost?: number | null;
}

export type SubColId = "idx" | "sel" | "name" | "qty" | "net" | "cost" | "profit" | "after" | "price" | "total";
export const SUB_COL_LABEL: Record<SubColId, string> = {
  idx: "#",
  sel: "تحديد",
  name: "الصنف / المنتج",
  qty: "الكمية",
  net: "سعر البيع بعد الخصم",
  cost: "تكلفة القطعة وقت البيع",
  profit: "الربح",
  after: "الكمية المتاحة بعد",
  price: "السعر",
  total: "الإجمالي",
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Profit of one line.
 * sale: total − unit cost × qty. sale return: the opposite sign (the profit is given back), from the ORIGINAL sale's cost.
 * purchases and purchase returns have no profit. An unknown cost gives null («—»), never a made-up number.
 */
export function lineProfit(kind: SubKind, total: number, qty: number, unitCost: number | null | undefined): number | null {
  if (kind !== "sale" && kind !== "sale_return") return null;
  if (unitCost == null || !Number.isFinite(Number(unitCost))) return null;
  const p = Number(total) - Number(unitCost) * Number(qty);
  return r2(kind === "sale" ? p : -p);
}

/** quantity / total / profit of the ticked lines (profit counted only when the column is allowed) */
export function sumSelected(lines: SubLine[], picked: Set<string>, withProfit: boolean) {
  const rows = lines.filter((l) => picked.has(l.id));
  return {
    count: rows.length,
    qty: rows.reduce((s, l) => s + l.qty, 0),
    total: r2(rows.reduce((s, l) => s + l.total, 0)),
    profit: withProfit ? r2(rows.reduce((s, l) => s + (l.profit ?? 0), 0)) : null,
  };
}

const num = (n: number) => String(r2(n));

/** headers + rows for print / Excel: the ticked lines, or every line when nothing is ticked; only the columns passed */
export function buildSheet(lines: SubLine[], picked: Set<string>, cols: SubColId[]): TableSheet {
  const use = picked.size ? lines.filter((l) => picked.has(l.id)) : lines;
  const data = cols.filter((c) => c !== "sel");
  const cell = (l: SubLine, i: number, c: SubColId): string => {
    switch (c) {
      case "idx": return String(lines.indexOf(l) + 1 || i + 1);
      case "name": return l.attrs ? `${l.name} — ${l.attrs}` : l.name;
      case "qty": return num(l.qty);
      case "net": return l.net == null ? "—" : num(l.net);
      case "cost": return l.unitCost == null ? "—" : num(l.unitCost);
      case "profit": return l.profit == null ? "—" : num(l.profit);
      case "after": return l.after == null ? "—" : num(l.after);
      case "price": return l.price == null ? "—" : num(l.price);
      case "total": return num(l.total);
      default: return "";
    }
  };
  return { headers: data.map((c) => SUB_COL_LABEL[c]), rows: use.map((l, i) => data.map((c) => cell(l, i, c))) };
}
