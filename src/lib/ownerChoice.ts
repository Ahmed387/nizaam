/**
 * «تعديل بموافقة المالك» — every edit there is ONE choice of three (owner 2026-12-04, migration 0323):
 * غير مسموح · يعدل مباشرة + إشعار لك · ينتظر موافقتك. Two owner-only keys hold it: the «direct» key wins, then the
 * «approval» key, none = off. «البيع بأقل من سعر الشراء» (0315) works the same way with its own keys.
 * A new owner-granted edit is added HERE (and to the server's owner-only regex in perm_resolve).
 */
export type ChoiceMode = "off" | "direct" | "approval";

export const OWNER_CHOICE: Record<string, { direct: string; approval: string; directLabel: string; directHelp: string; offHelp: string }> = {
  doc_edit_sales: { direct: "doc_edit_sales.direct", approval: "doc_edit_sales.update", directLabel: "يعدل مباشرة + إشعار لك", directHelp: "يتنفذ فوراً وتصلك رسالة", offHelp: "لا يظهر له زر التعديل" },
  doc_edit_purchases: { direct: "doc_edit_purchases.direct", approval: "doc_edit_purchases.update", directLabel: "يعدل مباشرة + إشعار لك", directHelp: "يتنفذ فوراً وتصلك رسالة", offHelp: "لا يظهر له زر التعديل" },
  doc_edit_returns: { direct: "doc_edit_returns.direct", approval: "doc_edit_returns.update", directLabel: "يعدل مباشرة + إشعار لك", directHelp: "يتنفذ فوراً وتصلك رسالة", offHelp: "لا يظهر له زر التعديل" },
  doc_edit_vouchers: { direct: "doc_edit_vouchers.direct", approval: "doc_edit_vouchers.update", directLabel: "يعدل مباشرة + إشعار لك", directHelp: "يتنفذ فوراً وتصلك رسالة", offHelp: "لا يظهر له زر التعديل" },
  voucher_category: { direct: "voucher_category.direct", approval: "voucher_category.update", directLabel: "يغيّر مباشرة + إشعار لك", directHelp: "يتنفذ فوراً وتصلك رسالة", offHelp: "لا يظهر له «تغيير التصنيف»" },
  sell_below_cost: { direct: "sell_below_cost.create", approval: "sell_below_cost.request", directLabel: "يبيع مباشرة + إشعار لك", directHelp: "تصلك رسالة بكل فاتورة", offHelp: "يرفض النظام الفاتورة" },
};

export const isChoiceKey = (page: string) => page in OWNER_CHOICE;

export const choiceMode = (page: string, get: (k: string) => boolean): ChoiceMode => {
  const c = OWNER_CHOICE[page];
  return get(c.direct) ? "direct" : get(c.approval) ? "approval" : "off";
};

export const choiceKeys = (page: string, m: ChoiceMode): Record<string, boolean> => {
  const c = OWNER_CHOICE[page];
  return { [c.direct]: m === "direct", [c.approval]: m === "approval" };
};

/** the three buttons of one page, in order */
export const choicesOf = (page: string): { mode: ChoiceMode; label: string; help: string }[] => {
  const c = OWNER_CHOICE[page];
  return [
    { mode: "off", label: "غير مسموح", help: c.offHelp },
    { mode: "direct", label: c.directLabel, help: c.directHelp },
    { mode: "approval", label: "ينتظر موافقتك", help: "يرسل لك طلباً وتوافق أو ترفض" },
  ];
};
