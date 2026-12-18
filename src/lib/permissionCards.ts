/**
 * The permissions screen by PAGE (owner 2026-12-04 «كل صفحة فيها ما يتعلق بيها», picture approved + «نفذ»):
 * every page of the app is ONE card holding every permission that belongs to it (الفواتير والمستندات = the page +
 * المبيعات + المشتريات + طلبات الحجز + المرتجعات + نقدي / آجل + المرفقات; سندات القبض / الصرف live under الخزينة),
 * three tabs — صفحات الفرع / صفحات الشركة / تعديل بموافقة المالك (the keys only the owner opens). The keys themselves
 * are the catalogue's (permissionCatalog.ts), unchanged: this file only groups them. A catalogue page that is in no
 * card lands in «أخرى» so nothing can disappear (test: every page in exactly one card).
 */
import { PERMISSION_CATALOG, type CatalogPage } from "@/lib/permissionCatalog";

export type CardTab = "branch" | "company" | "owner";
export interface PermCard { id: string; label: string; tab: CardTab; pages: CatalogPage[] }

export const CARD_TABS: { id: CardTab; label: string; help: string }[] = [
  { id: "branch", label: "صفحات الفرع", help: "ما يعمله داخل الفرع" },
  { id: "company", label: "صفحات الشركة", help: "لوحة التحكم وصفحاتها" },
  { id: "owner", label: "تعديل بموافقة المالك", help: "أنت فقط من يفتحها" },
];

/** card id, title, tab and the catalogue keys inside it — the first key is the page itself (its switch) */
const LAYOUT: { id: string; label: string; tab: CardTab; keys: string[] }[] = [
  { id: "b_home", label: "الرئيسية", tab: "branch", keys: ["dashboard"] },
  { id: "b_docs", label: "الفواتير والمستندات", tab: "branch", keys: ["invoices", "sales", "shipments", "preorders", "returns", "doc_class", "attachments"] },
  { id: "b_stock", label: "المخزون", tab: "branch", keys: ["inventory", "stock_count", "stock_count_confirm", "stock_count_approve", "transfers"] },
  { id: "b_treasury", label: "الخزينة", tab: "branch", keys: ["treasury", "treasury_balances", "receipt_vouchers", "payment_vouchers", "vessel_transfers", "vessel_counts", "money_transfers"] },
  { id: "b_contacts", label: "العملاء والموردين", tab: "branch", keys: ["customers"] },
  { id: "b_staff", label: "الموظفين", tab: "branch", keys: ["employees", "advances", "salaries", "attendance"] },
  { id: "b_reports", label: "تقارير الفرع", tab: "branch", keys: ["reports", "net_profit"] },
  { id: "c_home", label: "الرئيسية", tab: "company", keys: ["admin_home", "admin_ask_me", "admin_insights"] },
  { id: "c_inbox", label: "صندوق الوارد", tab: "company", keys: ["admin_approvals"] },
  { id: "c_catalog", label: "الفروع والمخازن", tab: "company", keys: ["admin_catalog", "admin_product_attributes"] },
  { id: "c_staff", label: "الموظفين", tab: "company", keys: ["admin_employees", "admin_presence", "admin_shifts"] },
  { id: "c_contacts", label: "الحسابات", tab: "company", keys: ["admin_contacts"] },
  { id: "c_finance", label: "المالية والمحاسبة", tab: "company", keys: ["admin_finance", "admin_main_treasury", "admin_financial_position", "eta_issue"] },
  { id: "c_reports", label: "التقارير", tab: "company", keys: ["admin_reports_hub", "admin_monthly_profit", "admin_historical_analytics"] },
  { id: "c_settings", label: "الإعدادات وفحص النظام", tab: "company", keys: ["admin_settings", "admin_system_health"] },
  { id: "o_owner", label: "تعديل بموافقة المالك", tab: "owner", keys: ["doc_edit_sales", "doc_edit_purchases", "doc_edit_returns", "doc_edit_vouchers", "voucher_category", "sell_below_cost", "contact_opening", "contact_transfer"] },
  // 0330 (owner 2026-12-05 «التاريخ والوقت وما يخصهما في الصلاحيات افعلها للموظفين»)
  { id: "o_datetime", label: "التاريخ والوقت", tab: "owner", keys: ["doc_backdate", "doc_time", "move_time", "count_backdate"] },
  // 0371 (owner 2026-12-11 «مع اقتراحك تمام بالإعداد»)
  { id: "o_review", label: "المراجعة قبل التنفيذ", tab: "owner", keys: ["review_skip"] },
];

/** a page's words inside its card: the card's own page is «الصفحة»; «المبيعات» stays «المبيعات» */
export const rowLabel = (card: PermCard, p: CatalogPage) => (card.pages[0] === p && card.tab !== "owner" ? "الصفحة نفسها" : p.label);

function build(): PermCard[] {
  const byKey = new Map<string, CatalogPage>();
  PERMISSION_CATALOG.forEach((s) => s.pages.forEach((p) => byKey.set(p.key, p)));
  const used = new Set<string>();
  const cards: PermCard[] = LAYOUT.map((c) => ({
    id: c.id, label: c.label, tab: c.tab,
    pages: c.keys.map((k) => byKey.get(k)).filter((p): p is CatalogPage => { if (p) used.add(p.key); return !!p; }),
  })).filter((c) => c.pages.length > 0);
  const rest = Array.from(byKey.values()).filter((p) => !used.has(p.key));
  for (const p of rest) cards.push({ id: `x_${p.key}`, label: p.label, tab: p.scope === "branch" ? "branch" : "company", pages: [p] });
  return cards;
}

export const PERM_CARDS: PermCard[] = build();

/** every key a card holds (each page's actions + its tabs) — for «X من Y مسموح» */
export function cardKeys(card: PermCard): string[] {
  return card.pages.flatMap((p) => [...p.actions.map((a) => `${p.key}.${a}`), ...p.children.map((c) => `${c.key}.view`)]);
}

/** search over a card's title, its pages, their help and tabs */
export function cardMatches(card: PermCard, term: string): boolean {
  const t = term.trim();
  if (!t) return true;
  const hit = (s?: string) => !!s && s.includes(t);
  return hit(card.label) || card.pages.some((p) => hit(p.label) || hit(p.help) || p.children.some((c) => hit(c.label)) || p.parts.some((x) => hit(x.label)));
}
