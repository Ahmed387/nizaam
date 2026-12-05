/**
 * A vessel switched off («مُفعّل» off in settings → طرق الدفع) disappears from everything but the reports (owner
 * 2026-12-05 «عاوزه يختفي خالص من كل حاجة … ماعدا حاجة واحدة بس التقارير»; answer «(أ)»: it may be switched off with a
 * balance, and it leaves the page together with its balance — «جميع الأوعية» drops by it, the books are untouched).
 * Screens that hide it: the treasury page (vessel list, balance card, vessels table, movements, totals, filters, Excel /
 * PDF of the page), the payment choices (`choosable`), the vessel pickers and lists (`visibleVessel`).
 * The cash drawer is never switched off.
 */
export type VesselFlag = { value: string; is_enabled?: boolean | null };

/** the keys of the vessels switched off (cash never) */
export function disabledVesselKeys(options: VesselFlag[]): string[] {
  return options.filter((o) => o.value !== "cash" && o.is_enabled === false).map((o) => o.value).sort();
}

/**
 * PostgREST `or` filter that keeps every row but those of the vessels switched off — a row with no payment method
 * (= cash) stays (a plain «not in» would drop it). null = nothing to leave out.
 */
export function notInList(keys: string[]): string | null {
  return keys.length ? `payment_method.is.null,payment_method.not.in.(${keys.map((k) => `"${k.replace(/"/g, "")}"`).join(",")})` : null;
}

/** the rows of vessels still on */
export function withoutDisabled<T extends { payment_method?: string | null }>(rows: T[], keys: string[]): T[] {
  if (!keys.length) return rows;
  const off = new Set(keys);
  return rows.filter((r) => !off.has(String(r.payment_method ?? "cash")));
}

/** the till's total without the balances of the vessels switched off */
export function totalWithoutDisabled(total: number, keys: string[], balanceOf: (m: string) => number): number {
  const out = keys.reduce((t, m) => t - (Number(balanceOf(m)) || 0), Number(total) || 0);
  return Math.round(out * 100) / 100;
}
