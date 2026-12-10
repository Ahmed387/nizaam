// «حوالة بين حسابين» (migration 0333, owner 2026-12-05): one account paid another one directly on our behalf.
// The payer's account moves like a receipt from him, the receiver's like a payment to him; no till, wallet, limit or profit moves.
import { netAfter } from "@/lib/netBalance";

export type Side = "customer" | "supplier";

/** The sides an account may be used on: a «عميل ومورد» picks one. */
export function sidesOf(type: string | null | undefined): Side[] {
  if (type === "customer") return ["customer"];
  if (type === "supplier") return ["supplier"];
  return ["customer", "supplier"];
}

/** The usual case is «عميل حوّل لمورد»: the payer defaults to his customer side, the receiver to his supplier side. */
export function defaultSide(type: string | null | undefined, role: "from" | "to"): Side {
  const s = sidesOf(type);
  if (s.length === 1) return s[0];
  return role === "from" ? "customer" : "supplier";
}

export const sideWord = (s: Side) => (s === "customer" ? "عميل" : "مورد");

export interface TransferDraft {
  fromId: string | null;
  toId: string | null;
  amount: string;
  date: string;
  time: string;
  /** how the payer paid the receiver (owner 2026-12-05): required; numbers / operation are optional */
  method?: string;
}

/** What blocks saving (null = fine). `today` / `now` are Cairo's «YYYY-MM-DD» / «HH:MM». */
export function transferProblem(d: TransferDraft, today: string, now: string): string | null {
  if (!d.fromId) return "اختر الحساب المُحوِّل";
  if (!d.toId) return "اختر الحساب المستلِم";
  if (d.fromId === d.toId) return "اختر حسابين مختلفين";
  const a = Number(String(d.amount).replace(/[٠-٩]/g, (c) => String("٠١٢٣٤٥٦٧٨٩".indexOf(c))).replace(/,/g, ""));
  if (!(a > 0)) return "اكتب المبلغ";
  if (d.method !== undefined && !d.method) return "اختر طريقة الدفع التي دفع بها";
  if (!d.date) return "اختر التاريخ";
  if (d.date < "2026-01-01") return "يجب أن يكون التاريخ في 2026";
  if (d.date > today) return "هذا التاريخ لم يأتِ بعد";
  if (d.time && !/^\d{2}:\d{2}$/.test(d.time)) return "اكتب الساعة بشكل صحيح";
  if (d.time && d.date === today && d.time > now) return "هذه الساعة لم تأتِ بعد";
  return null;
}

/** The two balances after the transfer (the screen's net: + = دائن علينا له, − = مدين لنا عنده). */
export function transferEffect(fromNet: number, toNet: number, amount: number) {
  return { fromAfter: netAfter(fromNet, "receipt", amount), toAfter: netAfter(toNet, "payment", amount) };
}

/** the tab «حوالات بين الحسابات» in the till (owner 2026-12-10): one word per hawala */
export type HawalaState = "done" | "waiting" | "rejected" | "cancelled";
export const HAWALA_STATE_LABEL: Record<HawalaState, string> = {
  done: "تمت", waiting: "تنتظر موافقة الفرع الآخر", rejected: "مرفوضة", cancelled: "ملغاة",
};
export function hawalaState(r: { status?: string | null; approval_status?: string | null }): HawalaState {
  if (r.status === "cancelled") return "cancelled";
  if (r.approval_status === "rejected") return "rejected";
  if (r.approval_status === "pending") return "waiting";
  return "done";
}
/** «الحركات النشطة / الملغاة» (src/lib/treasuryView.ts): a cancelled or refused hawala is in «الملغاة» */
export const hawalaInView = (r: { status?: string | null; approval_status?: string | null }, view: "active" | "cancelled") => {
  const s = hawalaState(r);
  return view === "cancelled" ? s === "cancelled" || s === "rejected" : s === "done" || s === "waiting";
};
