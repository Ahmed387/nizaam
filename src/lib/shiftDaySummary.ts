/**
 * «قفل الوردية وخروج» (migration 0352, owner «طبق» 2026-12-09): what the cashier did since the shift opened.
 * `shift_day_summary(shift)` reads; `summaryLines` turns it into the lines on screen (a line is skipped when nothing happened).
 */
import { supabase } from "@/integrations/supabase/client";

interface CountTotal { count: number; total: number }
interface CountPieces { count: number; pieces: number }
export interface ShiftDaySummary {
  shift_id: string; status: string; branch_id: string; branch: string | null; cashier: string | null;
  opened_at: string; until: string; opening_cash: number | null; expected_cash: number | null;
  sales: CountTotal; sales_cancelled: number; returns: CountTotal; receipts: CountTotal; payments: CountTotal;
  money: { method: string; label: string; in: number; out: number }[];
  transfers_sent: CountTotal; transfers_received: CountTotal; stock_sent: CountPieces; stock_received: CountPieces;
}

export async function fetchShiftDaySummary(shiftId: string): Promise<ShiftDaySummary> {
  const { data, error } = await (supabase.rpc as any)("shift_day_summary", { p_shift: shiftId });
  if (error) throw error;
  return data as ShiftDaySummary;
}

export interface SummaryLine { key: string; label: string; detail: string; amount?: number; tone?: "in" | "out"; link?: string }

export function summaryLines(s: ShiftDaySummary, fmt: (n: number) => string): SummaryLine[] {
  const b = s.branch_id;
  const out: SummaryLine[] = [];
  const n = (x: { count: number } | undefined) => Number(x?.count ?? 0);
  if (n(s.sales)) out.push({ key: "sales", label: "المبيعات", detail: `${n(s.sales)} فاتورة`, amount: Number(s.sales.total), tone: "in", link: `/branch/${b}/invoices` });
  if (Number(s.sales_cancelled)) out.push({ key: "sales_cancelled", label: "فواتير ملغاة", detail: `${s.sales_cancelled} فاتورة`, link: `/branch/${b}/invoices` });
  if (n(s.returns)) out.push({ key: "returns", label: "مرتجعات البيع", detail: `${n(s.returns)} مرتجع`, amount: Number(s.returns.total), tone: "out", link: `/branch/${b}/invoices` });
  if (n(s.receipts)) out.push({ key: "receipts", label: "سندات قبض", detail: `${n(s.receipts)} سند`, amount: Number(s.receipts.total), tone: "in", link: `/branch/${b}/treasury?tab=receipts` });
  if (n(s.payments)) out.push({ key: "payments", label: "سندات صرف", detail: `${n(s.payments)} سند`, amount: Number(s.payments.total), tone: "out", link: `/branch/${b}/treasury?tab=payments` });
  if (n(s.transfers_sent)) out.push({ key: "transfers_sent", label: "تحويلات أموال مرسلة", detail: `${n(s.transfers_sent)} تحويل`, amount: Number(s.transfers_sent.total), tone: "out", link: `/branch/${b}/treasury?tab=transfers` });
  if (n(s.transfers_received)) out.push({ key: "transfers_received", label: "تحويلات أموال مستلمة", detail: `${n(s.transfers_received)} تحويل`, amount: Number(s.transfers_received.total), tone: "in", link: `/branch/${b}/treasury?tab=transfers` });
  if (n(s.stock_sent)) out.push({ key: "stock_sent", label: "بضاعة مرسلة لفروع", detail: `${n(s.stock_sent)} نقل — ${s.stock_sent.pieces} قطعة`, link: `/branch/${b}/transfers` });
  if (n(s.stock_received)) out.push({ key: "stock_received", label: "بضاعة مستلمة من فروع", detail: `${n(s.stock_received)} نقل — ${s.stock_received.pieces} قطعة`, link: `/branch/${b}/transfers` });
  void fmt;
  return out;
}
