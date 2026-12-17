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

/** the effect lines shown before saving */
export function lineTransferEffects(p: LineTransferPreview, qty: number, here: string): string[] {
  const from = p.direction === "in" ? p.other_name : here;
  const to = p.direction === "in" ? here : p.other_name;
  const out = [
    `تحويل مخزني ${qty} قطعة من «${from}» إلى «${to}» يُستلم فورًا`,
    `تكلفة القطعة ${p.unit_cost.toLocaleString("en-US")} (متوسط تكلفة الفرع المُرسِل) — الإجمالي ${(p.unit_cost * qty).toLocaleString("en-US")}`,
    `فرق هذا الجرد يصبح ${p.difference > 0 ? "+" : ""}${p.difference - Math.sign(p.difference) * qty}`,
  ];
  if (p.other_line) {
    const otherDiff = Number(p.other_line.actual ?? 0) - Number(p.other_line.system);
    const after = otherDiff + Math.sign(p.difference) * qty;
    out.push(`فرق جرد «${p.other_name}» المفتوح يصبح ${after > 0 ? "+" : ""}${after} (كان ${otherDiff > 0 ? "+" : ""}${otherDiff})`);
  } else if (p.other_count) {
    out.push(`الصنف غير موجود في جرد «${p.other_name}» المفتوح`);
  } else {
    out.push(`«${p.other_name}» ليس له جرد مفتوح — يتغير رصيده فقط`);
  }
  return out;
}
