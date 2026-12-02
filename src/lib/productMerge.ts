// Shapes and small rules for «دمج صنف تاني» (migration 0298, `merge_products` / `merge_product_candidates`).
// Pure — tested in productMerge.test.ts.

export interface ProductMergeCandidate {
  sku: string; name: string; legacy_code: string | null;
  branches: number; branch_names: string | null;
  quantity: number; selling_price: number | null; documents: number; shared_words: number;
}
export interface ProductMergeCandidates { mode: "search" | "similar"; words: string[]; results: ProductMergeCandidate[] }

export interface ProductMergeBranch {
  branch_id: string; branch_name: string; had_from: boolean; had_into: boolean;
  from_qty: number; into_qty: number; from_avg: number; into_avg: number; value_before: number;
  qty_after: number; avg_after: number; value_after: number;
}
export interface ProductMergeMonth { month: string; lines: number; cogs_change: number; profit_change: number; distributed: boolean }
export interface ProductMergePreview {
  from: { sku: string; name: string; rows: number };
  into: { sku: string; name: string; rows: number };
  after: { sku: string; name: string; min_stock_level: number; low_stock_alert: number;
           old_code_in_legacy: boolean; legacy_rows: number; legacy_full: number };
  branches: ProductMergeBranch[];
  months: ProductMergeMonth[];
  profit_change: number;
  recost: { lines_recosted: number; invoices_reposted: number; returns_reposted: number; cogs_change: number } | null;
  moved: Record<string, number>;
  ok: boolean;
  problems: { kind: string; branch?: string; text: string }[];
  applied: boolean;
}

/** Which code stays: the one with more documents, then more stock; the owner can still flip it. */
export function keepProductAdvice(
  me: { documents: number; quantity: number },
  other: { documents: number; quantity: number },
): { keepThis: boolean; note: string } {
  if (me.documents !== other.documents) {
    const keepThis = me.documents > other.documents;
    return { keepThis, note: "اقتراح: يبقى الكود الذي عليه مستندات أكثر — يمكنك أن تعكس." };
  }
  if (me.quantity !== other.quantity) {
    return { keepThis: me.quantity >= other.quantity, note: "اقتراح: يبقى الكود الذي رصيده أكبر — يمكنك أن تعكس." };
  }
  return { keepThis: true, note: "" };
}

const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

/** «2026-03» → «مارس 2026». */
export function monthLabel(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym ?? "");
  if (!m) return ym ?? "";
  const i = Number(m[2]) - 1;
  return i >= 0 && i < 12 ? `${MONTHS[i]} ${m[1]}` : ym;
}

/** The tables `merge_products` reports in `moved`, in words. Unknown tables keep their name. */
const MOVED_LABEL: Record<string, string> = {
  invoice_items: "سطور فواتير بيع",
  shipment_items: "سطور فواتير شراء",
  return_items: "سطور مردودات بيع",
  purchase_return_items: "سطور مردودات شراء",
  quote_items: "سطور عروض أسعار",
  stock_movements: "حركات مخزون",
  product_batches: "دفعات مخزون",
  stock_transfers: "تحويلات مخزون",
  stock_adjustment_items: "سطور جرد / تسوية",
  stock_shortages: "سجلات بيع من غير رصيد",
  inventory_session_items: "سطور جلسات جرد",
  inventory_reservations: "حجوزات قديمة",
  discount_approval_requests: "طلبات خصم",
  prior_year_returns: "مردودات فواتير قبل 2026",
  renamed_rows: "فروع كان فيها الكود القديم فقط (خذ الكود الباقي)",
};
export function movedLines(moved: Record<string, number> | null | undefined): { key: string; label: string; count: number }[] {
  return Object.entries(moved ?? {})
    .filter(([, n]) => Number(n) > 0)
    .map(([key, n]) => ({ key, label: MOVED_LABEL[key] ?? key, count: Number(n) }))
    .sort((a, b) => (a.key === "renamed_rows" ? 1 : b.key === "renamed_rows" ? -1 : b.count - a.count));
}

/** A level typed by the owner: empty = keep the kept code's level (null is sent). Never negative. */
export function levelToSend(text: string): number | null | "bad" {
  const t = (text ?? "").trim().replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : "bad";
}

/** What happens to the old code, in one line. */
export function oldCodeNote(p: Pick<ProductMergePreview, "from" | "after">): string {
  if (p.after.legacy_full === 0) return `الكود القديم ${p.from.sku} سيوضع في خانة «الكود القديم» — البحث بيه سيجد الصنف.`;
  return `خانة «الكود القديم» ممتلئة في ${p.after.legacy_full} فرع — الكود ${p.from.sku} سيتم تسجيله في سجل الدمج فقط.`;
}
