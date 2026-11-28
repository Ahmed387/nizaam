/**
 * The column tools (تثبيت العمود / ملاءمة المحتوى / إخفاء العمود / إعادة ضبط المقاس) of a header cell, registered by
 * `ColumnResizeLayer` and shown at the bottom of the column's ONE «⋯» menu — the Excel filter's menu when the column has
 * a filter, else the layer's own (owner 2026-11-28 «زرار واحد بس في كل عنوان، شكله ⋯»).
 */
export type ColumnTool = { id: "pin" | "fit" | "hide" | "reset"; label: string; run: () => void };
const tools = new WeakMap<HTMLElement, () => ColumnTool[]>();
export const setColumnTools = (th: HTMLElement, get: () => ColumnTool[]) => { tools.set(th, get); };
export const columnToolsOf = (el: Element | null | undefined): ColumnTool[] => {
  const th = el?.closest?.("th") as HTMLElement | null;
  const get = th ? tools.get(th) : undefined;
  return get ? get() : [];
};
