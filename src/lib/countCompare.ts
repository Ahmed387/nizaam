/**
 * «قارن مع جرد فرع تاني» (owner 2026-12-10): the counts of several branches side by side, per item code.
 * Only COUNTED lines take part («لم يُعد» stays out). A piece short in one branch and over in another moved without a
 * document → a transfer FROM the short branch TO the over branch (owner «اتجاه النقل: تمام»); what is left is a real
 * shortage / surplus of its branch (تسوية).
 */
export interface CountLine {
  branch_id: string; code: string; name: string; unit?: string | null;
  system: number; actual: number; not_counted?: boolean;
}
export interface Cell { system: number; actual: number; diff: number }
export interface Move { from: string; to: string; qty: number }
export interface Rest { branch: string; qty: number }
export interface CompareRow {
  code: string; name: string; unit: string;
  cells: Record<string, Cell | "not_counted" | null>;
  transfers: Move[]; shortages: Rest[]; surpluses: Rest[];
  /** every counted branch equals its system number — listed only on «إظهار الكل» (owner 2026-12-10) */
  matched?: boolean;
}

/** `keepMatched`: also return the items with no difference anywhere (`matched: true`), for «إظهار الكل» */
export function compareCounts(lines: CountLine[], branches: string[], opts: { keepMatched?: boolean } = {}): CompareRow[] {
  const by = new Map<string, CompareRow>();
  for (const l of lines) {
    if (!branches.includes(l.branch_id)) continue;
    let r = by.get(l.code);
    if (!r) {
      r = { code: l.code, name: l.name, unit: l.unit ?? "قطعة", cells: Object.fromEntries(branches.map((b) => [b, null])), transfers: [], shortages: [], surpluses: [] };
      by.set(l.code, r);
    }
    r.cells[l.branch_id] = l.not_counted ? "not_counted" : { system: Number(l.system), actual: Number(l.actual), diff: Number(l.actual) - Number(l.system) };
  }
  const out: CompareRow[] = [];
  for (const r of by.values()) {
    const short: Rest[] = [], over: Rest[] = [];
    for (const b of branches) {
      const c = r.cells[b];
      if (!c || c === "not_counted" || c.diff === 0) continue;
      (c.diff < 0 ? short : over).push({ branch: b, qty: Math.abs(c.diff) });
    }
    if (!short.length && !over.length) {
      if (opts.keepMatched && Object.values(r.cells).some((c) => c && c !== "not_counted")) out.push({ ...r, matched: true });
      continue;
    }
    // biggest first, so one transfer covers as much as it can
    short.sort((a, b) => b.qty - a.qty); over.sort((a, b) => b.qty - a.qty);
    for (const s of short) {
      for (const o of over) {
        const q = Math.min(s.qty, o.qty);
        if (q <= 0) continue;
        r.transfers.push({ from: s.branch, to: o.branch, qty: q });
        s.qty -= q; o.qty -= q;
      }
    }
    r.shortages = short.filter((s) => s.qty > 0);
    r.surpluses = over.filter((o) => o.qty > 0);
    out.push(r);
  }
  return out.sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
}

export type CompareTab = "transfer" | "shortage" | "surplus" | "matched";
export const inTab = (r: CompareRow, t: CompareTab) =>
  t === "matched" ? !!r.matched : t === "transfer" ? r.transfers.length > 0 : t === "shortage" ? r.shortages.length > 0 : r.surpluses.length > 0;

/** a cell with no difference — hidden in a problem row until «إظهار الكل» (owner 2026-12-10 «تظهر اللي فيه مشاكل فقط») */
export const isMatchedCell = (c: Cell | "not_counted" | null): boolean => !!c && c !== "not_counted" && c.diff === 0;
