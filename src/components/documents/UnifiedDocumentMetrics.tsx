import type { ReactNode } from "react";
import { TrendingUp, XCircle, ArrowDownCircle, ArrowUpCircle, Clock, Banknote, CreditCard, Smartphone, Landmark, Scale, Users, Truck, Receipt, Wallet } from "lucide-react";
import { MetricCardWithHint } from "@/components/MetricCardWithHint";
import type { DocKind, DocCardKey } from "@/lib/documentMetrics";
import type { DocMetrics } from "@/hooks/useDocumentMetrics";
import type { CollectionBucket } from "@/hooks/useSalesInvoices";

type Tone = "success" | "destructive" | "warning" | "primary";
interface CardDef { key: string; label: string; icon: ReactNode; tone: Tone; meaning: string; formula: string; countWord?: string; filterable?: boolean; value?: (m: DocMetrics) => number; split?: "cash" | "credit" }

const SOURCE: Record<DocKind, string> = {
  sale: "فواتير البيع المطابقة لكل الفلاتر الحالية (بتاريخ الفاتورة الفعلي) في هذا الفرع فقط، مع مدفوعاتها غير الملغاة وغير العكسية.",
  purchase: "فواتير الشراء المطابقة لكل الفلاتر (بتاريخ الفاتورة) في هذا الفرع، وسندات سداد الموردين النشطة في نفس الفرع ونفس الفترة.",
  sale_return: "مردودات البيع المطابقة لكل الفلاتر (بتاريخ المردود) في هذا الفرع، مقسمة حسب طريقة رد المبلغ.",
  purchase_return: "مردودات الشراء المطابقة لكل الفلاتر (بتاريخ المردود) في هذا الفرع، مقسمة حسب طريقة الاسترداد.",
  income: "سندات القبض المطابقة لكل الفلاتر (بتاريخ السند) في هذا الفرع.",
  expense: "سندات الصرف المطابقة لكل الفلاتر (بتاريخ السند) في هذا الفرع، شاملة كل ما خرج من الخزينة.",
};

const TOP: Record<DocKind, CardDef[]> = {
  sale: [
    { key: "active", label: "إجمالي المبيعات", icon: <TrendingUp />, tone: "primary", countWord: "فاتورة", meaning: "قيمة فواتير البيع النشطة المعروضة وعددها (الملغاة في تبويب «الملغاة» تلقائياً).", formula: "Σ إجمالي الفاتورة للفواتير النشطة" },
    { key: "cashDocs", label: "نقدي", icon: <Banknote />, tone: "success", countWord: "فاتورة", split: "cash", meaning: "الفواتير التي تم دفعها كلها أموال (نقدي / إنستاباي / محفظة / بنكي) وقت البيع نفسه. تحت الكارت: تم دفع كيف.", formula: "Σ إجمالي الفواتير التي المدفوع وقت البيع = إجمالي الفاتورة" },
    { key: "creditDocs", label: "آجل", icon: <Clock />, tone: "warning", countWord: "فاتورة", split: "credit", meaning: "أي فاتورة ما لم يتم دفعه كلها أموال وقت البيع. تحت الكارت: عددها والمتبقي عليها.", formula: "Σ إجمالي الفواتير − الفواتير النقدية" },
  ],
  purchase: [
    { key: "active", label: "إجمالي المشتريات", icon: <TrendingUp />, tone: "primary", countWord: "فاتورة شراء", meaning: "قيمة فواتير الشراء المطابقة وعددها.", formula: "Σ إجمالي التكلفة" },
    { key: "cashDocs", label: "نقدي", icon: <Banknote />, tone: "success", countWord: "فاتورة شراء", split: "cash", meaning: "فواتير الشراء الذي تم دفعها كلها أموال للمورد وقت الفاتورة نفسها. تحت الكارت: تم دفع كيف.", formula: "Σ إجمالي الفواتير التي المدفوع وقت الفاتورة = إجماليها" },
    { key: "creditDocs", label: "آجل", icon: <Clock />, tone: "warning", countWord: "فاتورة شراء", split: "credit", meaning: "أي فاتورة شراء ما لم يتم دفعه كلها وقتها. تحت الكارت: عددها والمتبقي عليها.", formula: "Σ إجمالي الفواتير − الفواتير النقدية" },
  ],
  sale_return: [
    { key: "active", label: "إجمالي المردود", icon: <TrendingUp />, tone: "primary", countWord: "مردود نشط", meaning: "قيمة مردودات البيع النشطة.", formula: "Σ قيمة المردود حيث الحالة = نشط" },
    { key: "paidOut", label: "تم رد للعميل أموال", icon: <ArrowUpCircle />, tone: "destructive", countWord: "مردود", meaning: "ما رُدّ للعملاء نقدًا أو تحويلًا من الخزينة.", formula: "Σ (الجزء النقدي + الجزء المحوّل) للمردودات النشطة" },
    { key: "credit", label: "تم خصم من حساب العميل (بدون أموال)", icon: <Wallet />, tone: "warning", countWord: "مردود", meaning: "ما أُضيف لرصيد العميل بدل رده نقدًا — لا يحرك الخزينة.", formula: "Σ الجزء المضاف للرصيد للمردودات النشطة" },
  ],
  purchase_return: [
    { key: "active", label: "إجمالي المردود", icon: <TrendingUp />, tone: "primary", countWord: "مردود نشط", meaning: "قيمة مردودات الشراء النشطة.", formula: "Σ قيمة المردود حيث الحالة = نشط" },
    { key: "refunded", label: "عاد لنا أموال من المورد", icon: <ArrowDownCircle />, tone: "success", countWord: "مردود", meaning: "ما استرده الفرع من الموردين نقدًا أو تحويلًا.", formula: "Σ (الجزء النقدي + الجزء المحوّل) للمردودات النشطة" },
    { key: "deducted", label: "تم خصم من حساب المورد (بدون أموال)", icon: <Scale />, tone: "warning", countWord: "مردود", meaning: "ما خُصم من حساب المورد بدل استرداده نقدًا — لا يحرك الخزينة.", formula: "Σ الجزء المخصوم من الرصيد للمردودات النشطة" },
  ],
  income: [
    { key: "active", label: "إجمالي حركة سندات القبض", icon: <TrendingUp />, tone: "success", countWord: "سند نشط", meaning: "قيمة سندات القبض النشطة.", formula: "Σ المبلغ حيث الحالة = نشط" },
    { key: "customers", label: "قبض من العملاء", icon: <Users />, tone: "primary", countWord: "سند", meaning: "سندات القبض الذي أموالها من عملاء: سند على عميل، تحصيل من ملف العميل أو قسط، مبيعات نقدية، إيداع تحت الحساب — حتى لو السند تم إنشاؤه تلقائي من الخزينة.", formula: "Σ المبلغ حيث تصنيف الأموال = عميل" },
    { key: "otherIncome", label: "قبض آخر (إيرادات وتحويلات)", icon: <Receipt />, tone: "warning", countWord: "سند", meaning: "باقي سندات القبض: إيرادات أخرى وتحويلات داخلة ومردودات من موردين.", formula: "إجمالي المقبوضات − مقبوض من عملاء" },
  ],
  expense: [
    { key: "active", label: "إجمالي حركة سندات الصرف", icon: <TrendingUp />, tone: "destructive", countWord: "سند نشط", meaning: "قيمة سندات الصرف النشطة.", formula: "Σ المبلغ حيث الحالة = نشط" },
    { key: "suppliers", label: "تم دفع للموردين", icon: <Truck />, tone: "primary", countWord: "سند", meaning: "سندات الصرف الذي أموالها لموردين: سند على مورد، سداد من ملف المورد، أقساط خطط الشراء، الدفع عند الشراء.", formula: "Σ المبلغ حيث تصنيف الأموال = مورد" },
    { key: "operating", label: "مصاريف تشغيل فعلية", icon: <Receipt />, tone: "destructive", countWord: "سند", meaning: "المصاريف التشغيلية والإدارية الفعلية فقط (إيجارات، مرتبات، كهرباء، صيانة، ضيافة...).", formula: "إجمالي المدفوعات − سداد موردين − تحويلات داخلية ومردود وسلف" },
    { key: "internal", label: "تحويلات وسلف ومردودات (غير مصاريف)", icon: <ArrowUpCircle />, tone: "warning", countWord: "سند", meaning: "تحويلات بين الخزن/الفروع، مردودات ومدفوعات للعملاء، وسلف الموظفين (ذمة تُسترد) — خرجت من الخزينة لكنها ليست مصروفًا تشغيليًا.", formula: "Σ المبلغ حيث التصنيف = مردود عميل أو تحويل (خزينة/فرع) أو سلف موظفين، أو الطرف = عميل" },
  ],
};


const BUCKET_DEFS: { key: CollectionBucket; label: string; icon: ReactNode; where: string }[] = [
  { key: "cash", label: "نقدي (صندوق الخزينة)", icon: <Banknote />, where: "صندوق خزينة الفرع النقدية — رصيد الخزينة يتم تحريكه فوراً" },
  { key: "instapay", label: "انستاباي", icon: <CreditCard />, where: "الحساب البنكي المربوط بانستاباي المختار في المستند — غير في صندوق النقد" },
  { key: "wallet", label: "محفظة (فودافون كاش وغيرها)", icon: <Smartphone />, where: "المحفظة المختارة في المستند (فودافون كاش وغيرها) — غير في صندوق النقد" },
  { key: "bank", label: "تحويل / إيداع بنكي", icon: <Landmark />, where: "الحساب البنكي المختار في المستند — غير في صندوق النقد" },
  { key: "other", label: "خصم من الرصيد (من غير أموال)", icon: <Scale />, where: "لا يوجد أموال تم تحريكها: تم خصم من رصيد/مقدم الطرف لدينا" },
];
/** Vouchers always move a real treasury, so they have no prepaid-balance bucket. */
const BUCKETS_FOR: Record<DocKind, CollectionBucket[]> = {
  sale: [],
  purchase: [],
  // the top card «اتخصم من حساب العميل/المورد» already shows the non-cash part — no duplicate box under it
  sale_return: ["cash", "instapay", "wallet", "bank"],
  purchase_return: ["cash", "instapay", "wallet", "bank"],
  income: ["cash", "instapay", "wallet", "bank"],
  expense: ["cash", "instapay", "wallet", "bank"],
};
const BUCKET_TITLE: Record<DocKind, string> = {
  sale: "الأموال الذي دخلت الفرع من العملاء في الفترة — حسب مكان استلامها (تشمل تحصيل مديونيات قديمة ومقدمات، غير فقط الفواتير المعروضة)",
  purchase: "الأموال الذي خرجت من الفرع للموردين في الفترة — حسب المكان الذي تم دفعها منه (تشمل سداد مديونيات قديمة ومقدمات)",
  sale_return: "رد قيمة المردودات — حسب المكان الذي خرجت منه الأموال",
  purchase_return: "استرداد قيمة مردودات الشراء — حسب المكان الذي دخلت فيه الأموال",
  income: "حركة سندات القبض — إلى أين دخلت الأموال بالتحديد (نقد أم إنستاباي أم محفظة أم بنك)",
  expense: "حركة سندات الصرف — من أين خرجت الأموال بالتحديد (نقد أم إنستاباي أم محفظة أم بنك)",
};
const BUCKET_VERB: Record<DocKind, string> = {
  sale: "دخل من العملاء", purchase: "تم دفع للموردين", sale_return: "تم رد للعملاء", purchase_return: "عاد من الموردين", income: "قُبض", expense: "تم صرف",
};

interface Props { kind: DocKind; metrics: DocMetrics | null; loading: boolean; selected: DocCardKey | null; onSelect: (k: DocCardKey | null) => void; view?: "active" | "cancelled" }

const moneyIn = (m: DocMetrics | null) => m ? (m.byBucket.cash ?? 0) + (m.byBucket.instapay ?? 0) + (m.byBucket.wallet ?? 0) + (m.byBucket.bank ?? 0) : 0;

/** Click-to-filter accounting cards whose meaning adapts to the document type. Cancelled documents have their own tab. */
export function UnifiedDocumentMetrics({ kind, metrics, loading, selected, onSelect, view = "active" }: Props) {
  const source = SOURCE[kind];
  const sel = (key: string, filterable = true) => filterable ? { active: selected === key, onClick: () => onSelect(selected === key ? null : key) } : {};
  const buckets = BUCKETS_FOR[kind];
  const verb = BUCKET_VERB[kind];

  if (view === "cancelled") {
    return (
      <div className={`grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
        <MetricCardWithHint label="قيمة المستندات الملغاة" value={metrics?.values.cancelled ?? 0} icon={<XCircle />} tone="destructive"
          footer={<span className="tabular-nums">{(metrics?.counts.cancelled ?? 0).toLocaleString("en-US")} مستند ملغي</span>}
          metricHint={{ meaning: "المستندات الملغاة فقط. عُكس أثرها على المخزون والخزينة والحسابات بالكامل وقت الإلغاء، ولا تدخل في أي رقم بعد ذلك في النظام.", source, formula: "Σ قيمة المستند حيث الحالة = ملغي" }} />
      </div>
    );
  }

  const top = TOP[kind];
  const extra: CardDef | null = kind === "sale"
    ? { key: "__moneyIn", label: "إجمالي الأموال الذي دخلت من العملاء", icon: <Wallet />, tone: "success", filterable: false, value: moneyIn,
        meaning: "كل الأموال التي دخلت الفرع فعلاً من العملاء في الفترة (نقدي + بنكي + محفظة + إنستاباي)، سواء عن فواتير الفترة أو تحصيل مديونية قديمة أو مقدَّم. لذلك قد تكون أكبر من «المحصّل من هذه الفواتير».",
        formula: "Σ (أموال داخلة − أموال مردودة) من الدفتر الموحد لحساب العملاء، في الفرع والفترة" }
    : kind === "purchase"
    ? { key: "__moneyOut", label: "إجمالي الأموال الذي تم دفعها للموردين", icon: <Wallet />, tone: "destructive", filterable: false, value: moneyIn,
        meaning: "كل الأموال الذي خرجت من الفرع للموردين في الفترة، سواء على فواتير الفترة أو سداد مديونية قديمة أو مقدم.",
        formula: "Σ (أموال خارجة − أموال مستردة) من الدفتر الموحد لحساب الموردين، في الفرع والفترة" }
    : null;
  const settled = kind === "sale" || kind === "purchase";
  const cards = extra && !settled ? [...top, extra] : top;
  return (
    <div className={`space-y-3 mb-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
      <div className={`grid grid-cols-2 gap-3 ${cards.length >= 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
        {cards.map((c) => {
          const sp = c.split ? metrics?.split?.[c.split] : undefined;
          const value = sp ? sp.total : c.value ? (metrics ? c.value(metrics) : 0) : (metrics?.values[c.key] ?? 0);
          const count = sp ? sp.count : metrics?.counts[c.key];
          const countLine = c.countWord && count !== undefined ? <span className="tabular-nums">{count.toLocaleString("en-US")} {c.countWord}</span> : undefined;
          return (
            <MetricCardWithHint key={c.key} label={c.label} value={value} icon={c.icon} tone={c.tone} {...sel(c.key, c.filterable !== false)}
              footer={c.split ? <SplitLines kind={kind} split={sp} side={c.split} countLine={countLine} /> : countLine}
              metricHint={{ meaning: c.meaning, source, formula: c.formula }} />
          );
        })}
      </div>
      {buckets.length > 0 && <div className="text-xs font-semibold text-muted-foreground pt-1">{BUCKET_TITLE[kind]}</div>}
      {buckets.length > 0 && <div className={`grid grid-cols-2 gap-3 ${buckets.length === 5 ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}>
        {BUCKET_DEFS.filter((b) => buckets.includes(b.key)).map((b) => (
          <MetricCardWithHint key={b.key} label={b.key === "other" ? b.label : `${verb} ${b.label}`} value={metrics?.byBucket[b.key] ?? 0} icon={b.icon} tone={b.key === "other" ? "warning" : "success"}
            {...sel(b.key, kind !== "purchase" && kind !== "sale")}
            metricHint={{
              meaning: `${verb} عن طريق «${b.label}». المكان: ${b.where}.`,
              source,
              formula: `Σ مبالغ «${b.label}» للمستندات النشطة`,
            }} />
        ))}
      </div>}
    </div>
  );
}

const SPLIT_METHODS: { key: CollectionBucket; label: string; sale?: string; purchase?: string }[] = [
  { key: "cash", label: "نقدي" }, { key: "instapay", label: "انستاباي" }, { key: "wallet", label: "محفظة" },
  { key: "bank", label: "تحويل بنكي" },
];

/** Under «نقدي» / «آجل»: how the money of those documents came, and (آجل) what is still open. */
function SplitLines({ kind, split, side, countLine }: { kind: DocKind; split?: import("@/hooks/useDocumentMetrics").PaySplit; side: "cash" | "credit"; countLine?: ReactNode }) {
  const fmt = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  // owner 2026-11-14 «الغي التوزيع»: «آجل» shows its count and total only (what is owed is the accounts' balance);
  // «نقدي» shows how it was paid
  const rows = side === "credit" ? [] : SPLIT_METHODS;
  return (
    <div className="space-y-1">
      {countLine}
      <div className={`space-y-0.5 ${rows.length ? "mt-1 border-t border-border/60 pt-1" : ""}`}>
        {rows.map((m) => (
          <div key={m.key} className="flex justify-between gap-2"><span>{(kind === "purchase" ? m.purchase : m.sale) ?? m.label}</span><span className="tabular-nums font-semibold text-foreground">{fmt(split?.byBucket[m.key] ?? 0)}</span></div>
        ))}
        {(split?.after ?? 0) > 0.01 && (
          <div className="flex justify-between gap-2 text-[11px]" title="تم دفع على هذه الفواتير بعد آخر يوم في الفترة — غير داخل في الأرقام الذي فوق">
            <span>تم دفع بعد الفترة</span>
            <span className="tabular-nums font-semibold text-info">{fmt(split?.after ?? 0)}</span>
          </div>
        )}
      </div>
    </div>
  );
}
