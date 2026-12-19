import { supabase } from "@/integrations/supabase/client";

export type AppRole =
  | "admin"
  | "branch_manager"
  | "cashier"
  | "warehouse"
  | "accountant"
  | "super_admin"
  | "viewer"
  | "supervisor"
  | "worker"
  | "driver"
  | "partner"
  | "owner";

export const ROLE_LABELS: Record<AppRole, string> = {
  super_admin: "مالك المنصة",
  admin: "مدير عام",
  branch_manager: "مدير فرع",
  cashier: "كاشير",
  warehouse: "أمين مخازن",
  accountant: "محاسب",
  viewer: "Viewer — مراقب (قراءة فقط لكل البيانات)",
  supervisor: "ملاحظ (متابعة الحضور والانصراف فقط)",
  worker: "عامل",
  driver: "سواق",
  partner: "شريك",
  owner: "مالك الشركة",
};

/** Roles whose users only access their own profile (worker/driver). */
export const SELF_ONLY_ROLES: AppRole[] = ["worker", "driver"];

type PermGroup = {
  key: string; label: string; actions: ("view" | "create" | "update" | "delete" | "request" | "direct")[];
  /** words for the action chips when «يشوف / يضيف / يعدل» don't fit (0285 transfers) */
  labels?: Partial<Record<"view" | "create" | "update" | "delete" | "request" | "direct", string>>;
};

/** 0285: the three switches of a transfer between branches. */
export const TRANSFER_LABELS = { view: "يُبلَّغ ويشوف", create: "يبعت (ويعدّل / يلغي قبل الاستلام)", update: "يستلم / يرفض", request: "يطلب من فرع تاني" } as const;

/** 0411: the three switches of «تأكيد بعد الحركة» */
export const COUNT_CONFIRM_LABELS = { request: "يطلب تأكيد ويختار الأصناف", create: "يعدّ أصناف التأكيد (من غير ما يشوف أرقام)", view: "يشوف المتوقع والنتيجة" } as const;

/** Branch/operations permission catalog. */
export const BRANCH_PERMISSION_GROUPS: PermGroup[] = [
  { key: "dashboard", label: "الرئيسية", actions: ["view"] },
  // «يعدل» was removed (owner 2026-11-18 «شيله»): editing a sale / purchase is only «تعديل فواتير البيع / الشراء» (owner-granted, 0257)
  { key: "sales", label: "المبيعات", actions: ["view", "create", "delete"] },
  { key: "invoices", label: "الفواتير والمستندات", actions: ["view", "update", "delete"] },
  { key: "preorders", label: "طلبات الحجز", actions: ["view", "create", "update", "delete"] },
  { key: "shipments", label: "فواتير الشراء", actions: ["view", "create", "delete"] },
  { key: "inventory", label: "المخزون", actions: ["view", "create", "update", "delete"] },
  // 0267 (owner 2026-11-18): «يضيف» = يفتح جرد ويعدّ ويسلّمه، «يعدل» = يراجع الفروق ويكتب أسبابها / يرجّعه / يلغيه قبل الاعتماد.
  // الاعتماد و«مسح الجرد» المعتمد (0416) لصاحب الشركة بس.
  { key: "stock_count", label: "جرد المخزن", actions: ["create", "update"] },
  // 0411 (owner 2026-12-18 «في الإعدادات نحدد مين اللى يعمل اية فى جرد ومين يعتمد»): «تأكيد بعد الحركة» and the approval
  { key: "stock_count_confirm", label: "جرد المخزن ← تأكيد العدّ بعد الحركة", actions: ["request", "create", "view"], labels: COUNT_CONFIRM_LABELS },
  { key: "stock_count_approve", label: "جرد المخزن ← اعتماد الجرد", actions: ["update"], labels: { update: "يعتمد الجرد" } },
  // 0285 (owner 2026-11-25): who sends / who receives, goods and money, per person per branch — set by the owner
  // 0321 (owner 2026-12-04): «يطلب من فرع تاني» — asks another branch for goods / money (moves nothing)
  { key: "transfers", label: "تحويل البضاعة بين الفروع", actions: ["view", "create", "update", "request"], labels: TRANSFER_LABELS },
  { key: "money_transfers", label: "تحويل الأموال بين الفروع", actions: ["view", "create", "update", "request"], labels: TRANSFER_LABELS },
  // 0262 (owner 2026-11-18 «خليهم اوبشن واحد»): ONE switch for customers AND suppliers — `suppliers.*` reads `customers.*`
  { key: "customers", label: "العملاء والموردين", actions: ["view", "create", "update", "delete"] },
  { key: "treasury", label: "الخزينة", actions: ["view"] },
  // 0312 (owner 2026-12-03 «عطيت الموظف الصلاحيات وبردو قافل كارت الرصيد»): the balance cards were tied to the role only
  { key: "treasury_balances", label: "أرصدة الخزينة والأوعية (كارت الرصيد، الأوعية، الكروت)", actions: ["view"] },
  // 0139: «تحويل بين الأوعية» inside one branch (cash ↔ wallet ↔ bank …), optional fee = expense
  { key: "vessel_transfers", label: "التحويل بين أوعية الفرع (نقدي / محافظ / بنك)", actions: ["create"] },
  // 0294: «تسوية الوعاء» — counts the real money of a vessel; works only when the owner sets «الموظف يعدّ والمالك يوافق»
  { key: "vessel_counts", label: "تسوية الوعاء (يعدّ الأموال الفعلية ويبعتها للمالك)", actions: ["create"] },
  { key: "receipt_vouchers", label: "سندات القبض", actions: ["view", "create", "delete"] },
  { key: "payment_vouchers", label: "سندات الصرف", actions: ["view", "create", "delete"] },
  { key: "employees", label: "الموظفين", actions: ["view", "create", "update", "delete"] },
  { key: "advances", label: "السلف", actions: ["view", "create", "update"] },
  // 0269 (owner 2026-11-19): صرف المرتب له صلاحية لوحده — كان ماشي بالدور بس
  { key: "salaries", label: "صرف المرتبات", actions: ["create"] },
  { key: "attendance", label: "الحضور والانصراف", actions: ["view", "create", "update"] },
  { key: "reports", label: "التقارير", actions: ["view"] },
  { key: "attachments", label: "المرفقات (ملفات الفواتير والمستندات)", actions: ["view", "create", "update", "delete"] },
  // 0093: «تحويل لنقدي / لآجل» on sale and purchase invoices (moves the money on the right days)
  { key: "doc_class", label: "تحويل الفاتورة نقدي / آجل (بيع وشراء)", actions: ["update"] },
  // 0132: «تعديل المرتجع» — on for everyone by default, the owner closes it per person / branch / role
  { key: "returns", label: "تعديل المرتجعات (بيع وشراء)", actions: ["update"] },
];

/** Admin sidebar pages — the owner can grant any of these to any role. */
export const ADMIN_NAV_PERMISSION_GROUPS: PermGroup[] = [
  { key: "admin_home", label: "الرئيسية (لوحة التحكم العامة)", actions: ["view"] },
  { key: "admin_ask_me", label: "اسألني (المساعد الذكي)", actions: ["view"] },
  { key: "admin_insights", label: "الرؤى التنفيذية", actions: ["view"] },
  { key: "admin_catalog", label: "الفروع والمخزون", actions: ["view"] },
  { key: "admin_product_attributes", label: "خصائص المنتجات", actions: ["view"] },
  { key: "admin_contacts", label: "الحسابات", actions: ["view"] },
  { key: "admin_employees", label: "الموظفين (إدارة)", actions: ["view"] },
  { key: "admin_presence", label: "تتبع المستخدمين", actions: ["view"] },
  { key: "admin_shifts", label: "سجل الورديات", actions: ["view"] },
  { key: "admin_main_treasury", label: "ملخص الخزائن", actions: ["view"] },
  { key: "admin_finance", label: "المالية", actions: ["view"] },
  { key: "admin_financial_position", label: "الذمة المالية للشركاء", actions: ["view"] },
  { key: "admin_reports_hub", label: "التقارير (المركزية)", actions: ["view"] },
  { key: "admin_historical_analytics", label: "الأرشيف والتحليل التاريخي", actions: ["view"] },
  { key: "admin_system_health", label: "فحص النظام", actions: ["view"] },
  { key: "admin_approvals", label: "طلبات موافقة المدير", actions: ["view"] },
  { key: "admin_settings", label: "الإعدادات", actions: ["view"] },
];

/** Sub-sections (tabs) inside admin hub pages — each can be granted separately. */
export const ADMIN_SUBSECTION_PERMISSION_GROUPS: PermGroup[] = [
  // الفروع والمخزون
  { key: "admin_catalog_branches", label: "الفروع والمخزون ← إدارة الفروع", actions: ["view"] },
  { key: "admin_catalog_categories", label: "الفروع والمخزون ← التصنيفات", actions: ["view"] },
  { key: "admin_catalog_pricelist", label: "الفروع والمخزون ← قائمة الأسعار", actions: ["view"] },
  { key: "admin_catalog_inventory", label: "الفروع والمخزون ← مخزون كل الفروع", actions: ["view"] },
  { key: "admin_catalog_images", label: "الفروع والمخزون ← صور المنتجات", actions: ["view"] },
  // المالية
  { key: "admin_finance_vouchers", label: "المالية ← السندات المالية", actions: ["view"] },
  { key: "admin_finance_receivables", label: "المالية ← أرصدة المدين والدائن", actions: ["view"] },
  // المحاسبة (صفحات «الذمة المالية» — كل صفحة بصلاحية لوحدها، ولو مش متحددة بتمشي ورا «المالية»)
  { key: "admin_acc_books", label: "المحاسبة ← الدفاتر (دليل الحسابات، اليومية، الأستاذ، ميزان المراجعة)", actions: ["view"] },
  { key: "admin_acc_statements", label: "المحاسبة ← القوائم المالية (المركز المالي، الدخل، التدفقات، حقوق الملكية، تكلفة البضاعة)", actions: ["view"] },
  { key: "admin_acc_aging", label: "المحاسبة ← أعمار الديون", actions: ["view"] },
  { key: "admin_acc_opening", label: "المحاسبة ← الأرصدة الافتتاحية", actions: ["view"] },
  { key: "admin_acc_bank", label: "المحاسبة ← المطابقة البنكية", actions: ["view"] },
  { key: "admin_acc_closing", label: "المحاسبة ← الإقفال وتوزيع الأرباح", actions: ["view"] },
  { key: "admin_acc_assets", label: "المحاسبة ← الأصول الثابتة", actions: ["view"] },
  { key: "admin_acc_branch_capital", label: "المحاسبة ← توزيع رأس المال على الفروع", actions: ["view"] },
  { key: "admin_eta", label: "المالية ← الفواتير الإلكترونية الواردة (منظومة الضرائب)", actions: ["view"] },
  { key: "eta_issue", label: "المالية ← الإصدار لمنظومة الضرائب (إيصالات وفواتير)", actions: ["view", "update"] },
  // التقارير
  { key: "admin_monthly_profit", label: "ملخص الأرباح الشهري", actions: ["view"] },
  { key: "admin_reports_owner", label: "التقارير ← نظرة المالك", actions: ["view"] },
  { key: "admin_reports_central", label: "التقارير ← العمليات (مركزية)", actions: ["view"] },
  { key: "admin_reports_profitability", label: "التقارير ← الربحية", actions: ["view"] },
  { key: "admin_reports_insights", label: "التقارير ← الرؤى التنفيذية", actions: ["view"] },
  { key: "admin_reports_scheduled", label: "التقارير ← التقارير المجدولة", actions: ["view"] },
  { key: "admin_reports_audit", label: "التقارير ← سجل العمليات", actions: ["view"] },
  { key: "admin_reports_price_audit", label: "التقارير ← سجل الأسعار", actions: ["view"] },
  { key: "admin_reports_return_overrides", label: "التقارير ← تجاوزات المرتجعات", actions: ["view"] },
  // مركز الموافقات
  { key: "admin_approvals_requests", label: "الموافقات ← طلبات الموافقة", actions: ["view"] },
  { key: "admin_approvals_discounts", label: "الموافقات ← طلبات الخصم", actions: ["view"] },
  { key: "admin_approvals_advances", label: "الموافقات ← طلبات السلف", actions: ["view"] },
];

/**
 * Sub-section key → parent page key. When a sub-section has no explicit rule,
 * it inherits the parent page permission.
 */
export const SUBSECTION_PARENT: Record<string, string> = {
  admin_catalog_branches: "admin_catalog",
  admin_catalog_categories: "admin_catalog",
  admin_catalog_pricelist: "admin_catalog",
  admin_catalog_inventory: "admin_catalog",
  admin_catalog_images: "admin_catalog",
  admin_finance_vouchers: "admin_finance",
  admin_finance_receivables: "admin_finance",
  admin_acc_books: "admin_finance",
  admin_acc_statements: "admin_finance",
  admin_acc_aging: "admin_finance",
  admin_acc_opening: "admin_finance",
  admin_acc_bank: "admin_finance",
  admin_acc_closing: "admin_finance",
  admin_acc_assets: "admin_finance",
  admin_acc_branch_capital: "admin_finance",
  admin_eta: "admin_finance",
  admin_reports_owner: "admin_reports_hub",
  admin_reports_central: "admin_reports_hub",
  admin_reports_profitability: "admin_reports_hub",
  admin_reports_insights: "admin_reports_hub",
  admin_reports_scheduled: "admin_reports_hub",
  admin_reports_audit: "admin_reports_hub",
  admin_reports_price_audit: "admin_reports_hub",
  admin_reports_return_overrides: "admin_reports_hub",
  admin_approvals_requests: "admin_approvals",
  admin_approvals_discounts: "admin_approvals",
  admin_approvals_advances: "admin_approvals",
};

/**
 * شرح بالعامية البسيطة لكل صلاحية — بيظهر جوه شاشة الصلاحيات عشان الأونر
 * يعرف بالظبط هو بيفتح إيه للموظف قبل ما يديله الصلاحية.
 */
export const PERM_HELP: Record<string, string> = {
  // الفرع والعمليات
  returns: "زر «تعديل المرتجع» في مرتجع البيع والشراء: المرتجع القديم يتم إلغاؤه والجديد يُسجَّل بنفس تاريخه. مفتوح للكل — أغلقه لمين ما تحب. (إلغاء المرتجع تلقائياً للمالك فقط)",
  dashboard: "الصفحة الأولى للفرع: أرقام اليوم (مبيعات، نقد، تنبيهات) — ومن دونها لا يرى الموظف ملخص الفرع.",
  sales: "عمل فواتير بيع جديدة للعملاء. «إنشاء» أي يقدر يبيع، و«حذف» أي يقدر يلغي بيع (خطر).",
  invoices: "استعراض الفواتير والمستندات المسجلة والبحث فيها. «تعديل» يجعله يفتح فاتورة قديمة ويغيّرها.",
  preorders: "طلبات الحجز (ما العميل يدفع فيها عربون على صنف غير موجود الآن).",
  shipments: "فواتير الشراء من الموردين ودخول البضاعة للمخزن وتكاليف فاتورة الشراء.",
  inventory: "أصناف المخزن وكمياتها وأسعارها. «تعديل» يسمح بتغيير بيانات الصنف وسعره.",
  stock_count: "جرد الفرع: «يضيف» = يفتح جرد ويدخّل الكميات التي على الرف ويسلّمه. «يعدل» = يراجع الفروق ويكتب أسبابها ويبعته للاعتماد، أو يرجّعه للعد، أو يلغيه قبل الاعتماد.",
  stock_count_confirm: "تأكيد بعد الحركة: صنف اتعدّ ثم اتباع أو اتشرى أو اتحوّل منه بعد عدّه يُعدّ مرة أخرى قبل الاعتماد. «يطلب تأكيد» = يختار الأصناف من «مراجعة الفروقات». «يعدّ أصناف التأكيد» = يعدّها وهو لا يرى أي رقم. «يشوف المتوقع والنتيجة» = يرى العدّ الأول والحركات والمتوقع والنتيجة.",
  stock_count_approve: "اعتماد الجرد: تُضبط الكميات ويُسجَّل فرق الجرد في الحسابات. صاحب الشركة يعتمد دائمًا؛ افتحها لمن تريد في فرع معين.",
  transfers: "تحويل بضاعة من فرع إلى فرع. «يُبلَّغ ويرى» = يصله إشعار بكل تحويل من فرعه أو إليه (من أرسل ومن استلم وما التفاصيل بالتحديد). «يرسل» = ينشئ التحويل ويعدّل الكمية أو يلغيه ما دام لم يُستلم. «يستلم / يرفض» = يؤكد ما وصل فعلاً أو يرفضه. التحويل الذي تفوق قيمته الحد الذي حدده صاحب الشركة ينتظر موافقته. «يطلب من فرع تاني» = يطلب بضاعة من فرع آخر (يرى كمياته)، والفرع الآخر يرسل ما يريده أو يرفض.",
  money_transfers: "تحويل أموال من خزينة فرع لفرع آخر. «يُبلَّغ ويشوف» = يصله إشعار بكل تحويل. «يبعت» = يحوّل ويعدّل المبلغ والعمولة أو يلغي ما دام لم يتم استلامه. «يستلم / يرفض» = يأكد المبلغ الذي وصل وعلى أنهي وعاء، أو يرفضه. التحويل الذي فوق الحد الذي حدده صاحب الشركة ينتظر موافقته. «يطلب من فرع تاني» = يطلب مبلغًا من فرع آخر، والفرع الآخر يحوّل ما يريده أو يرفض.",
  customers: "ملف العملاء وأرصدتهم وكشوف حسابهم.",
  suppliers: "ملف الموردين والمستحق عليهم أو لهم.",
  treasury: "خزينة الفرع: الوارد والصادر والرصيد الحالي — يرى أموال الفرع.",
  treasury_balances: "يرى أرصدة الخزينة: كارت الرصيد الآن، كارت الأوعية والأرقام، وكروت الدخل والخرج. بدونها يسجّل الحركات فقط.",
  receipt_vouchers: "سندات القبض — تحصيل أموال من عميل ودخولها الخزينة.",
  payment_vouchers: "سندات الصرف — خرج أموال من الخزينة (مصاريف أو دفع لمورد). هذه صلاحية حساسة.",
  employees: "ملفات موظفين الفرع (بياناتهم ومرتباتهم وسلفهم).",
  advances: "سلف الموظفين: طلبها وخصمها من المرتب.",
  salaries: "صرف مرتب الشهر أو أجر اليوم للموظف من الخزينة.",
  attendance: "تسجيل ومتابعة الحضور والانصراف.",
  reports: "تقارير الفرع (مبيعات، أرباح الفرع، حركة المخزن).",
  attachments: "رفع وحذف صور وملفات الفواتير والمستندات.",

  // قائمة الإدارة
  admin_home: "لوحة التحكم العامة لكل الشركة (غير فرع واحد) — أرقام كل الفروع مجمّعة.",
  admin_ask_me: "المساعد الذكي «اسألني» — يُسأل بالعربية عن أي رقم في الشركة ويجيب من البيانات. من يحصل عليها يستطيع معرفة أرقام المبيعات والأرباح.",
  admin_insights: "الرؤى التنفيذية: تحليلات وملاحظات ذكية عن أداء الشركة.",
  admin_catalog: "الفروع والمخزون مركزيًا: إدارة الفروع، التصنيفات، قائمة الأسعار، ومخزون كل الفروع.",
  admin_product_attributes: "الماركات والموديلات والمقاسات والألوان الذي يتم استخدامه في تعريف الأصناف.",
  admin_contacts: "دفتر العملاء والموردين لكل الفروع في مكان واحد.",
  admin_employees: "إدارة كل موظفين الشركة: إضافة موظف، مرتبات، سلف، حسابات دخول.",
  admin_presence: "من المتصل بالنظام الآن ومتى دخل كل مستخدم آخر مرة.",
  admin_shifts: "سجل ورديات الكاشير: فتح وقفل الوردية والعجز والزيادة.",
  admin_main_treasury: "ملخص الخزائن: عرض فقط لأرصدة كل الخزائن مجمّعة — لا يوجد تحويل أموال.",
  admin_finance: "المالية: السندات وذمم العملاء والموردين والحسابات — صلاحية حساسة جداً.",
  admin_financial_position: "الذمة المالية للشركاء: رأس المال والسحوبات والسلف وتوزيع الأرباح. للمالك والشركاء فقط عادةً.",
  admin_reports_hub: "مركز التقارير: كل تقارير الشركة (أرباح، ربحية، ميزانية، مقارنات).",
  admin_historical_analytics: "الأرشيف والتحليل التاريخي: بيانات السنين التي فاتت (2022-2025) للفروع القديمة — عرض وتحليل فقط، ليس لها علاقة بحسابات السنة الحالية.",
  admin_system_health: "فحص النظام: مشاكل البيانات والتنبيهات الفنية.",
  admin_approvals: "مركز الموافقات: الموافقة على طلبات الحذف والتعديل والخصومات والسلف.",
  admin_settings: "إعدادات الشركة والصلاحيات والنسخ الاحتياطي — أخطر صلاحية، للمالك فقط.",

  // الأقسام الفرعية
  admin_catalog_branches: "إضافة وتعديل الفروع نفسها.",
  admin_catalog_categories: "شجرة تصنيفات الأصناف.",
  admin_catalog_pricelist: "قائمة أسعار البيع وتعديلها بالجملة (نسبة زيادة أو تخفيض).",
  admin_catalog_inventory: "مخزون كل الفروع في شاشة واحدة.",
  admin_catalog_images: "صور المنتجات: ملخص الصور، ربط صورة بمنتج، أكبر الصور ومسحها، والرفع بالجملة (الربط والمسح والرفع لمين يقدر يعدّل المخزون فقط).",
  admin_finance_vouchers: "كل سندات القبض والصرف لكل الفروع.",
  admin_finance_receivables: "رصيد كل حساب: مدين (لنا) ولا دائن (علينا).",
  admin_acc_books: "دليل الحسابات والقيود اليومية ودفتر الأستاذ وميزان المراجعة.",
  admin_acc_statements: "القوائم المالية: المركز المالي، الدخل، التدفقات النقدية، التغيرات في حقوق الملكية، تكلفة البضاعة المباعة.",
  admin_acc_aging: "كل حساب مدين أو دائن ومنذ متى.",
  admin_acc_opening: "إدخال أرصدة أول المدة (خزن، حسابات، مخزون) لكل فرع.",
  admin_acc_bank: "مطابقة كشف البنك مع النظام.",
  admin_acc_closing: "إغلاق الفترات وتوزيع الأرباح على الشركاء.",
  admin_acc_assets: "الأصول الثابتة وإهلاكها.",
  admin_acc_branch_capital: "توزيع رأس المال على الفروع.",
  admin_eta: "فواتير الموردين الذين تم تسجيلها على منظومة الفاتورة الإلكترونية باسم شركتك (استقبال فقط).",
  eta_issue: "الإيصالات والفواتير التي تُرفع لمنظومة الضرائب: «عرض» يرى القائمة، و«تعديل» يقرر الرفع (قبول/رفض) ويضيف أكواد الأصناف وبيانات المشتري. الإعدادات لصاحب الشركة فقط.",
  admin_monthly_profit: "ملخص الأرباح الشهري بالعامية: الشركة كسبت كام هذا الشهر ونصيب كل شريك.",
  admin_reports_owner: "نظرة المالك داخل مركز التقارير.",
  admin_reports_central: "تقارير العمليات المركزية لكل الفروع.",
  admin_reports_profitability: "ربحية الأصناف والفروع والعملاء.",
  admin_reports_insights: "الرؤى التنفيذية داخل مركز التقارير.",
  admin_reports_scheduled: "التقارير التي يتم إرسالها أوتوماتيك بشكل دوري.",
  admin_reports_audit: "سجل العمليات: من فعل ماذا ومتى.",
  admin_reports_price_audit: "سجل تغييرات الأسعار.",
  admin_reports_return_overrides: "المرتجعات التي تم إنشاؤها خارج سياسة الإرجاع.",
  admin_approvals_requests: "طلبات الموافقة على الحذف والتعديل الواردة من الفروع.",
  admin_approvals_discounts: "طلبات الخصم الذي محتاجة موافقة.",
  admin_approvals_advances: "طلبات سلف الموظفين.",

  // بيانات حسّاسة
  net_profit: "رؤية أرقام صافي الربح في الكروت والتقارير. لو مغلقة الموظف سيرى «غير مصرح» مكان الرقم.",

  // تعديل المستندات (0257): صاحب الشركة بس اللي يفتحها، وكل تعديل بيروح له طلب موافقة
  // 0330 (owner 2026-12-05 «التاريخ والوقت … افعلها للموظفين»): صاحب الشركة فقط من يفتحها، لموظف بعينه في فرع أو كل الفروع
  doc_backdate: "يسجّل فاتورة بيع أو مرتجع شراء أو تحويل بضاعة أو تحويل أموال (بين الفروع أو بين الأوعية) بتاريخ يوم سابق. التاريخ لا يكون في المستقبل. المالك والمدير مسموح لهم دائماً.",
  doc_time: "يكتب ساعة السند أو التحويل وهو يسجله (مثلاً سند بتاريخ أمس الساعة 10 صباحاً). الساعة لا تكون في المستقبل.",
  move_time: "زر «تعديل الساعة» في جدول الخزينة: ينقل حركة لساعة أخرى في نفس يومها — المبلغ والتاريخ والقيود لا تتغير.",
  count_backdate: "يسجّل «تسوية الوعاء» بتاريخ يوم سابق أو بساعة محددة. التسوية نفسها تحتاج صلاحية «تسوية الوعاء».",
  // 0333 (owner 2026-12-05 «لمن اعطي له الصلاحية»)
  contact_transfer: "حوالة بين حسابين: عميل أو مورد حوّل لعميل أو مورد آخر مباشرة. يتغير رصيد الحسابين فقط — لا تتأثر الخزينة ولا المحافظ ولا حدود الإرسال ولا الربح. ويلغيها بنفس الصلاحية. «يوافق» = يوافق أو يرفض حوالة طلبها فرع آخر لحساب في هذا الفرع (الحوالة بين فرعين).",
  // 0371 (owner 2026-12-11): every recording window shows «راجع قبل التنفيذ»; this lets ONE employee skip it
  review_skip: "يحفظ مباشرة بدون صفحة «راجع قبل التنفيذ» في شاشات التسجيل (السندات، التحويلات، التسويات …). المالك نفسه يرى المراجعة دائماً. صاحب الشركة فقط من يفتحها، لموظف بعينه في فرع أو كل الفروع.",
  contact_opening: "يحط أو يعدّل الرصيد الافتتاحي لحساب عميل / مورد من نموذج الحساب (بتاريخ 1/1/2026) — يتم تسجيل الفرق فقط. صاحب الشركة فقط من يفتحها، لموظف بعينه.",
  sell_below_cost: "بيع صنف بسعر (بعد خصم السطر) أقل من سعر شرائه — في فاتورة جديدة أو تعديل. ثلاثة اختيارات: غير مسموح (يرفض النظام الفاتورة)، أو يبيع مباشرة وتصلك رسالة بكل فاتورة، أو يرسل لك طلباً وينتظر موافقتك. لا يحددها إلا صاحب الشركة، لموظف بعينه.",
  doc_edit_sales: "تعديل فاتورة بيع (أصنافها أو تاريخها) أو استرجاعها من الملغاة. ثلاثة اختيارات: غير مسموح، أو يعدل مباشرة وتصلك رسالة بكل تعديل، أو يرسل لك طلباً وينتظر موافقتك. لا يحددها إلا صاحب الشركة، لموظف بعينه.",
  doc_edit_purchases: "تعديل فاتورة شراء (أصنافها أو تاريخها) أو استرجاعها. ثلاثة اختيارات: غير مسموح، أو يعدل مباشرة وتصلك رسالة، أو ينتظر موافقتك. لا يحددها إلا صاحب الشركة.",
  doc_edit_returns: "تعديل مرتجع بيع أو شراء أو استرجاعه. ثلاثة اختيارات: غير مسموح، أو يعدل مباشرة وتصلك رسالة، أو ينتظر موافقتك. لا يحددها إلا صاحب الشركة.",
  doc_edit_vouchers: "تعديل سند قبض أو صرف أو استرجاعه. ثلاثة اختيارات: غير مسموح، أو يعدل مباشرة وتصلك رسالة، أو ينتظر موافقتك. لا يحددها إلا صاحب الشركة.",
  voucher_category: "تغيير تصنيف سند قبض / صرف يدوي ليس على عميل أو مورد (المبلغ والخزينة لا يتغيرون؛ ربح شهر السند يتغير). ثلاثة اختيارات: غير مسموح، أو يغيّر مباشرة وتصلك رسالة، أو ينتظر موافقتك. لا يحددها إلا صاحب الشركة.",
};

/** صلاحيات بيانات حسّاسة — بتتمنح لموظف بعينه فقط (مش أدوار). */
export const SENSITIVE_PERMISSION_GROUPS: PermGroup[] = [
  { key: "net_profit", label: "رؤية صافي الربح", actions: ["view"] },
  // 0323 (owner 2026-12-04): three choices each — update = «ينتظر موافقتك», direct = «يعدل مباشرة + إشعار لك»
  { key: "doc_edit_sales", label: "تعديل فواتير البيع (المالك يحددها)", actions: ["update", "direct"] },
  { key: "doc_edit_purchases", label: "تعديل فواتير الشراء (المالك يحددها)", actions: ["update", "direct"] },
  { key: "doc_edit_returns", label: "تعديل المرتجعات (المالك يحددها)", actions: ["update", "direct"] },
  { key: "doc_edit_vouchers", label: "تعديل السندات (المالك يحددها)", actions: ["update", "direct"] },
  { key: "voucher_category", label: "تغيير تصنيف السند (المالك يحددها)", actions: ["update", "direct"] },
  // 0303 (owner 2026-11-29): owner-granted, one employee at a time; the server refuses a sale line under its purchase price
  { key: "sell_below_cost", label: "البيع بأقل من سعر الشراء (المالك يفتحها)", actions: ["create", "request"] },
  // 0307 (owner 2026-11-30 «(ب)»): owner-granted; the server refuses anybody else
  { key: "contact_opening", label: "تعديل الرصيد الافتتاحي (المالك يفتحها)", actions: ["update"] },
  // 0330 (owner 2026-12-05): card «التاريخ والوقت» — owner-granted, one employee at a time, per branch or every branch
  { key: "doc_backdate", label: "تسجيل مستند بتاريخ قديم", actions: ["create"] },
  { key: "doc_time", label: "تحديد ساعة السند أو التحويل", actions: ["create"] },
  { key: "move_time", label: "تعديل ساعة حركة في الخزينة", actions: ["update"] },
  { key: "count_backdate", label: "تسوية وعاء بتاريخ أو ساعة قديمة", actions: ["create"] },
  // 0333: owner-granted «حوالة بين حسابين»
  { key: "contact_transfer", label: "حوالة بين حسابين (المالك يفتحها)", actions: ["create", "update"], labels: { create: "يعمل حوالة", update: "يوافق على طلب فرع آخر" } },
  // 0371: owner-granted «تخطي المراجعة قبل التنفيذ»
  { key: "review_skip", label: "الحفظ بدون صفحة المراجعة", actions: ["create"], labels: { create: "يحفظ مباشرة" } },
];

/** 0257 / 0303 / 0307 / 0323: keys only the company owner grants, one employee at a time — no role, template, manager or default gives them. */
export const isOwnerOnlyKey = (key: string) => /^(doc_edit_[a-z]+\.(update|direct)|voucher_category\.(update|direct)|sell_below_cost\.(create|request)|contact_opening\.update|doc_backdate\.create|doc_time\.create|move_time\.update|count_backdate\.create|contact_transfer\.(create|update)|review_skip\.create)$/.test(key);


/** Full permission catalog used by the admin Role Permissions panel. */
export const PERMISSION_GROUPS: PermGroup[] = [
  ...BRANCH_PERMISSION_GROUPS,
  ...ADMIN_NAV_PERMISSION_GROUPS,
];

/** Everything an owner can grant to a single user (roles + sub-sections). */
export const USER_PERMISSION_GROUPS: PermGroup[] = [
  ...BRANCH_PERMISSION_GROUPS,
  ...ADMIN_NAV_PERMISSION_GROUPS,
  ...ADMIN_SUBSECTION_PERMISSION_GROUPS,
  ...SENSITIVE_PERMISSION_GROUPS,
];




/** Roles managed via the Permissions panel (super_admin/admin always full). */
export const MANAGED_ROLES: AppRole[] = [
  "branch_manager",
  "accountant",
  "cashier",
  "warehouse",
  "supervisor",
  "worker",
  "driver",
  "viewer",
];

/** Sensible defaults applied the first time the panel is opened for a tenant. */
export const DEFAULT_ROLE_PERMISSIONS: Record<string, Record<string, boolean>> = {
  // 0385 (owner 2026-12-13): «صرف المرتبات» is off until the owner switches it on for the person
  // 0411: «يعتمد الجرد» is off by default too (the owner opens it per person / branch)
  branch_manager: Object.fromEntries(BRANCH_PERMISSION_GROUPS.flatMap(g => g.actions.map(a => [`${g.key}.${a}`, !["salaries.create", "stock_count_approve.update"].includes(`${g.key}.${a}`)]))),
  accountant: {
    "dashboard.view": true, "sales.view": true, "invoices.view": true, "invoices.update": true,
    "preorders.view": true, "shipments.view": true, "inventory.view": true,
    "customers.view": true, "suppliers.view": true, "treasury.view": true,
    "receipt_vouchers.view": true, "receipt_vouchers.create": true,
    "payment_vouchers.view": true, "payment_vouchers.create": true,
    "employees.view": true, "employees.create": true, "employees.update": true,
    "advances.view": true, "advances.create": true, "advances.update": true,
    "attendance.view": true, "attendance.create": true, "attendance.update": true,
    "reports.view": true,
    "returns.update": true,
    "money_transfers.view": true, "transfers.view": true,
  },
  cashier: {
    "dashboard.view": true, "sales.view": true, "sales.create": true,
    "invoices.view": true, "preorders.view": true, "preorders.create": true,
    "inventory.view": true, "customers.view": true, "customers.create": true,
    "receipt_vouchers.view": true, "receipt_vouchers.create": true,
    "attendance.view": true, "attendance.create": true,
    "returns.update": true,
  },
  warehouse: {
    "dashboard.view": true, "inventory.view": true, "inventory.create": true, "inventory.update": true,
    "stock_count.create": true, "stock_count_confirm.create": true,
    "transfers.view": true, "transfers.create": true, "transfers.update": true, "transfers.request": true,
    "shipments.view": true, "shipments.create": true, "shipments.update": true,
    "customers.view": true, "customers.create": true, "customers.update": true,
    "employees.view": true, "employees.create": true, "employees.update": true,
    "advances.view": true, "advances.create": true,
    "attendance.view": true, "attendance.create": true,
    "returns.update": true,
  },
  supervisor: {
    "employees.view": true,
    "attendance.view": true, "attendance.create": true, "attendance.update": true,
    "returns.update": true,
  },
  worker: { "returns.update": true },
  driver: { "returns.update": true },
  // المراقب: يشوف كل حاجة المالك بيشوفها (عرض فقط) — من غير الإعدادات
  viewer: {
    ...Object.fromEntries(
      [...BRANCH_PERMISSION_GROUPS, ...ADMIN_NAV_PERMISSION_GROUPS, ...ADMIN_SUBSECTION_PERMISSION_GROUPS]
        .filter((g) => g.key !== "admin_settings")
        .flatMap((g) => g.actions.filter((a) => a === "view").map((a) => [`${g.key}.${a}`, true])),
    ),
    "net_profit.view": true,
  },
};


/** Override map key for one branch («sales.create@<branch id>»); the plain key is the base for every branch. */
export const branchKey = (key: string, branchId: string) => `${key}@${branchId}`;

/**
 * How one employee works in one branch (migration 0122): «عرض فقط» (read), «إدارة كاملة» (full — every branch
 * permission there), or «إدارة جزئية» = his role, or the template chosen for that branch (`role` = a ready role
 * or «tpl:<id>», whose map must be in permsByRole), plus his own changes.
 */
export type BranchRule = { read?: boolean; full?: boolean; role?: string | null };

/** Any permission action that is not a plain view / read. */
export const isWriteKey = (key: string) => !["view", "read"].includes(key.split(".").pop() ?? "");

/**
 * Local permission check — mirrors the database `perm_resolve(user, key, branch)` (migrations 0114 / 0115 / 0122):
 *   super admin / company owner → always true
 *   «عرض فقط» branch + a write key → false
 *   override for this branch → «إدارة كاملة» branch (any key but a company page «admin_…») → true
 *   override for every branch → manager (admin) → true unless taken away above
 *   the branch's template (when chosen) or his roles → a part follows its page → an admin sub-section follows its parent
 */
/**
 * Role switches for the screen, read like perm_resolve (parity check 2026-11-18): a saved row of the company wins, and a
 * switch with NO row falls back to that role's default — per switch, not per role. Before, a role with any saved row lost
 * every default, so switches added later («تعديل المرتجعات», «التحويل بين الأوعية») were closed on screen and open on the
 * server.
 */
export function mergeRolePerms(rows: { role: string; permission_key: string; allowed: boolean }[]): Record<string, Record<string, boolean>> {
  const map: Record<string, Record<string, boolean>> = {};
  Object.entries(DEFAULT_ROLE_PERMISSIONS).forEach(([role, defaults]) => { map[role] = { ...defaults }; });
  rows.forEach((r) => { map[r.role] = map[r.role] ?? {}; map[r.role][r.permission_key] = !!r.allowed; });
  return map;
}

/** 0262: «العملاء والموردين» is one switch — a `suppliers.<action>` key is read as `customers.<action>` (same in perm_resolve). */
export const canonicalPermKey = (key: string) => (key.startsWith("suppliers.") ? `customers.${key.slice(10)}` : key);

export function checkPermission(
  roles: AppRole[],
  permsByRole: Record<string, Record<string, boolean>>,
  key: string,
  userOverrides: Record<string, boolean> = {},
  branchId?: string | null,
  rule?: BranchRule | null,
): boolean {
  key = canonicalPermKey(key);
  if (roles.includes("super_admin") || roles.includes("owner")) return true;
  if (branchId && rule?.read && isWriteKey(key)) return false;
  // 0257: same order as perm_resolve — only the employee's own rule (that branch, then every branch)
  if (isOwnerOnlyKey(key)) {
    if (branchId && userOverrides[branchKey(key, branchId)] !== undefined) return userOverrides[branchKey(key, branchId)];
    return userOverrides[key] === true;
  }
  if (branchId && userOverrides[branchKey(key, branchId)] !== undefined) return userOverrides[branchKey(key, branchId)];
  if (branchId && rule?.full && !/^(part\.)?admin_/.test(key)) return true;
  if (userOverrides[key] !== undefined) return userOverrides[key];
  if (roles.includes("admin")) return true;
  const rs = branchId && rule?.role ? [rule.role] : roles;
  if (rs.some((r) => permsByRole[r]?.[key] === true)) return true;
  const hasExplicit = rs.some((r) => permsByRole[r]?.[key] !== undefined);
  // A part of a page (card / box / column, migration 0114) with no rule of its own follows its page.
  const part = /^part\.([a-z0-9_]+)\.[a-z0-9_]+\.view$/.exec(key);
  if (part && !hasExplicit) return checkPermission(roles, permsByRole, `${part[1]}.view`, userOverrides, branchId, rule);
  const parent = SUBSECTION_PARENT[key.replace(/\.[^.]+$/, "")];
  if (parent && !hasExplicit) return checkPermission(roles, permsByRole, `${parent}.view`, userOverrides, branchId, rule);
  return false;
}

/** Can the signed-in user see this part of a page? (`part.<page>.<part>.view`, follows the page when unset) */
export const partPermKey = (page: string, part: string) => `part.${page}.${part}.view`;

export async function fetchUserContext(userId: string) {
  const [{ data: profile }, { data: roles }, buRes] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", userId).maybeSingle(),
    supabase.from("user_roles").select("role").eq("user_id", userId),
    supabase.from("branch_users").select("branch_id, access_level, full_access, branch_role, branch_template, branches(*)").eq("user_id", userId),
  ]);
  // a database without migration 0122 has no full_access / branch_role / branch_template: read the old columns
  // instead of leaving the employee with no branch at all
  let branchUsers: any[] | null = (buRes as any).data;
  if ((buRes as any).error) {
    const { data } = await supabase.from("branch_users").select("branch_id, access_level, branches(*)").eq("user_id", userId);
    branchUsers = data as any[] | null;
  }

  const tid = (profile as any)?.tenant_id ?? null;
  const userRoles = (roles ?? []).map((r) => r.role as AppRole);
  const isAdminOrSuper = userRoles.includes("admin") || userRoles.includes("super_admin") || userRoles.includes("owner");
  const isSupervisor = userRoles.includes("supervisor");
  // المراقب: عرض فقط لكل الفروع — لازم يشوف قائمة الفروع كاملة
  const isViewer = userRoles.includes("viewer");
  const seesAll = (isAdminOrSuper || isSupervisor || isViewer) && !!tid;

  // Speed (login): the company row and the branch list only need the profile — fetch them together.
  const [tRes, bRes] = await Promise.all([
    tid
      ? supabase.from("tenants")
          .select("id, name, slug, logo_url, primary_color, is_suspended, suspension_reason, owner_user_id, setup_completed")
          .eq("id", tid).maybeSingle()
      : Promise.resolve({ data: null } as any),
    seesAll
      ? supabase.from("branches").select("*").eq("tenant_id", tid).eq("is_active", true).order("name")
      : Promise.resolve({ data: null } as any),
  ]);
  const tenant: any = (tRes as any)?.data ?? null;

  // Per-branch access level from branch_users (manage | read). Missing = manage (backward compatible).
  const accessByBranch: Record<string, "manage" | "read"> = {};
  // how he works in each branch (migration 0122): full / read / the template of that branch
  const ruleByBranch: Record<string, { full: boolean; role: string | null; template: string | null }> = {};
  (branchUsers ?? []).forEach((b: any) => {
    accessByBranch[b.branch_id] = b.access_level === "read" ? "read" : "manage";
    ruleByBranch[b.branch_id] = { full: !!b.full_access, role: b.branch_role ?? null, template: b.branch_template ?? null };
  });

  // Admin/Supervisor/Viewer see all tenant branches. Others see only their assigned branches.
  let branches: any[] = seesAll
    ? ((bRes as any)?.data ?? [])
    : (branchUsers ?? []).map((b: any) => b.branches).filter(Boolean);
  // A branch paused by the platform owner (migration 0109) is closed to its employees; owners / admins
  // still see it (read only — the database refuses any work in it).
  if (!isAdminOrSuper) branches = branches.filter((b: any) => !b?.platform_paused);

  // Owner / admin / super admin keep permanent "manage" on every branch (owner immunity).
  branches = branches.map((b: any) => ({
    ...b,
    access_level: isAdminOrSuper ? "manage" : (accessByBranch[b.id] ?? "manage"),
    full_access: !isAdminOrSuper && !!ruleByBranch[b.id]?.full,
    branch_role: isAdminOrSuper ? null : ruleByBranch[b.id]?.role ?? null,
    branch_template: isAdminOrSuper ? null : ruleByBranch[b.id]?.template ?? null,
  }));

  return {
    profile,
    tenantId: (profile as any)?.tenant_id ?? null,
    tenant,
    roles: userRoles,
    branches,
  };
}

/**
 * Audit rows are written by the server (log_audit_event): user, name and company come from the
 * session, never from the browser (Step 5). userId / userName / tenantId stay in the signature for
 * the existing callers and are ignored. A failed audit write never blocks the business action.
 */
export async function logAudit(params: {
  userId?: string;
  userName?: string;
  tenantId?: string | null;
  branchId?: string | null;
  action: "CREATE" | "UPDATE" | "DELETE" | "CANCEL";
  entity: string;
  entityId?: string;
  details?: any;
}) {
  const { error } = await (supabase.rpc as any)("log_audit_event", {
    p_action: params.action,
    p_entity: params.entity,
    p_entity_id: params.entityId ?? null,
    p_branch_id: params.branchId ?? null,
    p_details: params.details ?? {},
  });
  if (error) console.warn("audit log failed:", error.message);
}
