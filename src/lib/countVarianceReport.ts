/**
 * «تقرير فروقات الجرد» (spec stocktake-review §4, phase 3): one row per counted item with the cost of the piece at the
 * count, the value of the difference, what is in the branch now, what was done on the line (item moves, branch transfers,
 * linked documents) and who bears the difference. Read only — built from tables the page can already read.
 */
import { DOC_KIND_LABEL, type DocKind } from "@/lib/countDocLink";
import { searchMatch } from "@/lib/search";

export interface VLine {
  id: string; product_id: string | null; product_code: string | null; product_name: string;
  system_quantity: number | string; actual_quantity: number | string | null; difference: number | string;
  unit_cost: number | string | null; not_counted?: boolean | null;
}
export interface VProduct { id: string; sku: string | null; quantity: number | string | null; avg_cost: number | string | null; cost_price: number | string | null }
export interface VMove { id: string; from_code: string; to_code: string; from_name: string; to_name: string; qty: number; status: string; in_value: number | null; out_value: number | null; created_at: string; reason: string | null }
export interface VAction { id: string; kind: string; code: string; from_branch: string | null; to_branch: string | null; from_session: string | null; to_session: string | null; session_id: string | null; qty: number; status: string; reason: string | null; created_at: string }
export interface VLink { item_id: string; kind: DocKind; doc_number: string | null; effect: number | string; created_at: string }
export interface VBearer {
  code: string | null; bearer: "year" | "prior" | "employee" | "partner"; employee: string | null; partner?: string | null; mode: "advance" | "penalty" | null;
}
/** «القيمة المعتمدة» (0407, owner only): what a bearer other than this year is charged; the gap goes where gap_to says */
export interface VOverride { code: string; real_value: number | string; approved: number | string; reason: string; gap_to: "year" | "prior" }
export const GAP_LABEL: Record<VOverride["gap_to"], string> = { year: "السنة الحالية", prior: "أرباح السنوات السابقة" };

export type Side = "short" | "over" | "match" | "uncounted";
export interface VRow {
  id: string; code: string; name: string; system: number; actual: number | null; diff: number; side: Side;
  unitCost: number; value: number; nowQty: number | null; nowCost: number | null; nowValue: number | null;
  actions: string[]; bearerKey: string; bearerLabel: string;
  /** null = the real value stands */ approved: number | null; approvedReason: string | null; gapTo: VOverride["gap_to"] | null;
  moves: VMove[]; transfers: VAction[]; links: VLink[];
}

const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
export const lineCode = (l: Pick<VLine, "product_code" | "product_id">) => (l.product_code ?? "").trim() || String(l.product_id ?? "");

/** the cost the approval uses: the line's own cost at the count, else the product's average, else its cost price */
export function pieceCost(l: VLine, p?: VProduct | null): number {
  return n(l.unit_cost) || n(p?.avg_cost) || n(p?.cost_price) || 0;
}

export const BEARER_LABEL: Record<string, string> = {
  year: "الشركة (السنة الحالية)", prior: "أرباح السنوات السابقة", employee: "موظف", partner: "شريك",
};
export function bearerOf(code: string, bearers: VBearer[]): { key: string; label: string } {
  const b = bearers.find((x) => x.code === code) ?? bearers.find((x) => x.code == null);
  if (!b) return { key: "year", label: BEARER_LABEL.year };
  if (b.bearer === "employee") {
    const how = b.mode === "advance" ? "سلفة" : b.mode === "penalty" ? "جزاء" : "";
    return { key: `employee:${b.employee ?? ""}`, label: `${b.employee ?? "موظف"}${how ? ` (${how})` : ""}` };
  }
  if (b.bearer === "partner") {
    const how = b.mode === "advance" ? "سلفة من أرباحه" : b.mode === "penalty" ? "خصم من أرباحه" : "";
    return { key: `partner:${b.partner ?? ""}`, label: `${b.partner ?? "شريك"}${how ? ` (${how})` : ""}` };
  }
  return { key: b.bearer, label: BEARER_LABEL[b.bearer] ?? b.bearer };
}

export function sideOf(l: VLine): Side {
  if (l.not_counted) return "uncounted";
  const d = n(l.difference);
  return d === 0 ? "match" : d < 0 ? "short" : "over";
}
export const SIDE_LABEL: Record<Side, string> = { short: "عجز", over: "زيادة", match: "مطابق", uncounted: "لم يُعدّ" };

export function buildRows(input: {
  sessionId: string; lines: VLine[]; products: VProduct[]; moves: VMove[]; actions: VAction[]; links: VLink[]; bearers: VBearer[];
  overrides?: VOverride[]; branchName?: (id: string | null) => string;
}): VRow[] {
  const prod = new Map(input.products.map((p) => [p.id, p]));
  const ovr = new Map((input.overrides ?? []).map((o) => [o.code, o]));
  const bName = input.branchName ?? (() => "فرع آخر");
  return input.lines.map((l) => {
    const code = lineCode(l);
    const p = l.product_id ? prod.get(l.product_id) : undefined;
    const diff = n(l.difference);
    const side = sideOf(l);
    const unitCost = pieceCost(l, p);
    const nowCost = p ? (n(p.avg_cost) || n(p.cost_price)) : null;
    const nowQty = p ? n(p.quantity) : null;
    const moves = input.moves.filter((m) => m.status !== "undone" && (m.from_code === code || m.to_code === code));
    const transfers = input.actions.filter((a) => a.kind === "transfer" && a.code === code && a.status !== "cancelled"
      && (a.from_session === input.sessionId || a.to_session === input.sessionId));
    const links = input.links.filter((k) => k.item_id === l.id);
    const actions: string[] = [];
    for (const m of moves) actions.push(m.from_code === code ? `نقل ${m.qty} إلى ${m.to_code}` : `نقل ${m.qty} من ${m.from_code}`);
    for (const t of transfers) actions.push(t.from_session === input.sessionId ? `تحويل ${t.qty} إلى ${bName(t.to_branch)}` : `تحويل ${t.qty} من ${bName(t.from_branch)}`);
    for (const k of links) actions.push(`${DOC_KIND_LABEL[k.kind] ?? k.kind}${k.doc_number ? ` ${k.doc_number}` : ""}`);
    const b = bearerOf(code, input.bearers);
    const o = side === "short" || side === "over" ? ovr.get(code) : undefined;
    return {
      id: l.id, code, name: l.product_name, system: n(l.system_quantity), actual: l.actual_quantity == null ? null : n(l.actual_quantity),
      diff, side, unitCost, value: side === "uncounted" ? 0 : diff * unitCost,
      nowQty, nowCost, nowValue: nowQty == null || nowCost == null ? null : nowQty * nowCost,
      actions, bearerKey: diff === 0 || side === "uncounted" ? "" : b.key, bearerLabel: diff === 0 || side === "uncounted" ? "" : b.label,
      approved: o ? n(o.approved) : null, approvedReason: o?.reason ?? null, gapTo: o?.gap_to ?? null, moves, transfers, links,
    };
  });
}

export interface VTotals { shortValue: number; overValue: number; net: number; nowValue: number; short: number; over: number; match: number; uncounted: number }
export function totals(rows: VRow[]): VTotals {
  const t: VTotals = { shortValue: 0, overValue: 0, net: 0, nowValue: 0, short: 0, over: 0, match: 0, uncounted: 0 };
  for (const r of rows) {
    t[r.side]++;
    if (r.side === "short") t.shortValue += -r.value;
    if (r.side === "over") t.overValue += r.value;
    t.nowValue += r.nowValue ?? 0;
  }
  t.net = t.overValue - t.shortValue;
  return t;
}

/** «استبعاد الكميات الصفرية» (owner 2026-12-19): zero in the system, zero or not counted, and nothing in the branch now */
export const isZeroRow = (r: Pick<VRow, "system" | "actual" | "nowQty">) =>
  r.system === 0 && (r.actual == null || r.actual === 0) && !r.nowQty;

export interface VFilter { side: "all" | Side; minValue: number | null; maxValue?: number | null; bearer: string; search: string; hideZero?: boolean }
export const EMPTY_FILTER: VFilter = { side: "all", minValue: null, bearer: "all", search: "", hideZero: false };
export function applyFilter(rows: VRow[], f: VFilter): VRow[] {
  const q = f.search.trim();
  return rows.filter((r) =>
    !(f.hideZero && isZeroRow(r))
    && (f.side === "all" || r.side === f.side)
    && (f.minValue == null || Math.abs(r.value) >= f.minValue)
    && (f.maxValue == null || Math.abs(r.value) <= f.maxValue)
    && (f.bearer === "all" || r.bearerKey === f.bearer)
    && (!q || searchMatch(q, r.code, r.name)));
}
/** bearer choices present in the rows */
export function bearerChoices(rows: VRow[]): { key: string; label: string }[] {
  const m = new Map<string, string>();
  for (const r of rows) if (r.bearerKey) m.set(r.bearerKey, r.bearerLabel);
  return [...m].map(([key, label]) => ({ key, label }));
}

/** default order: biggest value first, then by name */
export function sortRows(rows: VRow[]): VRow[] {
  return [...rows].sort((a, b) => Math.abs(b.value) - Math.abs(a.value) || a.name.localeCompare(b.name, "ar"));
}

const r2 = (x: number) => Math.round(x * 100) / 100;
export function excelRows(rows: VRow[]): Record<string, string | number>[] {
  return rows.map((r) => ({
    "الكود": r.code, "الصنف": r.name, "النظام": r.system, "الفعلي": r.actual ?? "—", "الفرق": r.diff,
    "تكلفة القطعة": r2(r.unitCost), "قيمة الفرق": r2(r.value), "القيمة المعتمدة": r.approved == null ? "—" : r2(r.approved),
    "المتاح حاليًا": r.nowQty ?? "—", "تكلفة المتاح": r.nowValue == null ? "—" : r2(r.nowValue),
    "الإجراء": r.actions.join(" — "), "من يتحمل الفرق": r.bearerLabel, "الحالة": SIDE_LABEL[r.side],
  }));
}

/** what the approved value does — for the window and its review page. `real` is the value of the difference (positive). */
export function approvedEffect(real: number, approved: number, gapTo: VOverride["gap_to"], bearerKey: string): {
  gap: number; charged: number; gapLabel: string; noEffect: boolean;
} {
  const charged = Math.min(Math.max(approved, 0), real);
  return { gap: r2(real - charged), charged: r2(charged), gapLabel: GAP_LABEL[gapTo], noEffect: bearerKey === "year" || bearerKey === "" };
}
/** the approved value typed: a number from 0 to the real value — or the problem in words */
export function approvedProblem(text: string, real: number): string | null {
  const t = text.replace(/,/g, "").trim();
  if (!t) return "اكتب القيمة المعتمدة";
  const v = Number(t);
  if (!Number.isFinite(v) || v < 0) return "القيمة المعتمدة رقم من 0 فأكثر";
  if (r2(v) > r2(real)) return "القيمة المعتمدة لا تزيد عن القيمة الحقيقية";
  return null;
}
