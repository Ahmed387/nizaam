/**
 * The rows of the one «الأوعية» card (owner 2026-11-30): per vessel its balance now, the period's in / out / net and fees.
 * A vessel whose numbers are all 0 is hidden and counted; it shows by itself once any number is not 0.
 * Balance: «كاش» from the branch wallets (it has no accounts), every other vessel = Σ its account rows (`vessel_account_balances`,
 * which also returns the «من غير حساب» part); a built-in vessel with no account rows falls back to its wallet balance.
 */
export type VesselAccountRow = { payment_method: string; vessel_account_id: string | null; holder_name: string | null; account_number: string | null;
  is_active: boolean; balance: number; movements: number };
type Totals = { income: number; expense: number; net: number };
export type VesselLine = { method: string; label: string; meaning?: string; balance: number; income: number; expense: number; net: number; fee: number; feeCount: number;
  /** 0363: a shared wallet (settings «مشترك لكل الفروع») shows its WHOLE balance; this is the branch's own part in its books */
  shared?: boolean; branchPart?: number };

/** fee rows of the till (is_fee): an expense = a fee paid, an income = its reversal */
export function feeByMethod(rows: { payment_method: string | null; amount: number | string; type: string }[]) {
  const by = new Map<string, { total: number; count: number }>();
  for (const r of rows) {
    const k = r.payment_method ?? "other";
    const cur = by.get(k) ?? { total: 0, count: 0 };
    cur.total += r.type === "income" ? -Number(r.amount) : Number(r.amount);
    cur.count += r.type === "income" ? -1 : 1;
    by.set(k, cur);
  }
  return by;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function vesselLines(i: {
  channels: { method: string; label: string; meaning?: string }[];
  period: Map<string, Totals>;
  accounts: VesselAccountRow[];
  cashBalance: number;
  walletBalances: Record<string, number>;
  fees: Map<string, { total: number; count: number }>;
  /** while the page shows ONE vessel / account (a card was clicked), the rows shown before stay (they would read 0 now) */
  keep?: Set<string>;
  /** owner 2026-12-08 «إظهار باقي الأوعية»: every vessel, also those with nothing in this branch (a shared number may hold money elsewhere) */
  showAll?: boolean;
  /** 0363 (`branch_spendable`): per shared vessel its whole wallet (every branch) and the branch's own part */
  shared?: Record<string, { whole: number; branchPart: number }>;
}) {
  const all: VesselLine[] = i.channels.map((c) => {
    const t = i.period.get(c.method) ?? { income: 0, expense: 0, net: 0 };
    const rows = i.accounts.filter((a) => a.payment_method === c.method);
    const own = c.method === "cash" ? Number(i.cashBalance || 0)
      : rows.length ? rows.reduce((s, a) => s + Number(a.balance || 0), 0) : Number(i.walletBalances[`${c.method}_balance`] ?? 0);
    const sh = c.method !== "cash" ? i.shared?.[c.method] : undefined;
    const f = i.fees.get(c.method) ?? { total: 0, count: 0 };
    return { method: c.method, label: c.label, meaning: c.meaning, balance: r2(sh ? sh.whole : own), income: r2(t.income), expense: r2(t.expense), net: r2(t.net), fee: r2(f.total), feeCount: f.count,
      ...(sh ? { shared: true, branchPart: r2(sh.branchPart) } : {}) };
  });
  const has = (v: VesselLine) => v.balance !== 0 || v.income !== 0 || v.expense !== 0 || v.fee !== 0 || v.feeCount !== 0;
  const shown = i.showAll ? all : all.filter((v) => has(v) || !!i.keep?.has(v.method));
  const total = shown.reduce((s, v) => ({ balance: s.balance + v.balance, income: s.income + v.income, expense: s.expense + v.expense, net: s.net + v.net, fee: s.fee + v.fee }),
    { balance: 0, income: 0, expense: 0, net: 0, fee: 0 });
  return { shown, hidden: all.length - shown.length, others: all.filter((v) => v.method !== "cash").length, total: { balance: r2(total.balance), income: r2(total.income), expense: r2(total.expense), net: r2(total.net), fee: r2(total.fee) } };
}
