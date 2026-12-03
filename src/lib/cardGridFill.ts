// KPI card rows (owner 2026-11-29, completed 2026-12-03): a card that is hidden (switched off, or no permission) is gone
// completely and the cards left share the row; the last row is never left half empty; a value too wide for its card
// shrinks instead of wrapping. Pure parts tested in cardGridFill.test.ts; the DOM pass is `CardGridFill` (mounted once in App).

/** Columns a grid should use: fewer cards than its columns → exactly that many (the row is filled); else unchanged. */
export function fillColumns(cards: number, columns: number): number | null {
  if (cards <= 0 || columns <= 1) return null;
  return cards < columns ? cards : null;
}

/**
 * How to lay out `cards` cards on a grid of `columns` columns so that every row is full:
 * - fewer cards than columns → `columns` = the number of cards, no spans;
 * - a last row with `r` cards (0 < r < columns) → the grid gets columns × r tracks, every card spans r of them and
 *   the r cards of the last row span `columns` each — all rows full, every row's cards the same width;
 * - otherwise null (nothing to do).
 */
export function gridPlan(cards: number, columns: number): { columns: number; spans: number[] | null } | null {
  if (cards <= 0 || columns <= 1) return null;
  if (cards < columns) return { columns: cards, spans: null };
  const r = cards % columns;
  if (r === 0) return null;
  return { columns: columns * r, spans: Array.from({ length: cards }, (_, i) => (i >= cards - r ? columns : r)) };
}

/** Scale for a value that is `content` px wide in a `box` px card (never below 0.55 — still readable). */
export function fitScale(content: number, box: number): number {
  if (!(content > 0) || !(box > 0) || content <= box + 1) return 1;
  return Math.max(0.55, Math.floor((box / content) * 100) / 100);
}
