/**
 * «تعديل بعد الاعتماد» (spec stocktake-phase5 §2, migration 0408, owner «نفذ» 2026-12-17): the owner edits an APPROVED count
 * from «تقرير فروقات الجرد» without reopening it. Every edit asks «له تأثير على الأرقام؟»:
 *  - no  («للعلم بس»)  → one row in the owner's log, read by the owner only; nothing else moves.
 *  - yes → the numbers move on the EFFECT DATE (the count's day … today), tied to a COUNT DATE (an approved count of the branch).
 * Nothing is reversed (owner: «مش حركة عكسية»): a quantity edit is a new document «رقم الجرد/1» with only the difference, and the
 * advances / penalties / partner records the count made change IN PLACE (same SJ number), with one entry holding the difference.
 * This file shapes the choice, checks it in words and calls the server (a preview runs the whole edit and rolls it back).
 */
import { supabase } from "@/integrations/supabase/client";
import { rpcErrorText } from "@/lib/rpcError";
import type { BearerChoice } from "@/lib/countBearer";
import { bearerProblem } from "@/lib/countBearer";
import type { DocKind } from "@/lib/countDocLink";

export type EditKind = "qty" | "link" | "bearer" | "value" | "note" | "move" | "transfer";

export const EDIT_KIND_LABEL: Record<EditKind, string> = {
  qty: "الكمية المعدودة", link: "ربط مستند بالفرق", bearer: "من يتحمل الفرق", value: "القيمة المعتمدة", note: "ملاحظة",
  move: "نقل بين الأصناف", transfer: "تحويل من / لفرع",
};
export const EDIT_KIND_HINT: Record<EditKind, string> = {
  qty: "عُدّت خطأ — اكتب الكمية الصحيحة",
  link: "مستند عُلّم «حركة عادية» وهو في الحقيقة سبب الفرق",
  bearer: "غيّر من يتحمل فرق الصنف",
  value: "غيّر القيمة التي يتحملها الموظف أو الشريك",
  note: "ملاحظة في السجل فقط — لا تغيّر أي رقم",
  move: "القطع عُدّت تحت صنف آخر من نفس الجرد",
  transfer: "القطع ذهبت إلى فرع أو جاءت منه دون تحويل",
};

export interface EditState {
  kind: EditKind;
  impact: boolean;
  effectDate: string;
  countSession: string;
  reason: string;
  actual: string;
  doc: { kind: DocKind; id: string; number: string | null; effect: number } | null;
  bearer: BearerChoice;
  approved: string;
  gapTo: "year" | "prior";
  clearValue: boolean;
  note: string;
  /** move: the other item of this count (its code), the pieces and their cost */
  otherCode: string;
  qty: string;
  costMode: "batch" | "own" | "carry" | "custom";
  unitCost: string;
  /** transfer: the other branch, and its approved count when that count has the matching difference */
  branchId: string;
  otherSession: string;
}

export interface EditLine { id: string; code: string; name: string; system: number; actual: number | null; diff: number; unitCost: number; real: number; approved: number | null }

/** the kinds that fit a line: a link / value / bearer only where there is a difference; a bearer other than the year only on a shortage */
export function kindsFor(line: EditLine): EditKind[] {
  const out: EditKind[] = ["qty", "link"];
  if (line.diff !== 0) out.push("bearer");
  if (line.real > 0) out.push("value");
  if (line.diff !== 0) out.push("move", "transfer");
  out.push("note");
  return out;
}

/** a note never moves numbers; every other kind asks */
export const impactOf = (s: Pick<EditState, "kind" | "impact">) => s.kind === "move" || s.kind === "transfer" || (s.kind !== "note" && s.impact);

/** what is still missing, in words — or null */
export function editProblem(s: EditState, line: EditLine): string | null {
  if (s.kind === "note") return s.note.trim() ? null : "اكتب الملاحظة";
  if (s.kind === "qty") {
    const v = Number(s.actual);
    if (s.actual.trim() === "" || !Number.isInteger(v) || v < 0) return "اكتب الكمية الفعلية الصحيحة";
    if (v === (line.actual ?? 0)) return "الكمية الجديدة هي نفس المعدودة";
  }
  if (s.kind === "link" && !s.doc) return "اختر المستند";
  if (s.kind === "move" || s.kind === "transfer") {
    if (s.kind === "move" && !s.otherCode) return "اختر الصنف الآخر";
    if (s.kind === "transfer" && !s.branchId) return "اختر الفرع";
    const q = Number(s.qty);
    if (s.qty.trim() === "" || !Number.isInteger(q) || q <= 0) return "اكتب عدد القطع";
    if (q > Math.abs(line.diff)) return `عدد القطع حتى ${Math.abs(line.diff)}`;
    if (s.kind === "move" && s.costMode === "custom" && !(Number(s.unitCost) > 0)) return "اكتب تكلفة القطعة";
  }
  if (s.kind === "bearer") { const p = bearerProblem(s.bearer); if (p) return p; }
  if (s.kind === "value" && !s.clearValue) {
    const v = Number(s.approved.replace(/,/g, ""));
    if (s.approved.trim() === "" || !Number.isFinite(v) || v < 0) return "اكتب القيمة المعتمدة";
    if (Math.round(v * 100) > Math.round(line.real * 100)) return `القيمة المعتمدة حتى ${line.real.toLocaleString("en-US")}`;
  }
  if (impactOf(s)) {
    if (!s.effectDate) return "اختر تاريخ التأثير";
    if (!s.countSession) return "اختر تاريخ الجرد";
  }
  if (!s.reason.trim()) return "اكتب سبب التعديل";
  return null;
}

export function editPayload(s: EditState): Record<string, unknown> {
  switch (s.kind) {
    case "qty": return { actual: Number(s.actual) };
    case "link": return { doc_kind: s.doc?.kind, doc_id: s.doc?.id };
    case "bearer": return {
      bearer: s.bearer.bearer,
      employee_id: s.bearer.bearer === "employee" ? s.bearer.employeeId : null,
      partner_id: s.bearer.bearer === "partner" ? s.bearer.partnerId : null,
      mode: s.bearer.bearer === "employee" || s.bearer.bearer === "partner" ? s.bearer.mode : null,
      monthly: s.bearer.bearer === "employee" && s.bearer.mode === "advance" ? Number(s.bearer.monthly) || null : null,
    };
    case "value": return s.clearValue ? { approved: null } : { approved: Number(s.approved.replace(/,/g, "")), gap_to: s.gapTo };
    case "note": return { note: s.note.trim() };
    case "move": return { other_code: s.otherCode, qty: Number(s.qty), cost_mode: s.costMode, unit_cost: s.costMode === "custom" ? Number(s.unitCost) : null };
    case "transfer": return { branch_id: s.branchId, qty: Number(s.qty), other_session: s.otherSession || null };
  }
}

export interface EditResult {
  kind: EditKind; impact: boolean; doc: string | null; effect_date: string | null;
  before: Record<string, any>; after: Record<string, any>;
  line: { delta: number; unit_cost: number; stock_before: number; stock_after: number; short_change: number; surplus_change: number } | null;
  bearers: { records: { doc: string; who: string; mode: string; bearer: string; from: number; to: number; new?: boolean; cancelled?: boolean }[];
             lines: { code: string; name: string; debit: number; credit: number }[] } | null;
  recost: { lines_recosted: number; cogs_change: number } | null;
  id?: string;
}

export async function runEdit(session: string, code: string, s: EditState, preview: boolean): Promise<EditResult> {
  const impact = impactOf(s);
  const { data, error } = await (supabase.rpc as any)("count_edit_after_approval", {
    p_session: session, p_code: code, p_kind: s.kind, p_payload: editPayload(s), p_impact: impact,
    p_effect_date: impact ? s.effectDate : null, p_count_session: impact ? s.countSession : null,
    p_reason: s.kind === "note" ? (s.reason.trim() || s.note.trim()) : s.reason.trim() || null, p_preview: preview,
  });
  if (error) throw new Error(rpcErrorText(error));
  return data as EditResult;
}

export interface CountEditRow {
  id: string; code: string; name: string | null; kind: EditKind; impact: boolean; before: Record<string, any>; after: Record<string, any>;
  reason: string; effect_date: string | null; count_session_id: string | null; doc: string | null; by: string | null; at: string;
}

/** the log of the count: the owner sees «للعلم بس» rows too (the server leaves them out for anyone else) */
export async function fetchEdits(session: string): Promise<CountEditRow[]> {
  const { data, error } = await (supabase.rpc as any)("count_edits_of", { p_session: session });
  if (error) return [];   // before 0408 the function is not there
  return (data ?? []) as CountEditRow[];
}

const BEARER_WORD: Record<string, string> = { year: "السنة الحالية", prior: "أرباح السنوات السابقة", employee: "موظف", partner: "شريك" };

/** one line: what changed */
export function editSummary(e: Pick<CountEditRow, "kind" | "before" | "after">): string {
  const b = e.before ?? {}, a = e.after ?? {};
  switch (e.kind) {
    case "qty": return `الكمية ${b.actual ?? "—"} ← ${a.actual} (الفرق ${b.difference ?? "—"} ← ${a.difference})`;
    case "link": return `ربط ${a.doc ?? "مستند"} — الفرق ${b.difference ?? "—"} ← ${a.difference}`;
    case "bearer": return `من يتحمل: ${b.who || BEARER_WORD[b.bearer] || "—"} ← ${a.who || BEARER_WORD[a.bearer] || "—"}`;
    case "value": return `القيمة المعتمدة: ${b.approved ?? "الحقيقية"} ← ${a.approved ?? "الحقيقية"}`;
    case "note": return a.note ?? "";
  }
}
