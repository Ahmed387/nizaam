// «شكل الفاتورة والطباعة» (owner 2026-12-05 «اظبط كل حاجة بالفاتورة بنفسي من السيستم … اشيل أو اضيف حاجة … والخط و اية اللي
// يظهر واية اللي ميظهرش»): one saved layout per paper — A4 and the 80 mm receipt — stored in the company setting
// `invoice_layout`. Every printed / shown invoice reads it through `layoutOf`, so a missing or old setting still gives
// the full invoice (everything shown, the old footer note kept).

export type Paper = "a4" | "receipt";
export type FontKey = "vazir" | "cairo" | "tahoma" | "arial";
export type SizeKey = "sm" | "md" | "lg";

/** the parts the owner can show / hide */
export type PartKey =
  | "logo" | "company_name" | "branch" | "address" | "phone" | "tax_number"
  | "time" | "cashier" | "customer" | "customer_phone"
  | "item_code" | "item_pack" | "discount_col"
  | "payments" | "balances" | "notes" | "qr"
  | "thanks" | "return_policy" | "extra";

export interface PaperLayout {
  show: Record<PartKey, boolean>;
  font: FontKey;
  size: SizeKey;
}

export interface InvoiceLayout {
  a4: PaperLayout;
  receipt: PaperLayout;
  thanks_text: string;
  return_policy_text: string;
  extra_text: string;
}

export const PARTS: { key: PartKey; label: string; group: "head" | "doc" | "items" | "money" | "foot" }[] = [
  { key: "logo", label: "الشعار", group: "head" },
  { key: "company_name", label: "اسم الشركة", group: "head" },
  { key: "branch", label: "اسم الفرع", group: "head" },
  { key: "phone", label: "هاتف الفرع", group: "head" },
  { key: "address", label: "العنوان", group: "head" },
  { key: "tax_number", label: "الرقم الضريبي", group: "head" },
  { key: "time", label: "ساعة الفاتورة", group: "doc" },
  { key: "cashier", label: "اسم البائع", group: "doc" },
  { key: "customer", label: "اسم العميل", group: "doc" },
  { key: "customer_phone", label: "موبايل العميل", group: "doc" },
  { key: "notes", label: "الملاحظات", group: "doc" },
  { key: "item_code", label: "كود الصنف", group: "items" },
  { key: "item_pack", label: "الكمية بالعبوة", group: "items" },
  { key: "discount_col", label: "خصم الصنف", group: "items" },
  { key: "payments", label: "طرق الدفع", group: "money" },
  { key: "balances", label: "رصيد العميل قبل وبعد", group: "money" },
  { key: "qr", label: "كود QR (الفاتورة الإلكترونية)", group: "foot" },
  { key: "thanks", label: "سطر الشكر", group: "foot" },
  { key: "return_policy", label: "سياسة الاسترجاع", group: "foot" },
  { key: "extra", label: "سطر إضافي", group: "foot" },
];

export const PART_GROUPS: { key: (typeof PARTS)[number]["group"]; label: string }[] = [
  { key: "head", label: "رأس الفاتورة" },
  { key: "doc", label: "بيانات الفاتورة" },
  { key: "items", label: "الأصناف" },
  { key: "money", label: "الدفع والرصيد" },
  { key: "foot", label: "آخر الفاتورة" },
];

export const FONTS: { key: FontKey; label: string; css: string }[] = [
  { key: "vazir", label: "Vazir (الخط الحالي)", css: '"Vazir","Vazirmatn",Arial,Tahoma,sans-serif' },
  { key: "cairo", label: "Cairo", css: '"Cairo",Arial,Tahoma,sans-serif' },
  { key: "tahoma", label: "Tahoma", css: 'Tahoma,Arial,sans-serif' },
  { key: "arial", label: "Arial", css: 'Arial,Tahoma,sans-serif' },
];

export const SIZES: { key: SizeKey; label: string; scale: number }[] = [
  { key: "sm", label: "صغير", scale: 0.9 },
  { key: "md", label: "متوسط", scale: 1 },
  { key: "lg", label: "كبير", scale: 1.12 },
];

const allShown = (): Record<PartKey, boolean> =>
  Object.fromEntries(PARTS.map((p) => [p.key, true])) as Record<PartKey, boolean>;

export const DEFAULT_THANKS = "شكرًا لتعاملكم معنا";

export function defaultLayout(): InvoiceLayout {
  return {
    a4: { show: allShown(), font: "vazir", size: "md" },
    // the 80 mm roll is short: no code / pack line under each item, no item discount column (it has none)
    receipt: { show: { ...allShown(), discount_col: false }, font: "vazir", size: "md" },
    thanks_text: DEFAULT_THANKS,
    return_policy_text: "",
    extra_text: "",
  };
}

const isFont = (v: unknown): v is FontKey => FONTS.some((f) => f.key === v);
const isSize = (v: unknown): v is SizeKey => SIZES.some((s) => s.key === v);
const str = (v: unknown, max = 400) => (typeof v === "string" ? v.slice(0, max) : "");

function paperOf(raw: any, base: PaperLayout): PaperLayout {
  const show = { ...base.show };
  if (raw && typeof raw.show === "object") {
    for (const p of PARTS) if (typeof raw.show[p.key] === "boolean") show[p.key] = raw.show[p.key];
  }
  return { show, font: isFont(raw?.font) ? raw.font : base.font, size: isSize(raw?.size) ? raw.size : base.size };
}

/**
 * The layout to use: the saved `invoice_layout` over the defaults. The old setting `invoice` ({footer_note, show_logo})
 * still counts when no layout was saved yet: its note becomes the extra line, `show_logo: false` hides the logo.
 */
export function layoutOf(saved: unknown, legacy?: { footer_note?: string; show_logo?: boolean } | null): InvoiceLayout {
  const d = defaultLayout();
  const s: any = saved && typeof saved === "object" ? saved : null;
  if (!s) {
    const note = str(legacy?.footer_note);
    const out = { ...d, extra_text: note };
    if (legacy?.show_logo === false) {
      out.a4 = { ...out.a4, show: { ...out.a4.show, logo: false } };
      out.receipt = { ...out.receipt, show: { ...out.receipt.show, logo: false } };
    }
    return out;
  }
  return {
    a4: paperOf(s.a4, d.a4),
    receipt: paperOf(s.receipt, d.receipt),
    thanks_text: typeof s.thanks_text === "string" ? str(s.thanks_text, 200) : d.thanks_text,
    return_policy_text: str(s.return_policy_text),
    extra_text: str(s.extra_text),
  };
}

/** a part is printed only when it is switched on AND has something to print */
export function shows(layout: InvoiceLayout, paper: Paper, part: PartKey, value?: unknown): boolean {
  if (!layout[paper].show[part]) return false;
  if (value === undefined) return true;
  if (typeof value === "string") return value.trim().length > 0;
  return value !== null && value !== false;
}

export const fontCss = (k: FontKey) => (FONTS.find((f) => f.key === k) ?? FONTS[0]).css;
export const sizeScale = (k: SizeKey) => (SIZES.find((s) => s.key === k) ?? SIZES[1]).scale;

/** the footer lines of a paper, in print order */
export function footerLines(layout: InvoiceLayout, paper: Paper): { key: PartKey; text: string }[] {
  const out: { key: PartKey; text: string }[] = [];
  if (shows(layout, paper, "thanks", layout.thanks_text)) out.push({ key: "thanks", text: layout.thanks_text.trim() });
  if (shows(layout, paper, "return_policy", layout.return_policy_text)) out.push({ key: "return_policy", text: layout.return_policy_text.trim() });
  if (shows(layout, paper, "extra", layout.extra_text)) out.push({ key: "extra", text: layout.extra_text.trim() });
  return out;
}

/** what the settings screen saves (trimmed, nothing unknown) */
export function layoutToSave(l: InvoiceLayout): InvoiceLayout {
  return layoutOf(JSON.parse(JSON.stringify(l)));
}
