/**
 * Permissions catalogue, grouped exactly like the sidebar (owner decision 2026-10-24, migration 0114).
 *
 * Every permission key that exists in roles.ts (branch pages, admin pages, admin sub-sections, sensitive data)
 * appears here exactly once — `permissionCatalog.test.ts` fails if one is missing or doubled.
 *
 * Parts: a card / box / column / dialog inside a page, key «part.<page>.<part>.view». With no rule of its
 * own a part follows its page (see `resolvePermission` in roles.ts and `has_permission` in the database).
 * `sensitive`: a number worth thinking twice about (profit, till cash, cost). `offscreen`: a part that is not
 * on the screen until something happens (a dialog, an alert) — the customize mode lists those on the side.
 */
import {
  ADMIN_NAV_PERMISSION_GROUPS,
  ADMIN_SUBSECTION_PERMISSION_GROUPS,
  BRANCH_PERMISSION_GROUPS,
  PERM_HELP,
  SENSITIVE_PERMISSION_GROUPS,
  SUBSECTION_PARENT,
} from "@/lib/roles";

export type PermAction = "view" | "create" | "update" | "delete" | "request" | "direct";
export type SectionId = "general" | "ops" | "money" | "admin" | "personal";

export interface PagePart {
  id: string;
  label: string;
  kind: "كارت" | "بطاقة" | "جدول" | "عمود" | "تبويب" | "زر" | "نافذة" | "تنبيه" | "رسم بياني";
  sensitive?: boolean;
  offscreen?: boolean;
}

export interface CatalogPage {
  key: string;
  label: string;
  help?: string;
  actions: PermAction[];
  /** words for the action chips when «يشوف / يضيف / يعدل» don't fit (0285 transfers) */
  actionLabels?: Partial<Record<PermAction, string>>;
  /** where the page lives: a branch page (one per branch) or the company-wide admin page */
  scope: "branch" | "admin" | "data";
  /** tabs inside the page that have their own permission key (admin sub-sections) */
  children: { key: string; label: string; help?: string }[];
  parts: PagePart[];
  /** route pattern for «ظبطها على الصفحة نفسها»; `:branch` is replaced by a branch id */
  route?: string;
}

export interface CatalogSection {
  id: SectionId;
  label: string;
  pages: CatalogPage[];
}

export const ACTION_LABELS: Record<PermAction, string> = { view: "يرى", create: "يضيف", update: "يعدل", delete: "يلغي", request: "يطلب موافقة", direct: "مباشرة" };
/** the chip word of one action of one page */
export const actionLabel = (p: Pick<CatalogPage, "actionLabels">, a: PermAction) => p.actionLabels?.[a] ?? ACTION_LABELS[a];

/** Parts of each page that are switchable on their own. Pages not listed here have no parts yet. */
export const PAGE_PARTS: Record<string, PagePart[]> = {
  dashboard: [
    { id: "reservations", label: "الحجوزات النشطة", kind: "بطاقة" },
    { id: "quick_actions", label: "إجراءات سريعة", kind: "بطاقة" },
    { id: "sales_today", label: "مبيعات اليوم", kind: "كارت" },
    { id: "sales_month", label: "مبيعات الشهر", kind: "كارت" },
    { id: "gross_profit_today", label: "مجمل ربح اليوم", kind: "كارت", sensitive: true },
    { id: "till_balance", label: "رصيد الخزينة", kind: "كارت", sensitive: true },
    { id: "month_target", label: "هدف مبيعات الشهر", kind: "بطاقة" },
    { id: "month_profit_target", label: "هدف صافي ربح الشهر", kind: "بطاقة", sensitive: true },
    { id: "sales_chart", label: "المبيعات آخر 30 يوم", kind: "رسم بياني" },
    { id: "collections", label: "تحصيلات اليوم حسب الطريقة", kind: "بطاقة" },
    { id: "top_products", label: "أكثر المنتجات مبيعاً", kind: "بطاقة" },
    { id: "top_customers", label: "أكثر العملاء شراءً", kind: "بطاقة" },
    { id: "recent_moves", label: "آخر الحركات", kind: "جدول" },
    { id: "stock_alerts", label: "تنبيهات المخزون", kind: "جدول" },
    { id: "invoice_quick", label: "نافذة تفاصيل الفاتورة", kind: "نافذة", offscreen: true },
  ],
  admin_home: [
    { id: "business_snapshot", label: "هل نحقق ربحًا؟ (ملخص الشهر)", kind: "بطاقة", sensitive: true },
    { id: "follow_ups", label: "متابعة (طلبات، تحويلات، سلف الشركاء…)", kind: "بطاقة", sensitive: true },
    { id: "sales_today", label: "مبيعات اليوم", kind: "كارت" },
    { id: "low_stock", label: "أصناف قاربت على النفاد", kind: "كارت" },
    { id: "pending_approvals", label: "طلبات مستنية موافقتك", kind: "كارت" },
    { id: "data_errors", label: "أخطاء في البيانات", kind: "كارت" },
    { id: "branches", label: "كروت الفروع", kind: "بطاقة" },
    { id: "recent_docs", label: "آخر 5 حركات", kind: "جدول" },
    { id: "doc_details", label: "تفاصيل المستند تحت السطر", kind: "نافذة", offscreen: true },
  ],
  reports: [
    { id: "date_filter", label: "فلتر التاريخ", kind: "بطاقة" },
    { id: "net_sales", label: "المبيعات (صافي)", kind: "كارت" },
    { id: "returns", label: "المرتجعات", kind: "كارت" },
    { id: "gross_profit", label: "إجمالي الربح", kind: "كارت", sensitive: true },
    { id: "opex", label: "المصاريف التشغيلية", kind: "كارت", sensitive: true },
    { id: "net_profit", label: "صافي الربح", kind: "كارت", sensitive: true },
    { id: "invoice_count", label: "عدد الفواتير", kind: "كارت" },
    { id: "working_days", label: "أيام العمل الفعلية", kind: "كارت" },
    { id: "avg_sales_day", label: "متوسط المبيعات / يوم", kind: "كارت" },
    { id: "avg_profit_day", label: "متوسط الربح / يوم", kind: "كارت", sensitive: true },
    { id: "avg_invoices_day", label: "متوسط الفواتير / يوم", kind: "كارت" },
    { id: "tab_charts", label: "تبويب التحليل البصري", kind: "تبويب" },
    { id: "chart_daily", label: "رسم المبيعات والأرباح اليومية", kind: "رسم بياني", sensitive: true },
    { id: "chart_expenses", label: "رسم المصروفات حسب النوع", kind: "رسم بياني" },
    { id: "chart_top10", label: "رسم أكثر 10 منتجات إيراداً", kind: "رسم بياني" },
    { id: "tab_products", label: "تبويب أكثر مبيعاً", kind: "تبويب" },
    { id: "tab_leastsold", label: "تبويب الأقل مبيعاً", kind: "تبويب" },
    { id: "tab_expenses", label: "تبويب سندات الصرف", kind: "تبويب" },
    { id: "tab_lowstock", label: "تبويب مخزون منخفض", kind: "تبويب" },
    { id: "pdf_button", label: "زر «تقرير تفصيلي PDF»", kind: "زر" },
  ],
  treasury: [
    { id: "export_button", label: "زر تصدير كشف الخزينة Excel", kind: "زر", sensitive: true },
    { id: "transfer_button", label: "زر «تحويل لفرع»", kind: "زر" },
    { id: "transfer_fees", label: "كروت عمولات التحويل", kind: "بطاقة", sensitive: true },
    { id: "pending_incoming", label: "تنبيه تحويلات وارد مستنية تأكيد", kind: "تنبيه" },
    { id: "tab_movements", label: "تبويب حركات الخزينة", kind: "تبويب" },
    { id: "tab_reversals", label: "زر «الحركات الملغاة» (الحركات الملغاة والعكسية)", kind: "زر" },
    { id: "tab_receipts", label: "تبويب سندات القبض", kind: "تبويب" },
    { id: "tab_payments", label: "تبويب سندات الصرف", kind: "تبويب" },
    { id: "tab_transfers", label: "تبويب التحويلات بين الفروع", kind: "تبويب" },
    { id: "filters", label: "فلاتر حركات الخزينة", kind: "بطاقة" },
    { id: "selection_bar", label: "شريط تحديد الحركات وإجمالياتها", kind: "بطاقة" },
  ],
  invoices: [
    { id: "excel_button", label: "زر تصدير Excel", kind: "زر" },
    { id: "pdf_button", label: "زر طباعة / PDF", kind: "زر" },
    { id: "tab_sale", label: "فواتير البيع", kind: "تبويب" },
    { id: "tab_purchase", label: "فواتير الشراء", kind: "تبويب" },
    { id: "tab_sale_return", label: "مرتجع بيع", kind: "تبويب" },
    { id: "tab_purchase_return", label: "مرتجع شراء", kind: "تبويب" },
    { id: "tab_income", label: "سندات القبض", kind: "تبويب" },
    { id: "tab_expense", label: "سندات الصرف", kind: "تبويب" },
    { id: "tab_transfer", label: "تحويل المخازن", kind: "تبويب" },
    { id: "tab_quote", label: "عروض الأسعار", kind: "تبويب" },
    { id: "tab_preorders", label: "طلبات الحجز", kind: "تبويب" },
    { id: "cancelled_view", label: "زر «النشطة / الملغاة»", kind: "زر" },
    { id: "filters", label: "الفلاتر", kind: "بطاقة" },
    { id: "bulk_bar", label: "شريط التحديد الجماعي (طباعة / تحويل نقدي وآجل)", kind: "بطاقة" },
  ],
  sales: [
    { id: "discount_bar", label: "شريط الخصم (إجمالي الخصم ونسبته والحد المسموح)", kind: "بطاقة", sensitive: true },
    { id: "cost_total", label: "إجمالي التكلفة (تحت الإجمالي النهائي)", kind: "بطاقة", sensitive: true },
    { id: "net_profit", label: "صافي الربح (تحت الإجمالي النهائي)", kind: "بطاقة", sensitive: true },
    { id: "profit_pct", label: "نسبة الربح (تحت الإجمالي النهائي)", kind: "بطاقة", sensitive: true },
  ],
  inventory: [
    { id: "import_button", label: "زر استيراد Excel", kind: "زر" },
    { id: "barcode_buttons", label: "أزرار طباعة الباركود", kind: "زر" },
    { id: "new_product_button", label: "زر «منتج جديد»", kind: "زر" },
    { id: "cycle_count_alert", label: "تنبيه الجرد الدوري", kind: "تنبيه" },
  ],
  receipt_vouchers: [
    { id: "filters", label: "البحث والفلاتر", kind: "بطاقة" },
    { id: "excel_button", label: "زر تصدير Excel", kind: "زر" },
    { id: "pdf_button", label: "زر «PDF تفصيلي»", kind: "زر" },
  ],
  payment_vouchers: [
    { id: "filters", label: "البحث والفلاتر", kind: "بطاقة" },
    { id: "excel_button", label: "زر تصدير Excel", kind: "زر" },
    { id: "pdf_button", label: "زر «PDF تفصيلي»", kind: "زر" },
  ],
  customers: [
    { id: "export_buttons", label: "أزرار تصدير Excel / PDF", kind: "زر" },
    { id: "add_button", label: "زر «إضافة جهة»", kind: "زر" },
    { id: "counts_line", label: "سطر إجمالي الجهات", kind: "بطاقة" },
  ],
};

/** Where each page opens for «افتح الصفحة وظبطها»; `:branch` is replaced by the chosen branch. */
export const PAGE_ROUTES: Record<string, string> = {
  // branch pages
  dashboard: "/branch/:branch/dashboard",
  sales: "/branch/:branch/sales/new",
  invoices: "/branch/:branch/invoices",
  preorders: "/branch/:branch/invoices", // a tab of «الفواتير والمستندات» since 2026-12-04
  shipments: "/branch/:branch/shipments/new",
  inventory: "/branch/:branch/inventory",
  transfers: "/branch/:branch/transfers",
  money_transfers: "/branch/:branch/treasury",
  customers: "/branch/:branch/contacts",
  suppliers: "/branch/:branch/suppliers",
  treasury: "/branch/:branch/treasury",
  treasury_balances: "/branch/:branch/treasury",
  receipt_vouchers: "/branch/:branch/receipt-vouchers",
  payment_vouchers: "/branch/:branch/payment-vouchers",
  employees: "/branch/:branch/employees",
  advances: "/branch/:branch/advance-requests",
  attendance: "/branch/:branch/attendance",
  reports: "/branch/:branch/reports",
  attachments: "/branch/:branch/attachments",
  // company pages
  admin_home: "/admin/dashboard",
  admin_ask_me: "/admin/ask-me",
  admin_insights: "/admin/insights",
  admin_catalog: "/admin/catalog",
  admin_product_attributes: "/admin/product-attributes",
  admin_contacts: "/admin/contacts",
  admin_employees: "/admin/employees",
  admin_presence: "/admin/presence",
  admin_shifts: "/admin/shifts",
  admin_main_treasury: "/admin/main-treasury",
  admin_finance: "/admin/finance",
  admin_financial_position: "/admin/financial-position",
  admin_reports_hub: "/admin/reports-hub",
  admin_monthly_profit: "/admin/monthly-profit",
  admin_historical_analytics: "/admin/historical-analytics",
  admin_system_health: "/admin/system-health",
  admin_approvals: "/admin/inbox",
  admin_settings: "/admin/settings",
};

/** Which sidebar section each page key belongs to (sub-sections follow their parent). */
const SECTION_OF: Record<string, SectionId> = {
  dashboard: "general", admin_home: "general", admin_ask_me: "general", admin_insights: "general",
  sales: "ops", invoices: "ops", preorders: "ops", shipments: "ops", inventory: "ops", stock_count: "ops", stock_count_confirm: "ops", stock_count_approve: "ops", transfers: "ops",
  customers: "ops", suppliers: "ops", employees: "ops", advances: "ops", salaries: "ops", attendance: "ops", attachments: "ops",
  doc_class: "ops", returns: "ops", admin_catalog: "ops", admin_product_attributes: "ops", admin_contacts: "ops",
  admin_employees: "ops", admin_presence: "ops", admin_shifts: "ops",
  treasury: "money", treasury_balances: "money", money_transfers: "money", vessel_transfers: "money", vessel_counts: "money", receipt_vouchers: "money", payment_vouchers: "money", reports: "money",
  admin_main_treasury: "money", admin_finance: "money", admin_financial_position: "money",
  admin_reports_hub: "money", admin_monthly_profit: "money", admin_historical_analytics: "money", net_profit: "money",
  doc_edit_sales: "ops", sell_below_cost: "ops", contact_opening: "ops", doc_edit_purchases: "ops", doc_edit_returns: "ops", doc_edit_vouchers: "money", voucher_category: "money",
  doc_backdate: "ops", doc_time: "money", move_time: "money", count_backdate: "money", contact_transfer: "money", review_skip: "money",
  admin_system_health: "admin", admin_approvals: "admin", admin_settings: "admin",
};

export const SECTION_LABELS: Record<SectionId, string> = {
  general: "عام", ops: "العمليات", money: "المالية", admin: "الإدارة", personal: "المصاريف الشخصية",
};

function buildCatalog(): CatalogSection[] {
  const sections: CatalogSection[] = (Object.keys(SECTION_LABELS) as SectionId[]).map((id) => ({ id, label: SECTION_LABELS[id], pages: [] }));
  const push = (g: { key: string; label: string; actions: PermAction[]; labels?: Partial<Record<PermAction, string>> }, scope: CatalogPage["scope"]) => {
    const section = sections.find((s) => s.id === (SECTION_OF[g.key] ?? "admin"))!;
    section.pages.push({
      key: g.key,
      label: g.label,
      help: PERM_HELP[g.key],
      actions: g.actions,
      actionLabels: g.labels,
      scope,
      children: ADMIN_SUBSECTION_PERMISSION_GROUPS
        .filter((c) => SUBSECTION_PARENT[c.key] === g.key)
        .map((c) => ({ key: c.key, label: c.label.includes("←") ? c.label.split("←").slice(1).join("←").trim() : c.label, help: PERM_HELP[c.key] })),
      parts: PAGE_PARTS[g.key] ?? [],
      route: PAGE_ROUTES[g.key],
    });
  };
  BRANCH_PERMISSION_GROUPS.forEach((g) => push(g as any, "branch"));
  ADMIN_NAV_PERMISSION_GROUPS.forEach((g) => push(g as any, "admin"));
  // sub-sections without a parent page (e.g. ملخص الأرباح الشهري) stand as pages of their own
  ADMIN_SUBSECTION_PERMISSION_GROUPS.filter((c) => !SUBSECTION_PARENT[c.key]).forEach((g) => push(g as any, "admin"));
  SENSITIVE_PERMISSION_GROUPS.forEach((g) => push(g as any, "data"));
  return sections;
}

export const PERMISSION_CATALOG: CatalogSection[] = buildCatalog();

export const partKey = (page: string, part: string) => `part.${page}.${part}.view`;

/** Every key the screens can set (page actions, sub-sections, parts). */
export function allCatalogKeys(): string[] {
  const keys: string[] = [];
  PERMISSION_CATALOG.forEach((s) => s.pages.forEach((p) => {
    p.actions.forEach((a) => keys.push(`${p.key}.${a}`));
    p.children.forEach((c) => keys.push(`${c.key}.view`));
    p.parts.forEach((x) => keys.push(partKey(p.key, x.id)));
  }));
  return keys;
}

/** The catalogue page whose route matches a pathname (for the customize bar). */
export function pageForPath(pathname: string): CatalogPage | null {
  // exact route first; then the longest route the path starts with («/branch/x/invoices/123» → invoices)
  let best: CatalogPage | null = null;
  let bestLen = -1;
  // several pages may share one route (the till: «الخزينة», «أرصدة الخزينة والأوعية», «تحويلات الفلوس»): the page named
  // like the route's last part owns it (owner 2026-12-03: the till's cards / ⋮ items followed «تحويلات الفلوس»)
  let exact: CatalogPage | null = null;
  for (const s of PERMISSION_CATALOG) for (const p of s.pages) {
    if (!p.route) continue;
    const base = p.route.replace(":branch", "[^/]+");
    if (new RegExp("^" + base + "/?$").test(pathname)) {
      if (p.route.split("/").pop() === p.key) return p;
      exact = exact ?? p;
      continue;
    }
    if (new RegExp("^" + base + "/").test(pathname) && p.route.length > bestLen) { best = p; bestLen = p.route.length; }
  }
  return exact ?? best;
}

/** Plain search over pages, tabs and parts (labels and help). */
export function searchCatalog(term: string) {
  const t = term.trim();
  if (!t) return [] as { section: CatalogSection; page: CatalogPage }[];
  const hit = (s?: string) => !!s && s.includes(t);
  const out: { section: CatalogSection; page: CatalogPage }[] = [];
  PERMISSION_CATALOG.forEach((section) => section.pages.forEach((page) => {
    if (hit(page.label) || hit(page.help) || page.children.some((c) => hit(c.label)) || page.parts.some((x) => hit(x.label))) out.push({ section, page });
  }));
  return out;
}
