/**
 * What the collapsed filter bar says (owner 2026-11-30 «شكله زي اللي في الصورة التانية وجنبها سهم»): the APPLIED filters
 * as short words shown inside the search pill, and their number on the arrow — so a closed filter never hides that the
 * table is filtered. The typed search text is not counted (it is in the pill itself).
 * Example: الشهر الحالي + نقدي → ["الشهر الحالي", "نقدي"], count 2.
 */
import type { DocumentFilters, Opt } from "@/components/documents/UnifiedDocumentFilters";
import { PERIOD_PRESETS, presetOf } from "@/lib/periodPresets";

export interface SummaryOptions {
  statusOptions?: Opt[]; classOptions?: Opt[]; payStateOptions?: Opt[]; paymentOptions?: Opt[];
}

const labelOf = (v: string, opts?: Opt[]) => opts?.find((o) => o.value === v)?.label ?? v;
const OTHER_KEYS: (keyof DocumentFilters)[] = ["categoryId", "fromBranch", "toBranch", "partyId"];

export function filterChips(f: DocumentFilters, o: SummaryOptions = {}): string[] {
  const out: string[] = [];
  if (f.from || f.to) {
    const k = presetOf(f.from, f.to);
    out.push(k ? (PERIOD_PRESETS.find((x) => x.key === k)?.label ?? `${f.from} → ${f.to}`) : `${f.from || "…"} → ${f.to || "…"}`);
  }
  if (f.status) out.push(labelOf(f.status, o.statusOptions));
  if (f.settleClass) out.push(labelOf(f.settleClass, o.classOptions));
  if (f.payState) out.push(labelOf(f.payState, o.payStateOptions));
  if (f.payment) out.push(labelOf(f.payment, o.paymentOptions));
  if (f.amountMin || f.amountMax) out.push(`المبلغ ${f.amountMin || "…"}–${f.amountMax || "…"}`);
  if (f.recipient) out.push(f.recipient);
  if (f.notes) out.push(`ملاحظات: ${f.notes}`);
  const other = OTHER_KEYS.filter((k) => f[k]).length;
  if (other) out.push(other === 1 ? "فلتر تاني" : `${other} فلاتر تانية`);
  return out;
}

/** how many filters are on (the number on the arrow); «N فلاتر تانية» counts N */
export function filterCount(f: DocumentFilters): number {
  return (f.from || f.to ? 1 : 0) + (["status", "settleClass", "payState", "payment", "recipient", "notes"] as const).filter((k) => f[k]).length
    + (f.amountMin || f.amountMax ? 1 : 0) + OTHER_KEYS.filter((k) => f[k]).length;
}
