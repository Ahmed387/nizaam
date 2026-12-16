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
export function transferEffect(fromNet: number, toNet: number, amount: number, toAmount: number = amount) {
  return { fromAfter: netAfter(fromNet, "receipt", amount), toAfter: netAfter(toNet, "payment", toAmount) };
}

/** 0394 (owner 2026-12-16 «جارحى حول لعميل 25 الف … هحسبها 24750 … ربح 250»): who carries a hawala's fee */
export type HawalaFeeBearer = "none" | "payer" | "receiver" | "us";
/** the amounts booked on the two accounts — mirrors public._ct_fee_amounts */
export function hawalaFeeAmounts(amount: number, fee: number, bearer: HawalaFeeBearer): { from: number; to: number } {
  const r = (n: number) => Math.round(n * 100) / 100;
  const F = bearer === "none" ? 0 : Math.max(Number(fee) || 0, 0);
  return {
    from: r(amount - (bearer === "payer" ? F : 0) + (bearer === "us" ? F : 0)),
    to: r(amount + (bearer === "receiver" ? F : 0)),
  };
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

// ONE hawala screen (owner «نفذ» 2026-12-13): no «في نفس الفرع / مع فرع آخر» choice. Each account gets its branch:
// several branches with a balance → «في أنهي فرع؟» (each with its balance there, the pick is the confirmation);
// one branch (or none: his home branch) → chosen for him, but the person confirms it before saving.
// A branch whose balances the person may not read (a branch manager of another branch) comes back as net = null (2026-12-16:
// before, one refused branch failed the whole lookup → no «تأكيد الفرع» and the save said «اختر فرع الحساب»).
export type BranchChoice = { id: string; name: string; net: number | null };
export function branchChoices(nets: { id: string; name: string; net: number | null }[], home: string | null | undefined): BranchChoice[] {
  const withBal: BranchChoice[] = nets.filter((b) => b.net != null && Math.abs(b.net) >= 0.005);
  const h = nets.find((b) => b.id === home);
  // his own branch is one we cannot read: it may hold his balance, so it is always offered
  if (h && h.net == null && !withBal.some((b) => b.id === h.id)) withBal.push(h);
  if (withBal.length) return withBal;
  const d = h ?? nets[0];
  return d ? [{ ...d, net: d.net == null ? null : 0 }] : [];
}
/** the branch whose request it is: ours when it is one of the two, else the payer's (or the receiver's) branch when the owner — or
 *  someone whose «حوالة بين حسابين» key is open there (0393, owner 2026-12-16 «زى المالك») — may make it; null = not allowed */
export function requestBranch(current: string, fromBr: string, toBr: string, may: boolean | ((branch: string) => boolean)): string | null {
  if (current === fromBr || current === toBr) return current;
  const can = typeof may === "function" ? may : () => may;
  if (can(fromBr)) return fromBr;
  if (can(toBr)) return toBr;
  return null;
}
/** what still stops the save about the two branches (null = fine) */
export function branchProblem(p: { fromId: string | null; toId: string | null; fromBr: string | null; toBr: string | null; fromOk: boolean; toOk: boolean;
  current: string; currentName: string; isOwner: boolean | ((branch: string) => boolean) }): string | null {
  if (p.fromId && !p.fromBr) return "اختر فرع الحساب المحوِّل";
  if (p.toId && !p.toBr) return "اختر فرع الحساب المستلِم";
  if (p.fromId && !p.fromOk) return "أكّد فرع الحساب المحوِّل";
  if (p.toId && !p.toOk) return "أكّد فرع الحساب المستلِم";
  if (p.fromBr && p.toBr && !requestBranch(p.current, p.fromBr, p.toBr, p.isOwner)) return `أحد الفرعين لازم يكون فرعك («${p.currentName}»)`;
  return null;
}
