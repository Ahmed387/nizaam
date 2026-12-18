import { FieldTitle } from "@/components/forms/Field";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { rpcErrorText } from "@/lib/rpcError";
import { toast } from "sonner";
import { Loader2, Save } from "lucide-react";
import {
  PAGE_LABEL, PERIOD_LABEL, periodRange, saveDisplaySettings, useDisplaySettings,
  type DisplaySettings, type PageKey, type PeriodKey,
} from "@/lib/displaySettings";
import { cairoTodayDay } from "@/lib/cairoDate";
import { formatDate } from "@/lib/format";

const PERIODS = Object.keys(PERIOD_LABEL) as PeriodKey[];
const PAGES = Object.keys(PAGE_LABEL) as PageKey[];
const rangeText = (k: PeriodKey) => {
  const r = periodRange(k, cairoTodayDay());
  return r.from ? (r.from === r.to ? formatDate(r.from) : `${formatDate(r.from)} ← ${formatDate(r.to)}`) : "كل الحركات";
};

/**
 * Settings ← «البحث والعرض» (owner «طبق» 2026-12-10): the period every list opens on (all pages and per page),
 * whether a device remembers the last period chosen on it, and «استبعاد الصفر» by default. Company setting, owner / admin.
 */
export function DisplaySettingsTab() {
  const saved = useDisplaySettings();
  const { user } = useAuth();
  const [s, setS] = useState<DisplaySettings>(saved);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setS(saved); }, [saved]);
  const changed = JSON.stringify(s) !== JSON.stringify(saved);
  const save = async () => {
    setBusy(true);
    try { await saveDisplaySettings(s, user?.id); toast.success("تم حفظ إعدادات البحث والعرض"); }
    catch (e) { toast.error(rpcErrorText(e, "حفظ إعدادات البحث والعرض")); }
    finally { setBusy(false); }
  };
  return (
    <div className="card-elevated p-6 space-y-6 max-w-2xl mx-auto" data-testid="display-settings">
      <div>
        <h3 className="font-bold text-lg">البحث والعرض</h3>
        <p className="text-sm text-muted-foreground">الفترة التي تفتح عليها القوائم أول مرة، لكل المستخدمين في الشركة.</p>
      </div>
      <div className="space-y-2">
        <FieldTitle>الفترة الافتراضية لكل الصفحات</FieldTitle>
        <Select value={s.period} onValueChange={(v) => setS({ ...s, period: v as PeriodKey })}>
          <SelectTrigger data-testid="ds-period"><SelectValue /></SelectTrigger>
          <SelectContent>{PERIODS.map((p) => <SelectItem key={p} value={p}>{PERIOD_LABEL[p]}</SelectItem>)}</SelectContent>
        </Select>
        <div className="text-xs text-muted-foreground" data-testid="ds-period-range">مثال اليوم: {rangeText(s.period)}</div>
      </div>
      <div className="space-y-2">
        <Label>صفحة لها فترة خاصة بها</Label>
        <div className="rounded-lg border divide-y">
          {PAGES.map((p) => (
            <div key={p} className="flex items-center justify-between gap-3 p-2.5">
              <span className="text-sm">{PAGE_LABEL[p]}</span>
              <Select value={s.pages[p] ?? "inherit"} onValueChange={(v) => {
                const pages = { ...s.pages };
                if (v === "inherit") delete pages[p]; else pages[p] = v as PeriodKey;
                setS({ ...s, pages });
              }}>
                <SelectTrigger className="w-64" data-testid={`ds-page-${p}`}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="inherit">مثل كل الصفحات ({PERIOD_LABEL[s.period]})</SelectItem>
                  {PERIODS.map((k) => <SelectItem key={k} value={k}>{PERIOD_LABEL[k]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          ))}
        </div>
      </div>
      <label className="flex items-start justify-between gap-3">
        <span><span className="font-medium text-sm">تذكّر آخر فترة اختارها المستخدم على جهازه</span>
          <span className="block text-xs text-muted-foreground">إذا كانت مقفولة: تفتح الصفحة كل مرة على الفترة الافتراضية.</span></span>
        <Switch checked={s.remember} onCheckedChange={(v) => setS({ ...s, remember: v })} data-testid="ds-remember" />
      </label>
      <label className="flex items-start justify-between gap-3">
        <span><span className="font-medium text-sm">«استبعاد الصفر» مُفعّل افتراضيًا</span>
          <span className="block text-xs text-muted-foreground">قوائم العملاء والموردين والمخزون تخفي الأرصدة والكميات الصفرية ما لم يغيّرها المستخدم.</span></span>
        <Switch checked={s.hideZero} onCheckedChange={(v) => setS({ ...s, hideZero: v })} data-testid="ds-hide-zero" />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <FieldTitle>عدد الصفوف في الصفحة</FieldTitle>
          <Select value={String(s.pageSize)} onValueChange={(v) => setS({ ...s, pageSize: Number(v) as DisplaySettings["pageSize"] })}>
            <SelectTrigger data-testid="ds-page-size"><SelectValue /></SelectTrigger>
            <SelectContent>{[25, 50, 100].map((n) => <SelectItem key={n} value={String(n)}>{n} صف</SelectItem>)}</SelectContent>
          </Select>
          <div className="text-xs text-muted-foreground">الخزينة، المستندات، الحسابات، كشف الحساب، الخزينة الرئيسية.</div>
        </div>
        <div className="space-y-1.5">
          <FieldTitle>مقاس الطباعة الافتراضي</FieldTitle>
          <Select value={s.print} onValueChange={(v) => setS({ ...s, print: v as DisplaySettings["print"] })}>
            <SelectTrigger data-testid="ds-print"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="a4">A4</SelectItem><SelectItem value="thermal">حراري 80 مم</SelectItem></SelectContent>
          </Select>
          <div className="text-xs text-muted-foreground">يظهر أولًا في زر الطباعة و«طباعة الكل».</div>
        </div>
        <div className="space-y-1.5">
          <FieldTitle>الكسور في المبالغ</FieldTitle>
          <Select value={s.decimals} onValueChange={(v) => setS({ ...s, decimals: v as DisplaySettings["decimals"] })}>
            <SelectTrigger data-testid="ds-decimals"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">عند وجودها فقط (1,500 و 1,500.50)</SelectItem>
              <SelectItem value="always">دائمًا رقمان (1,500.00)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <FieldTitle>البحث العام يبدأ من</FieldTitle>
          <Select value={String(s.searchMin)} onValueChange={(v) => setS({ ...s, searchMin: Number(v) as DisplaySettings["searchMin"] })}>
            <SelectTrigger data-testid="ds-search-min"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="1">حرف واحد</SelectItem><SelectItem value="2">حرفين</SelectItem></SelectContent>
          </Select>
        </div>
      </div>
      <label className="flex items-start justify-between gap-3">
        <span><span className="font-medium text-sm">صندوق الفلتر مفتوح عند فتح الصفحة</span>
          <span className="block text-xs text-muted-foreground">إذا كان مقفولًا: يظهر شريط البحث فقط، والفلتر يُفتح بالسهم.</span></span>
        <Switch checked={s.filtersOpen} onCheckedChange={(v) => setS({ ...s, filtersOpen: v })} data-testid="ds-filters-open" />
      </label>
      <label className="flex items-start justify-between gap-3">
        <span><span className="font-medium text-sm">بحث تلقائي</span>
          <span className="block text-xs text-muted-foreground">الفلتر يبحث وحده بعد الكتابة أو الاختيار مباشرة، من غير الضغط على «بحث» — في كل صفحات النظام.</span></span>
        <Switch checked={s.autoSearch} onCheckedChange={(v) => setS({ ...s, autoSearch: v })} data-testid="ds-auto-search" />
      </label>
      <label className="flex items-start justify-between gap-3">
        <span><span className="font-medium text-sm">إظهار اللسان الجانبي «صفحاتي المفضلة»</span>
          <span className="block text-xs text-muted-foreground">الماسكة الصغيرة على حرف الشاشة الأيسر في كل الصفحات. إذا أُخفي: تختفي لكل المستخدمين، والتسويات التي تنتظر قرارك تبقى في صندوق الوارد والإشعارات.</span></span>
        <Switch checked={s.sideTab} onCheckedChange={(v) => setS({ ...s, sideTab: v })} data-testid="ds-side-tab" />
      </label>
      <p className="text-xs text-muted-foreground">بعض الاختيارات (عدد الصفوف، الكسور، البحث) تظهر على الأجهزة الأخرى بعد تحديث الصفحة.</p>
      <div className="flex justify-end">
        <Button onClick={save} disabled={busy || !changed} data-testid="ds-save">
          {busy ? <Loader2 className="w-4 h-4 ml-1 animate-spin" /> : <Save className="w-4 h-4 ml-1" />} حفظ
        </Button>
      </div>
    </div>
  );
}
