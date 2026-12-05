// Settings → «شكل الفاتورة والطباعة» (owner 2026-12-05 «اظبط كل حاجة بالفاتورة بنفسي من السيستم … اشيل أو اضيف حاجة (اللوجو،
// وسطر الشكر، والكود الـ QR وغيره) … وسطر آخر الفاتورة (الشكر وسياسة الاسترجاع) والخط و اية اللي يظهر واية اللي ميظهرش»):
// one switch per part for each paper (A4 / ورق الكاشير 80 مم), the footer texts, the font and its size, and a live
// preview of the paper that changes before anything is saved. Saved as the company setting `invoice_layout`.
import { useEffect, useMemo, useState } from "react";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { toast } from "sonner";
import { Loader2, RotateCcw, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { saveCompanySetting } from "@/lib/companySettings";
import { logAudit } from "@/lib/roles";
import {
  FONTS, PARTS, PART_GROUPS, SIZES, defaultLayout, layoutToSave, type FontKey, type InvoiceLayout, type Paper, type SizeKey,
} from "@/lib/invoiceLayout";
import { InvoicePaperA4 } from "@/components/invoice/InvoicePrintA4";
import { THERMAL_RECEIPT_CSS, ThermalReceiptPrint, invalidateReceiptSettings, useInvoiceLayout } from "@/components/ThermalReceiptPrint";

const SAMPLE_ITEMS = [
  { name: "غسالة فول أوتوماتيك 10 ك", variant: "أبيض", code: "1613", pack: null, qty: 1, unit_price: 18500, discount: 500, total: 18000 },
  { name: "مروحة ستاند 18 بوصة", variant: null, code: "1478", pack: "1 كرتونة", qty: 3, unit_price: 1450, discount: 0, total: 4350 },
];

export function InvoiceLayoutSettings() {
  const { user, profile, tenant } = useAuth();
  const { layout: saved, company, ready } = useInvoiceLayout();
  const [draft, setDraft] = useState<InvoiceLayout | null>(null);
  const [paper, setPaper] = useState<Paper>("a4");
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (ready && !draft) setDraft(saved); }, [ready, saved, draft]);
  const L = draft ?? saved;
  const changed = useMemo(() => JSON.stringify(layoutToSave(L)) !== JSON.stringify(layoutToSave(saved)), [L, saved]);
  // owner 2026-12-05: leaving with the layout changed and not saved asks first
  useUnsavedChanges(changed && !!draft, "شكل الفاتورة اتغيّر ولم يُحفظ — إذا غادرت الصفحة سيضيع.");

  const setShow = (key: (typeof PARTS)[number]["key"], v: boolean) =>
    setDraft({ ...L, [paper]: { ...L[paper], show: { ...L[paper].show, [key]: v } } });
  const setPaperField = (f: "font" | "size", v: string) => setDraft({ ...L, [paper]: { ...L[paper], [f]: v } });

  const save = async () => {
    setSaving(true);
    try {
      const value = layoutToSave(L);
      await saveCompanySetting("invoice_layout", value, user?.id);
      await logAudit({ userId: user!.id, userName: profile?.name ?? "", action: "UPDATE", entity: "settings", entityId: "invoice_layout", details: value });
      invalidateReceiptSettings();
      setDraft(value);
      toast.success("تم حفظ شكل الفاتورة — يظهر في كل الفواتير الجديدة والقديمة");
    } catch (e: any) {
      toast.error(e?.message ?? "تعذر الحفظ");
    } finally { setSaving(false); }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] items-start" data-testid="invoice-layout-settings">
      <div className="card-elevated p-4 space-y-4">
        <div className="flex gap-2" role="tablist" aria-label="الورق">
          {(["a4", "receipt"] as Paper[]).map((p) => (
            <Button key={p} type="button" role="tab" aria-selected={paper === p} variant={paper === p ? "default" : "outline"} size="sm"
              onClick={() => setPaper(p)} data-testid={`paper-${p}`}>
              {p === "a4" ? "ورق A4" : "إيصال حراري 80 مم"}
            </Button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">لكل ورق إعداداته المستقلة. الشعار واسم الشركة والهاتف تُكتب من «بيانات الشركة».</p>

        {PART_GROUPS.map((g) => (
          <div key={g.key} className="space-y-1.5">
            <div className="text-sm font-bold">{g.label}</div>
            {PARTS.filter((p) => p.group === g.key && !(paper === "receipt" && p.key === "discount_col")).map((p) => (
              <label key={p.key} className="flex items-center justify-between rounded-md bg-surface-2 px-3 py-1.5 text-sm cursor-pointer">
                <span>{p.label}</span>
                <Switch checked={L[paper].show[p.key]} onCheckedChange={(v) => setShow(p.key, v)} data-testid={`show-${p.key}`} aria-label={p.label} />
              </label>
            ))}
          </div>
        ))}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>الخط</Label>
            <Select value={L[paper].font} onValueChange={(v) => setPaperField("font", v as FontKey)}>
              <SelectTrigger className="mt-1.5" data-testid="layout-font"><SelectValue /></SelectTrigger>
              <SelectContent>{FONTS.map((f) => <SelectItem key={f.key} value={f.key}>{f.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div>
            <Label>حجم الخط</Label>
            <Select value={L[paper].size} onValueChange={(v) => setPaperField("size", v as SizeKey)}>
              <SelectTrigger className="mt-1.5" data-testid="layout-size"><SelectValue /></SelectTrigger>
              <SelectContent>{SIZES.map((s) => <SelectItem key={s.key} value={s.key}>{s.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </div>

        <div className="space-y-3 pt-2 border-t border-border">
          <div className="text-sm font-bold">نصوص آخر الفاتورة (للورقين)</div>
          <div>
            <Label>سطر الشكر</Label>
            <Input className="mt-1.5" value={L.thanks_text} maxLength={200} onChange={(e) => setDraft({ ...L, thanks_text: e.target.value })} data-testid="text-thanks" />
          </div>
          <div>
            <Label>سياسة الاسترجاع</Label>
            <Textarea rows={2} className="mt-1.5" value={L.return_policy_text} maxLength={400} placeholder="الاسترجاع خلال 14 يوم بالفاتورة"
              onChange={(e) => setDraft({ ...L, return_policy_text: e.target.value })} data-testid="text-policy" />
          </div>
          <div>
            <Label>سطر إضافي</Label>
            <Textarea rows={2} className="mt-1.5" value={L.extra_text} maxLength={400} placeholder="مثال: الضمان من الوكيل"
              onChange={(e) => setDraft({ ...L, extra_text: e.target.value })} data-testid="text-extra" />
          </div>
        </div>

        <div className="flex flex-wrap gap-2 pt-2 border-t border-border">
          <Button onClick={save} disabled={saving || !changed} className="gap-2" data-testid="layout-save">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} حفظ
          </Button>
          <Button variant="outline" className="gap-2" onClick={() => setDraft(defaultLayout())} data-testid="layout-reset">
            <RotateCcw className="w-4 h-4" /> استعادة الافتراضي
          </Button>
          {changed && <span className="self-center text-xs text-warning">توجد تعديلات لم تُحفظ بعد</span>}
        </div>
      </div>

      <div className="space-y-2 min-w-0 lg:sticky lg:top-4">
        <div className="text-sm text-muted-foreground">معاينة بأرقام تجريبية — تتغير مع كل تعديل</div>
        {paper === "a4" ? (
          <div className="border border-border rounded-md shadow-sm overflow-x-auto bg-white">
            <InvoicePaperA4 layout={L} company={{ ...company, name: company.name || tenant?.name }} title="فاتورة بيع" number="IN00001"
              day={null} at={new Date()} branchName="الفرع الرئيسي" cashier="البائع" partyName="عميل تجريبي" partyPhone="01000000000"
              status={{ text: "مدفوعة بالكامل", tone: "ok" }} notes="ملاحظة على الفاتورة" items={SAMPLE_ITEMS}
              subtotal={22850} discount={500} total={22350} paid={22350} remaining={0}
              payments={[{ label: "نقدي", amount: 12350 }, { label: "فودافون كاش", amount: 10000 }]}
              previousBalance={0} currentBalance={0} qr={null} />
          </div>
        ) : (
          <div className="flex justify-center rounded-md bg-muted/40 p-4 overflow-x-auto" data-testid="receipt-preview">
            <style>{`[data-testid="receipt-preview"] #invoice-print-area { box-shadow: 0 0 0 1px rgba(0,0,0,.12); padding: 3mm !important; }`}{THERMAL_RECEIPT_CSS}</style>
            <ThermalReceiptPrint layout={L} kind="sale" invoiceNumber="IN00001" createdAt={new Date()} paymentType="cash" cashier="البائع"
              partyName="عميل تجريبي" partyPhone="01000000000" notes="ملاحظة على الفاتورة"
              items={SAMPLE_ITEMS.map((i) => ({ name: i.name, code: i.code, pack: i.pack, qty: i.qty, unit_price: i.unit_price, total: i.total }))}
              subtotal={22350} total={22350} paid={22350} previousBalance={0} currentBalance={0} paymentMethodLabel="نقدي + فودافون كاش" />
          </div>
        )}
        <p className="text-xs text-muted-foreground">يظهر رمز QR فقط في الفواتير المُرسلة إلى منظومة الضرائب.</p>
      </div>
    </div>
  );
}
