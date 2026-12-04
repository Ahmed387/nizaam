// Keyboard shortcuts of the sale screen (owner 2026-11-16 «اختصارات كيبورد في شاشة البيع … نفذها»).
// ONE list: the sale screen reads `saleShortcut()` and the «اختصارات» tab of the guide (and the «?» window on the
// sale screen) show `SALE_SHORTCUTS` — so what is taught is exactly what works.

export type SaleAction =
  | "search" | "customer" | "payment" | "save" | "save_print" | "save_new" | "qty_up" | "qty_down" | "remove_last" | "help"
  | "qty" | "price" | "discount" | "remove_line";

export type ShortcutInfo = { keys: string[]; action: SaleAction | "pick" | "close" | "global"; title: string; how: string };

export const SALE_SHORTCUTS: ShortcutInfo[] = [
  { keys: ["F2", "/"], action: "search", title: "البحث عن صنف",
    how: "يودّيك لخانة البحث من أي مكان في الشاشة. اكتب جزءاً من الاسم أو الكود." },
  { keys: ["↓", "↑", "Enter"], action: "pick", title: "اختيار صنف من النتائج",
    how: "تتنقل الأسهم بين النتائج. Enter يضيف الصنف وينقلك لخانة الكمية، ثم Enter للسعر، ثم Enter يرجعك للبحث للصنف التالي." },
  { keys: ["F3"], action: "qty", title: "الكمية", how: "يودّيك لكمية السطر المحدد (آخر سطر لو لم تحدد سطراً)." },
  { keys: ["F6"], action: "price", title: "السعر", how: "يودّيك لسعر السطر المحدد." },
  { keys: ["F7"], action: "discount", title: "الخصم", how: "يودّيك لخانة خصم الفاتورة في الملخص." },
  { keys: ["F8"], action: "remove_line", title: "حذف السطر المحدد", how: "يحذف السطر المحدد (أو آخر سطر) من الفاتورة." },
  { keys: ["↑"], action: "pick", title: "تعديل سطر سابق", how: "وخانة البحث فارغة: السهم لأعلى يفتح كمية آخر سطر لتعدّلها." },
  { keys: ["+"], action: "qty_up", title: "زوّد الكمية", how: "يزيد كمية آخر صنف أُضيف قطعةً واحدة. يعمل وخانة البحث فارغة، أو والمؤشر خارج أي خانة." },
  { keys: ["-"], action: "qty_down", title: "قلّل الكمية", how: "يقلّل كمية آخر صنف قطعة (أقل شيء 1)." },
  { keys: ["Delete"], action: "remove_last", title: "شيل آخر صنف", how: "يزيل آخر صنف تمت إضافته من الفاتورة." },
  { keys: ["F4"], action: "customer", title: "اختيار العميل", how: "يفتح قائمة العملاء واكتب الاسم أو التليفون، الأسهم وEnter للاختيار." },
  { keys: ["Ctrl+S", "F9"], action: "save", title: "حفظ الفاتورة", how: "يحفظ وتبقى الفاتورة أمامك لتطبعها أو تراجعها." },
  { keys: ["F10"], action: "save_new", title: "حفظ وجديد", how: "يحفظ ثم يفتح فاتورة فارغة فوراً للعميل التالي." },
  { keys: ["Ctrl+P"], action: "save_print", title: "حفظ وطباعة", how: "يحفظ وبعدين يطبع إيصال 80 مم تلقائياً." },
  { keys: ["Esc"], action: "close", title: "إلغاء الصنف الحالي", how: "في الكمية أو السعر: يلغي الصنف اللي بتضيفه ويرجعك للبحث. في البحث: يفرّغه. ويغلق أي نافذة مفتوحة." },
  { keys: ["?"], action: "help", title: "الاختصارات", how: "يفتح هذا الشرح داخل شاشة البيع." },
  { keys: ["Ctrl+K"], action: "global", title: "بحث في النظام كله", how: "من أي صفحة: رقم فاتورة أو اسم عميل أو كود صنف، وEnter يفتحه." },
];

type KeyLike = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

/** The sale-screen action for a key press, or null. `typing` = the focus is in a text box (then + − Delete / ? are typing). */
export function saleShortcut(e: KeyLike, typing: boolean): SaleAction | null {
  const mod = e.ctrlKey || e.metaKey;
  if (e.altKey) return null;
  if (mod && (e.code === "KeyS" || e.key.toLowerCase() === "s" || e.key === "س")) return "save";
  if (mod && (e.code === "KeyP" || e.key.toLowerCase() === "p" || e.key === "ح")) return "save_print";
  if (mod) return null;
  switch (e.key) {
    case "F2": return "search";
    case "F3": return "qty";
    case "F4": return "customer";
    case "F6": return "price";
    case "F7": return "discount";
    case "F8": return "remove_line";
    case "F9": return "save";
    case "F10": return "save_new";
  }
  if (typing) return null;
  if (e.key === "/") return "search";
  if (e.key === "+" || e.code === "NumpadAdd") return "qty_up";
  if (e.key === "-" || e.code === "NumpadSubtract") return "qty_down";
  if (e.key === "Delete") return "remove_last";
  if (e.key === "?" || e.key === "؟") return "help";
  return null;
}

/** A text box has the focus (input that takes text, textarea, select, contenteditable). */
export function isTyping(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if ((el as HTMLElement).isContentEditable) return true;
  if (tag !== "INPUT") return false;
  const t = ((el as HTMLInputElement).type || "text").toLowerCase();
  return !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(t);
}

/** Next highlighted result for ↑ / ↓ (wraps around; −1 when there are none). */
export function moveIndex(cur: number, dir: 1 | -1, count: number): number {
  if (count <= 0) return -1;
  if (cur < 0) return dir === 1 ? 0 : count - 1;
  return (cur + dir + count) % count;
}
