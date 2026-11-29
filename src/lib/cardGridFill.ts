// KPI card rows (owner 2026-11-29): a card that is hidden (switched off, or no permission) is gone completely and the
// cards left share the row; a value too wide for its card shrinks instead of wrapping. Pure parts tested in
// cardGridFill.test.ts; the DOM pass is `CardGridFill` (mounted once in App).

/** Columns a grid should use: fewer cards than its columns → exactly that many (the row is filled); else unchanged. */
export function fillColumns(cards: number, columns: number): number | null {
  if (cards <= 0 || columns <= 1) return null;
  return cards < columns ? cards : null;
}

/** Scale for a value that is `content` px wide in a `box` px card (never below 0.55 — still readable). */
export function fitScale(content: number, box: number): number {
  if (!(content > 0) || !(box > 0) || content <= box + 1) return 1;
  return Math.max(0.55, Math.floor((box / content) * 100) / 100);
}
