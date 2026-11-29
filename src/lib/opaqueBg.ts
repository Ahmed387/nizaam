/**
 * The colour a row really shows (owner 2026-11-29 «عمود الإجراءات مش واخد نفس لون الجدول»): a row's own background is
 * often see-through (striped rows «bg-surface-2/30»), painted over the table / card under it. A sticky cell must be
 * opaque (the cells scrolling under it may not show through), so it gets this colour: every see-through layer from the
 * row down to the first opaque one, mixed in paint order.
 */
export type Rgba = { r: number; g: number; b: number; a: number };

export function parseColor(c: string | null | undefined): Rgba | null {
  if (!c) return null;
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(c.trim());
  if (!m) return c.trim() === "transparent" ? { r: 0, g: 0, b: 0, a: 0 } : null;
  const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  return { r: +m[1], g: +m[2], b: +m[3], a };
}

/** `top` painted over an opaque `under`. */
export const over = (top: Rgba, under: Rgba): Rgba => ({
  r: top.r * top.a + under.r * (1 - top.a),
  g: top.g * top.a + under.g * (1 - top.a),
  b: top.b * top.a + under.b * (1 - top.a),
  a: 1,
});

/** Layers from the element outward (its own first); the first opaque one ends it. Falls back to `base` (white). */
export function flatten(layers: (Rgba | null)[], base: Rgba = { r: 255, g: 255, b: 255, a: 1 }): Rgba {
  const seen: Rgba[] = [];
  for (const l of layers) {
    if (!l || l.a <= 0) continue;
    seen.push(l);
    if (l.a >= 1) break;
  }
  let out = seen.length && seen[seen.length - 1].a >= 1 ? seen.pop()! : base;
  for (let i = seen.length - 1; i >= 0; i--) out = over(seen[i], out);
  return out;
}

export const rgbText = (c: Rgba) => `rgb(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)})`;

/** The opaque colour an element shows (browser only). */
export function shownBackground(el: Element | null): string | null {
  if (!el || typeof window === "undefined") return null;
  const layers: (Rgba | null)[] = [];
  for (let n: Element | null = el; n; n = n.parentElement) {
    const c = parseColor(getComputedStyle(n).backgroundColor);
    layers.push(c);
    if (c && c.a >= 1) break;
  }
  return rgbText(flatten(layers));
}
