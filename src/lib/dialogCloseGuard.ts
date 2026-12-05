/**
 * What makes a dialog «dirty» for the close guard in src/components/ui/dialog.tsx (owner 2026-12-05: a click outside
 * the «سند قبض جديد» window by mistake closed it and lost what was typed, with no question).
 *
 * Only the person's own actions count (the dialog checks `isTrusted`), so values the screen fills in by itself on open
 * (today's date, «نقدي») never ask:
 *  - typing / choosing in an input, textarea, native select, checkbox or file input;
 *  - picking an option of a list (Radix Select / combobox / menu), a checkbox / radio / switch, or a calendar day.
 * A search box (type="search", a placeholder that starts with «بحث» / «ابحث») or anything inside [data-no-dirty] does not
 * count: filtering a list is not data to lose.
 */
export const CLOSE_TITLE = "هل تريد إغلاق النافذة؟";
export const CLOSE_MESSAGE = "توجد بيانات لم تُحفظ — إذا أغلقت النافذة ستضيع.";
export const CLOSE_GO = "الإغلاق دون حفظ";
export const CLOSE_STAY = "البقاء في النافذة";

const SEARCH_RX = /^\s*(ابحث|بحث|search)/i;

function ignored(el: Element): boolean {
  if (el.closest("[data-no-dirty]")) return true;
  const input = el.closest("input");
  if (input) {
    if (input.type === "search") return true;
    if (SEARCH_RX.test(input.getAttribute("placeholder") ?? "")) return true;
    if (input.closest("[cmdk-input-wrapper]") || input.hasAttribute("cmdk-input")) return true;
  }
  return false;
}

/** an input / change event on this element means the person entered data */
export function isDirtyingInput(el: Element | null): boolean {
  if (!el || typeof el.closest !== "function") return false;
  if (!el.closest("input, textarea, select, [contenteditable='true']")) return false;
  return !ignored(el);
}

const PICK_SELECTOR = [
  "[role='option']",
  "[role='menuitemradio']",
  "[role='menuitemcheckbox']",
  "[role='checkbox']",
  "[role='radio']",
  "[role='switch']",
  "button[name='day']",
  "[role='gridcell'] button",
].join(", ");

/** a click / pointer-up on this element means the person chose a value */
export function isDirtyingClick(el: Element | null): boolean {
  if (!el || typeof el.closest !== "function") return false;
  if (!el.closest(PICK_SELECTOR)) return false;
  return !ignored(el);
}

/**
 * the person's own action: the browser marks it `isTrusted`. `nizamUser` lets a test stand for a real keystroke (jsdom
 * cannot make a trusted event); it can only ADD a question before closing, never skip one.
 */
export function isUserEvent(ev: Event): boolean {
  return ev.isTrusted === true || (ev as Event & { nizamUser?: boolean }).nizamUser === true;
}
