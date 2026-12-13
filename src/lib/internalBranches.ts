// «الفروع الداخلية» (migration 0341): every branch has an account at every other branch, carrying only transfers
// (goods at the sender's average cost, money between branches, cross-branch hawala). + = the other branch owes us.
import { supabase } from "@/integrations/supabase/client";

export type IbMode = "debt" | "track";
export type IbWhenOff = "record" | "skip";
export type IbBranchSetting = { enabled: boolean; mode: IbMode; when_off: IbWhenOff };
export type IbSettings = {
  master: boolean;
  can_edit: boolean;
  branches: (IbBranchSetting & { branch_id: string; name: string; on: boolean })[];
};
export type IbAccount = {
  other_branch_id: string; name: string; balance: number; gave: number; took: number;
  gave_stock: number; took_stock: number; gave_money: number; took_money: number;
  gave_hawala: number; took_hawala: number; lines: number; last_date: string | null;
};
export type IbAccounts = { on: boolean; master: boolean; mode: IbMode; rows: IbAccount[] };
export type IbLine = {
  line_date: string | null; kind: string; reference: string | null; description: string | null;
  amount: number; balance: number; source_table: string | null; source_id: string | null; is_opening: boolean;
};

/** What a branch's switch means, given the company switch. */
export function branchState(master: boolean, s: IbBranchSetting): { on: boolean; locked: boolean; label: string } {
  if (!master) return { on: false, locked: true, label: "موقوف من إدارة الفروع" };
  if (s.enabled) return { on: true, locked: false, label: s.mode === "track" ? "مفعّل — متابعة فقط" : "مفعّل — دين يُسدَّد" };
  return { on: false, locked: false, label: s.when_off === "record" ? "معطّل — يسجّل في الخلفية" : "معطّل — لا يسجّل" };
}

/** Words for an account balance: «دين» speaks of who owes whom, «متابعة» only of the flow. */
export function balanceText(balance: number, mode: IbMode): { side: string; note: string } {
  const b = Math.round(balance * 100) / 100;
  if (mode === "track") {
    if (b > 0) return { side: "أعطينا", note: "أعطينا أكثر مما أخذنا (متابعة فقط)" };
    if (b < 0) return { side: "أخذنا", note: "أخذنا أكثر مما أعطينا (متابعة فقط)" };
    return { side: "متساوي", note: "متساوي (متابعة فقط)" };
  }
  if (b > 0) return { side: "مدين", note: "الفرع الآخر مدين لنا" };
  if (b < 0) return { side: "دائن", note: "علينا للفرع الآخر" };
  return { side: "متساوي", note: "لا شيء بين الفرعين" };
}

export function kindLabel(kind: string): string {
  return ({ stock: "بضاعة", money: "فلوس", hawala: "حوالة", opening: "رصيد سابق" } as Record<string, string>)[kind] ?? kind;
}

/** The owner changes a branch's switch only while the company switch is on. */
export const canEditBranch = (isOwner: boolean, master: boolean) => isOwner && master;

/** A hawala waits for the other branch unless it is inside one branch or made by the owner. */
export const hawalaNeedsApproval = (fromBranch: string, toBranch: string, isOwner: boolean) => fromBranch !== toBranch && !isOwner;

export async function fetchIbSettings(): Promise<IbSettings> {
  const { data, error } = await supabase.rpc("ib_settings" as any);
  if (error) throw error;
  return data as any;
}
export async function setIbMaster(enabled: boolean): Promise<IbSettings> {
  const { data, error } = await supabase.rpc("ib_set_master" as any, { p_enabled: enabled } as any);
  if (error) throw error;
  return data as any;
}
export async function setIbBranch(branch: string, s: IbBranchSetting): Promise<IbSettings> {
  const { data, error } = await supabase.rpc("ib_set_branch" as any,
    { p_branch: branch, p_enabled: s.enabled, p_mode: s.mode, p_when_off: s.when_off } as any);
  if (error) throw error;
  return data as any;
}
export async function fetchIbAccounts(branch: string): Promise<IbAccounts> {
  const { data, error } = await supabase.rpc("ib_accounts" as any, { p_branch: branch } as any);
  if (error) throw error;
  return data as any;
}
export async function fetchIbStatement(branch: string, other: string, from?: string, to?: string): Promise<IbLine[]> {
  const { data, error } = await supabase.rpc("ib_statement" as any,
    { p_branch: branch, p_other: other, p_from: from ?? null, p_to: to ?? null } as any);
  if (error) throw error;
  return (data as any) ?? [];
}

/**
 * The branch page (owner 2026-12-13 «زيه زى صفحة العميل/المورد»): tabs of the transfers account and its top figures.
 * + = we gave (the other branch owes us, مدين), − = we took (دائن).
 */
export type IbTab = "all" | "stock_out" | "stock_in" | "money" | "hawala";
export const IB_TABS: { key: IbTab; label: string; noun: string }[] = [
  { key: "all", label: "كل الحركات", noun: "حركة" },
  { key: "stock_out", label: "بضاعة أعطيناها", noun: "تحويل" },
  { key: "stock_in", label: "بضاعة أخذناها", noun: "تحويل" },
  { key: "money", label: "تحويلات الفلوس", noun: "تحويل" },
  { key: "hawala", label: "الحوالات", noun: "حوالة" },
];
export const isIbTab = (v: string | null): v is IbTab => IB_TABS.some((t) => t.key === v);
export const ibTabOf = (l: Pick<IbLine, "kind" | "amount">): IbTab | null =>
  l.kind === "stock" ? (l.amount >= 0 ? "stock_out" : "stock_in") : l.kind === "money" ? "money" : l.kind === "hawala" ? "hawala" : null;

export type IbSummary = Record<IbTab, { count: number; amount: number }>;
/** counts and totals per tab (the opening row is never counted); `amount` is the absolute value moved */
export function ibSummary(lines: IbLine[]): IbSummary {
  const s = Object.fromEntries(IB_TABS.map((t) => [t.key, { count: 0, amount: 0 }])) as IbSummary;
  for (const l of lines) {
    if (l.is_opening) continue;
    const k = ibTabOf(l);
    s.all.count += 1; s.all.amount += Math.abs(Number(l.amount) || 0);
    if (k) { s[k].count += 1; s[k].amount += Math.abs(Number(l.amount) || 0); }
  }
  for (const k of Object.keys(s) as IbTab[]) s[k].amount = Math.round(s[k].amount * 100) / 100;
  return s;
}

/** the three cards of «الفروع الداخلية»: what the other branches owe us, what we owe them, and the net (+ = مدين لنا) */
export function ibTotals(rows: Pick<IbAccount, "balance">[]): { debit: number; credit: number; net: number; debitCount: number; creditCount: number } {
  let debit = 0, credit = 0, debitCount = 0, creditCount = 0;
  for (const r of rows) {
    const b = Math.round((Number(r.balance) || 0) * 100) / 100;
    if (b > 0) { debit += b; debitCount += 1; } else if (b < 0) { credit -= b; creditCount += 1; }
  }
  debit = Math.round(debit * 100) / 100; credit = Math.round(credit * 100) / 100;
  return { debit, credit, net: Math.round((debit - credit) * 100) / 100, debitCount, creditCount };
}
