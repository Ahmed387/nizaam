/**
 * How a table LOOKS to one person (owner 2026-12-02 «الأعمدة والصفوف»): saved per table in the browser (`colm:v1:<path>:<id>`),
 * applied with a <style> of `[data-cr]` rules — no cell is edited and no data, print or Excel export is touched.
 * Every field has an «auto» value that adds no CSS at all, so a table nobody changed looks exactly as its page made it.
 */
import { isTableMode, type TableMode } from "@/lib/tableLayout";

export type Density = "auto" | "tight" | "loose";
export type Lines = "auto" | "none" | "h" | "all";
export type Cancelled = "all" | "hide" | "only";
export type TableView = {
  mode: TableMode; density: Density; lines: Lines; zebra: boolean; hover: boolean;
  numbering: boolean;   // a running number before the first column's text
  split: boolean;       // a line where the date changes between two rows
  state: boolean;       // cancelled rows muted, late rows tinted
  cancelled: Cancelled; // show all / hide the cancelled / only the cancelled
  selOnly: boolean;     // only the ticked rows
  shiftRange: boolean;  // Shift + click a tick-box ticks everything between it and the last one
  keys: boolean;        // arrows move between rows, Space ticks the row
  dbl: boolean;         // double-click a row shows its whole text
  stickyHead: boolean;  // the title row stays in view while the table scrolls
  stickyFirst: boolean; // the first column stays in view while the table scrolls sideways
  stickyFoot: boolean;  // the totals row (tfoot) stays in view
  stickyActions: boolean; // the actions column stays at the end edge
  bars: boolean;        // a flat bar behind each amount, as long as the amount is big
  tabular: boolean;     // digits of equal width, so amounts line up
  reading: boolean;     // bigger text
};

export const DEFAULT_VIEW: TableView = { mode: "auto", density: "auto", lines: "auto", zebra: false, hover: false, numbering: false, split: false, state: false, cancelled: "all", selOnly: false, shiftRange: false, keys: false, dbl: false, stickyHead: false, stickyFirst: false, stickyFoot: false, stickyActions: false, bars: false, tabular: false, reading: false };

export const DENSITIES: { id: Density; label: string; hint: string }[] = [
  { id: "tight", label: "مضغوط", hint: "صفوف أقل ارتفاعاً" },
  { id: "auto", label: "عادي", hint: "كما تضبطه الصفحة" },
  { id: "loose", label: "مريح", hint: "صفوف أعلى وأوسع" },
];
export const LINES: { id: Lines; label: string; hint: string }[] = [
  { id: "none", label: "بدون", hint: "بلا خطوط فصل" },
  { id: "auto", label: "الأصلي", hint: "كما تضبطه الصفحة" },
  { id: "h", label: "أفقية", hint: "خط تحت كل صف" },
  { id: "all", label: "كاملة", hint: "خطوط أفقية وعمودية" },
];

export const isDefaultView = (v: TableView) => JSON.stringify(v) === JSON.stringify(DEFAULT_VIEW);

/** reads what was saved; the first version of this setting kept `{ mode, compact }` — `compact` becomes «مضغوط» */
export function parseView(raw: unknown): TableView {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const density: Density = o.density === "tight" || o.density === "loose" ? o.density : o.compact === true ? "tight" : "auto";
  const lines: Lines = o.lines === "none" || o.lines === "h" || o.lines === "all" ? o.lines : "auto";
  const b = (k: string) => o[k] === true;
  return {
    mode: isTableMode(o.mode) ? o.mode : "auto", density, lines, zebra: b("zebra"), hover: b("hover"),
    numbering: b("numbering"), split: b("split"), state: b("state"), cancelled: o.cancelled === "hide" || o.cancelled === "only" ? o.cancelled : "all",
    selOnly: b("selOnly"), shiftRange: b("shiftRange"), keys: b("keys"), dbl: b("dbl"),
    stickyHead: b("stickyHead"), stickyFirst: b("stickyFirst"), stickyFoot: b("stickyFoot"), stickyActions: b("stickyActions"), bars: b("bars"), tabular: b("tabular"), reading: b("reading"),
  };
}

const PAD: Record<Exclude<Density, "auto">, string> = { tight: "0.2rem", loose: "0.85rem" };

/** the CSS of the view for the table marked `data-cr="uid"` ("" when nothing was changed) */
export function viewCss(uid: string, v: TableView, ctx: { numCol?: number; actions?: number[] } = {}): string {
  const t = `[data-cr="${uid}"]`;
  const body = `${t} > tbody > tr:not([data-xf-detail]):not([data-xf-keep])`;
  const out: string[] = [];
  if (v.mode === "wrap") {
    out.push(`${body} > td:not([colspan]) { white-space: normal !important; max-width: none !important; overflow: visible !important; text-overflow: clip !important; overflow-wrap: anywhere; }`);
    out.push(`${body} > td:not([colspan]) :is(div, p, span, a) { white-space: normal !important; overflow: visible !important; text-overflow: clip !important; max-width: none !important; }`);
  }
  if (v.density !== "auto") out.push(`${t} > * > tr > :is(td, th) { padding-top: ${PAD[v.density]} !important; padding-bottom: ${PAD[v.density]} !important; }`);
  if (v.lines === "none") out.push(`${t} > * > tr, ${t} > * > tr > :is(td, th) { border-color: transparent !important; }`);
  if (v.lines === "h" || v.lines === "all") out.push(`${t} > * > tr > :is(td, th) { border-bottom: 1px solid hsl(var(--border)) !important; border-inline: ${v.lines === "all" ? "1px solid hsl(var(--border))" : "0"} !important; }`);
  if (v.zebra) out.push(`${body}:nth-child(even) > td:not(.sticky) { background-color: hsl(var(--muted) / 0.45); }`);
  if (v.hover) out.push(`${body}:hover > td:not(.sticky) { background-color: hsl(var(--muted) / 0.7); }`);
  if (v.numbering && ctx.numCol) {
    out.push(`${t} { counter-reset: crrow; }\n${body} { counter-increment: crrow; }\n${body} > :nth-child(${ctx.numCol}):not([colspan])::before { content: counter(crrow) "\\00a0\\00b7\\00a0"; color: hsl(var(--muted-foreground)); font-size: 0.8em; }`);
  }
  if (v.split) out.push(`${t} > tbody > tr[data-cr-split] > td { border-top: 2px solid hsl(var(--primary) / 0.35) !important; }`);
  if (v.state) {
    out.push(`${t} > tbody > tr[data-cr-state="cancelled"] > td { color: hsl(var(--muted-foreground)) !important; background-color: hsl(var(--muted) / 0.5); }`);
    out.push(`${t} > tbody > tr[data-cr-state="late"] > td { background-color: hsl(var(--warning, 45 93% 47%) / 0.14); }`);
  }
  if (v.cancelled === "hide") out.push(`${t} > tbody > tr[data-cr-state="cancelled"] { display: none !important; }`);
  if (v.cancelled === "only") out.push(`${t} > tbody > tr:not([data-xf-detail]):not([data-xf-keep]):not([data-cr-state="cancelled"]) { display: none !important; }`);
  if (v.selOnly) out.push(`${t} > tbody > tr:not([data-xf-detail]):not([data-xf-keep]):not([data-cr-sel]) { display: none !important; }`);
  if (v.keys) out.push(`${body}:focus-visible { outline: 2px solid hsl(var(--primary)); outline-offset: -2px; }`);
  if (v.dbl) {
    out.push(`${t} > tbody > tr[data-cr-open] > td:not([colspan]) { white-space: normal !important; max-width: none !important; overflow: visible !important; text-overflow: clip !important; overflow-wrap: anywhere; }`);
    out.push(`${t} > tbody > tr[data-cr-open] > td:not([colspan]) :is(div, p, span, a) { white-space: normal !important; overflow: visible !important; text-overflow: clip !important; max-width: none !important; }`);
  }
  if (v.stickyHead || v.stickyFoot) out.push(`*:has(> ${t}) { overflow: auto !important; max-height: 75vh; }`);
  if (v.stickyHead) out.push(`${t} > thead > tr > th { position: sticky !important; top: 0; z-index: 25 !important; background-color: hsl(var(--muted)); }`);
  if (v.stickyFoot) out.push(`${t} > tfoot > tr > :is(td, th) { position: sticky !important; bottom: 0; z-index: 24; background-color: hsl(var(--muted)); }`);
  if (v.stickyActions) for (const i of ctx.actions ?? []) {
    out.push(`${t} > tbody > tr > :nth-child(${i}):not([colspan]) { position: sticky !important; inset-inline-end: 0; z-index: 3; background-color: hsl(var(--card)); box-shadow: inset 1px 0 0 hsl(var(--border)); }`);
    out.push(`${t} > thead > tr > :nth-child(${i}):not([colspan]) { inset-inline-end: 0; z-index: 26 !important; }`);
  }
  if (v.bars) out.push(`${body} > td[data-cr-bar] { background-image: linear-gradient(to left, hsl(var(--primary) / 0.16) var(--crbar), transparent var(--crbar)); }`);
  if (v.tabular) out.push(`${t} td { font-variant-numeric: tabular-nums; }`);
  if (v.reading) out.push(`${t} > * > tr > :is(td, th) { font-size: 1.0625rem !important; line-height: 1.7 !important; }`);
  return out.join("\n");
}
