/** Title of the treasury balance card: names the vessels whose balances the big number adds up (owner 2026-12-03). */
export interface VesselChoice { value: string; label: string; balance: number }

const nameOf = (c: VesselChoice) => (c.value === "cash" ? `${c.label} (الدرج)` : c.label);

export function balanceTitle(choices: VesselChoice[], picked: string[]): string {
  const chosen = choices.filter((c) => picked.includes(c.value));
  if (!choices.length || chosen.length === choices.length) return "رصيد الخزينة الآن (كل الأوعية)";
  if (chosen.length === 0) return "رصيد الخزينة — اختر وعاءً";
  return `رصيد الخزينة — ${chosen.map(nameOf).join(" + ")}`;
}

/** The big number: every vessel → the till's own balance; otherwise the sum of the ticked vessels. */
export function balanceShown(choices: VesselChoice[], picked: string[], cumulative: number): number {
  const chosen = choices.filter((c) => picked.includes(c.value));
  if (!choices.length || chosen.length === choices.length) return cumulative;
  return Math.round(chosen.reduce((t, c) => t + c.balance, 0) * 100) / 100;
}
