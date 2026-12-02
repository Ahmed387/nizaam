/**
 * How a table LOOKS to one person (owner 2026-12-02 «الأعمدة والصفوف»): saved per table in the browser (`colm:v1:<path>:<id>`),
 * applied with a <style> of `[data-cr]` rules — no cell is edited and no data, print or Excel export is touched.
 * Every field has an «auto» value that adds no CSS at all, so a table nobody changed looks exactly as its page made it.
 */
import { isTableMode, type TableMode } from "@/lib/tableLayout";

export type Density = "auto" | "tight" | "loose";
export type Lines = "auto" | "none" | "h" | "all";
export type TableView = { mode: TableMode; density: Density; lines: Lines; zebra: boolean; hover: boolean };

export const DEFAULT_VIEW: TableView = { mode: "auto", density: "auto", lines: "auto", zebra: false, hover: false };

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

export const isDefaultView = (v: TableView) =>
  v.mode === "auto" && v.density === "auto" && v.lines === "auto" && !v.zebra && !v.hover;

/** reads what was saved; the first version of this setting kept `{ mode, compact }` — `compact` becomes «مضغوط» */
export function parseView(raw: unknown): TableView {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const density: Density = o.density === "tight" || o.density === "loose" ? o.density : o.compact === true ? "tight" : "auto";
  const lines: Lines = o.lines === "none" || o.lines === "h" || o.lines === "all" ? o.lines : "auto";
  return { mode: isTableMode(o.mode) ? o.mode : "auto", density, lines, zebra: o.zebra === true, hover: o.hover === true };
}

const PAD: Record<Exclude<Density, "auto">, string> = { tight: "0.2rem", loose: "0.85rem" };

/** the CSS of the view for the table marked `data-cr="uid"` ("" when nothing was changed) */
export function viewCss(uid: string, v: TableView): string {
  const t = `[data-cr="${uid}"]`;
  const body = `${t} > tbody > tr:not([data-xf-detail])`;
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
  return out.join("\n");
}
