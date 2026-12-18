/**
 * «تحويل من فرع / لفرع» from a count line (owner «ابدأ المرحلة 2» 2026-12-17, migration 0405, spec 2.2 أ, س4 «بتاريخ اختاره»).
 * A SURPLUS line = the pieces came from another branch and nobody recorded it → the other branch sends them here.
 * A SHORTAGE line = the pieces went to another branch → this branch sends them there.
 * One ordinary stock transfer dated the day the owner picks, received at once; both open counts take it into «النظام».
 */
import { supabase } from "@/integrations/supabase/client";

export interface LineTransferPreview {
  direction: "in" | "out";
  difference: number;
  max_qty: number;
  sender_now: number;
  sender_on_day: number;
  unit_cost: number;
  other_name: string;
  other_count: boolean;
  other_line: { system: number; actual: number | null } | null;
}

export interface LineTransferArgs { item: string; otherBranch: string; qty: number; date: string; reason: string }

const rpc = (args: LineTransferArgs, preview: boolean) =>
  (supabase.rpc as any)("count_line_transfer", {
    p_item: args.item, p_other_branch: args.otherBranch, p_qty: args.qty, p_date: args.date, p_reason: args.reason, p_preview: preview,
  });

export async function previewLineTransfer(args: LineTransferArgs): Promise<LineTransferPreview> {
  const { data, error } = await rpc(args, true);
  if (error) throw error;
  return data as LineTransferPreview;
}

export async function runLineTransfer(args: LineTransferArgs): Promise<{ id: string; transfer_id: string; difference: number }> {
  const { data, error } = await rpc(args, false);
  if (error) throw error;
  return data;
}

/** the action's name on a line: surplus → «تحويل من فرع», shortage → «تحويل لفرع» */
export const lineTransferLabel = (difference: number) => (difference > 0 ? "تحويل من فرع" : "تحويل لفرع");

/** what blocks the button, in the order the owner fills the window; null = ready */
export function lineTransferProblem(f: { otherBranch: string; qty: number; date: string; reason: string; today: string },
  p: LineTransferPreview | null): string | null {
  if (!f.otherBranch) return "اختر الفرع";
  if (!p) return "جارٍ حساب الرصيد…";
  if (!f.date) return "اختر التاريخ";
  if (f.date > f.today) return "لا يمكن اختيار تاريخ في المستقبل";
  if (!Number.isInteger(f.qty) || f.qty <= 0) return "اكتب الكمية";
  if (f.qty > Math.abs(p.difference)) return `الكمية أكبر من الفرق (${Math.abs(p.difference)})`;
  if (f.qty > p.max_qty) {
    const who = p.direction === "in" ? `«${p.other_name}»` : "هذا الفرع";
    return `رصيد ${who} لا يكفي — المتاح ${p.max_qty} (الآن ${p.sender_now}، بتاريخ التحويل ${p.sender_on_day})`;
  }
  if (!f.reason.trim()) return "اكتب السبب";
  return null;
}

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

export interface EffectRow { label: string; before: string; after: string; warn?: boolean }

/** «ما سيحدث» lines (before ← after), shown in the window and on «راجع قبل التنفيذ» */
export function lineTransferEffects(p: LineTransferPreview, qty: number, here: string, money: (n: number) => string): EffectRow[] {
  const sender = p.direction === "in" ? p.other_name : here;
  const rows: EffectRow[] = [
    { label: `رصيد «${sender}» في المخزن`, before: String(p.sender_now), after: String(p.sender_now - qty) },
    { label: `فرق جرد «${here}»`, before: signed(p.difference), after: signed(p.difference - Math.sign(p.difference) * qty) },
  ];
  if (p.other_line) {
    const otherDiff = Number(p.other_line.actual ?? 0) - Number(p.other_line.system);
    rows.push({ label: `فرق جرد «${p.other_name}»`, before: signed(otherDiff), after: signed(otherDiff + Math.sign(p.difference) * qty) });
  }
  rows.push({ label: "قيمة التحويل", before: `${qty} × ${money(p.unit_cost)}`, after: money(p.unit_cost * qty) });
  return rows;
}

/** the note under «ما سيحدث» about the other branch's count */
export function otherCountNote(p: LineTransferPreview): string {
  if (p.other_line) return `يتعدّل سطر الصنف في جرد «${p.other_name}» المفتوح أيضًا حتى لا يُحسب الفرق مرتين.`;
  if (p.other_count) return `الصنف غير موجود في جرد «${p.other_name}» المفتوح — يتغير رصيده فقط.`;
  return `«${p.other_name}» ليس له جرد مفتوح — يتغير رصيده فقط.`;
}

/**
 * «صنف غلط وفرع غلط» (migration 0406, spec 2.2 ب): the pieces of item X short in branch A were counted in branch B under item Y.
 * One server call = «تحويل لفرع» of X from A to B on the chosen day + «نقل بين الأصناف» X → Y in B's count.
 */
export interface CrossMovePreview { transfer: LineTransferPreview; move: import("@/lib/countItemMoves").MovePreview }
export interface CrossLine { id: string; session_id: string; code: string; name: string; system: number; actual: number; difference: number }
export interface CrossMoveArgs { shortItem: string; overItem: string; qty: number; date: string; mode: import("@/lib/countItemMoves").CostMode; unit: number | null; reason: string }

const crossRpc = (a: CrossMoveArgs, preview: boolean) => (supabase.rpc as any)("count_cross_move", {
  p_short_item: a.shortItem, p_over_item: a.overItem, p_qty: a.qty, p_date: a.date, p_cost_mode: a.mode, p_unit_cost: a.unit,
  p_reason: a.reason, p_preview: preview,
});
export async function previewCrossMove(a: CrossMoveArgs): Promise<CrossMovePreview> {
  const { data, error } = await crossRpc(a, true);
  if (error) throw error;
  return data as CrossMovePreview;
}
export async function runCrossMove(a: CrossMoveArgs): Promise<{ transfer: { transfer_id: string }; move: { number: string; diff: number } }> {
  const { data, error } = await crossRpc(a, false);
  if (error) throw error;
  return data;
}

/** the other branch's open-count lines that can pair with this line: this short → their surplus, this surplus → their shortage */
export function crossCandidates(lines: CrossLine[], thisDifference: number, thisCode: string): CrossLine[] {
  return lines
    .filter((l) => l.code !== thisCode && (thisDifference < 0 ? l.difference > 0 : l.difference < 0))
    .sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference) || a.name.localeCompare(b.name));
}

/** the largest quantity: the sender's stock on the day, the short line's shortage and the over line's surplus */
export const crossMax = (p: CrossMovePreview, shortBy: number, overBy: number) =>
  Math.max(0, Math.min(p.transfer.max_qty, Math.abs(shortBy), Math.abs(overBy)));
