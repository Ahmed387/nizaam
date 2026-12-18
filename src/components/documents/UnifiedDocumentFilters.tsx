import { useEffect, useMemo, useRef, useState, type ReactNode, type InputHTMLAttributes, type FormEvent } from "react";
import { getDisplaySettings, useDisplaySettings } from "@/lib/displaySettings";
import { Search, X, Calendar as CalendarIcon, ChevronDown, FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { exportShownExcel, exportShownPdf } from "@/lib/tableExport";
import { filterChips, filterCount } from "@/lib/filterSummary";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PERIOD_PRESETS, periodRange, presetOf, type PeriodKey } from "@/lib/periodPresets";
import { cn } from "@/lib/utils";

export type DocumentFilters = {
  q: string; from: string; to: string; status: string; amountMin: string; amountMax: string; payment: string;
  categoryId: string; fromBranch: string; toBranch: string; partyId: string; recipient: string; notes: string;
  /** sale / purchase: «التصنيف» نقدي (cash) / آجل (credit) and «حالة السداد» (paid / partial / unpaid) */
  settleClass: string; payState: string;
};
export const EMPTY_DOCUMENT_FILTERS: DocumentFilters = { q: "", from: "", to: "", status: "", amountMin: "", amountMax: "", payment: "", categoryId: "", fromBranch: "", toBranch: "", partyId: "", recipient: "", notes: "", settleClass: "", payState: "" };

export interface Opt { value: string; label: string }

export type DraftSlot = (draft: DocumentFilters, set: (patch: Partial<DocumentFilters>) => void) => ReactNode;
type SlotContent = ReactNode | DraftSlot;

interface Props {
  title: string;
  shown: { from: number; to: number; total: number };
  /** the APPLIED filters; typing changes a draft that reaches `onChange` only on 🔍 / Enter (owner 2026-11-18) */
  value: DocumentFilters;
  onChange: (next: DocumentFilters) => void;
  onReset: () => void;
  hasAnyFilter: boolean;
  /** what a row is called in the count line («مستند», «حركة») */
  noun?: string;
  showSearch?: boolean;
  showDate?: boolean;
  showAmount?: boolean;
  /** «بحث الملاحظات» */
  showNotes?: boolean;
  /** «المستلم / البائع»: the users who make documents (value = the name written on the document) */
  recipientOptions?: Opt[];
  recipientLabel?: string;
  searchLabel?: string;
  searchPlaceholder?: string;
  searchInputProps?: Pick<InputHTMLAttributes<HTMLInputElement>, "onFocus" | "onBlur">;
  onSearchTyped?: () => void;
  /** every draft change (e.g. autocomplete under the search box) */
  onDraftChange?: (draft: DocumentFilters) => void;
  /** Rendered under the search box (e.g. autocomplete). */
  searchAddon?: ReactNode;
  statusOptions?: Opt[];
  paymentOptions?: Opt[];
  classOptions?: Opt[];
  payStateOptions?: Opt[];
  /** Screen-specific field after «التصنيف» (e.g. «نوع السند»): a function gets the draft, so it waits for «بحث» too */
  customField?: SlotContent;
  /** Any further screen-specific fields (party, branches...), same rule */
  extraFields?: SlotContent;
  footer?: ReactNode;
  /**
   * «تصدير Excel / PDF» in the open filter (owner 2026-12-02, every filter of the system). A screen that holds the whole
   * filtered list passes its own exporters; without them the filter exports the table below it as shown. `false` = none.
   */
  exports?: false | { excel?: false | (() => unknown); pdf?: false | (() => unknown); busy?: boolean };
}

const Field = ({ label, children, className }: { label: string; children: ReactNode; className?: string }) => (
  <div className={cn("space-y-1.5 min-w-0", className)}>
    <Label>{label}</Label>
    {children}
  </div>
);

function OptSelect({ value, options, onChange, ariaLabel }: { value: string; options: Opt[]; onChange: (v: string) => void; ariaLabel?: string }) {
  return (
    <Select value={value || "__all__"} onValueChange={(v) => onChange(v === "__all__" ? "" : v)}>
      <SelectTrigger className="h-10 bg-background" aria-label={ariaLabel}><SelectValue placeholder="الكل" /></SelectTrigger>
      <SelectContent>
        <SelectItem value="__all__">الكل</SelectItem>
        {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

const sameFilters = (a: DocumentFilters, b: DocumentFilters) => JSON.stringify(a) === JSON.stringify(b);
/** «بحث تلقائي»: the wait after the last key before the filter applies itself */
export const AUTO_SEARCH_MS = 400;

/**
 * The ONE search + filter panel of every document / money screen (owner 2026-11-18 «الشكل موحد»): search, من / إلى with a
 * period list (week from Saturday), التصنيف, طريقة الدفع / الوعاء, المبلغ من / إلى, المستلم / البائع (users), بحث الملاحظات,
 * then the screen's own fields. Typed values are a draft until «بحث» or Enter; «مسح الفلتر» clears everything.
 */
export function UnifiedDocumentFilters(p: Props) {
  const [draft, setDraft] = useState<DocumentFilters>(p.value);
  // the applied filters changed from outside (column arrows, a card, «مسح»): the draft follows
  const valueKey = JSON.stringify(p.value);
  useEffect(() => { setDraft(p.value); }, [valueKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch: Partial<DocumentFilters>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    p.onDraftChange?.(next);
  };
  const dirty = !sameFilters(draft, p.value);
  const apply = (e?: FormEvent) => { e?.preventDefault(); p.onChange(draft); };
  // «بحث تلقائي» (settings ← «البحث والعرض», owner 2026-12-19): the draft is applied by itself, a moment after the last
  // key / choice, so typing a word asks once
  const auto = useDisplaySettings().autoSearch;
  const draftKey = JSON.stringify(draft);
  useEffect(() => {
    if (!auto || !dirty) return;
    const t = setTimeout(() => p.onChange(draft), AUTO_SEARCH_MS);
    return () => clearTimeout(t);
  }, [auto, draftKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const preset = presetOf(draft.from, draft.to);
  const recipientOpts = useMemo(() => {
    const o = p.recipientOptions ?? [];
    // a value typed before (old free text) stays choosable
    return draft.recipient && !o.some((x) => x.value === draft.recipient) ? [{ value: draft.recipient, label: draft.recipient }, ...o] : o;
  }, [p.recipientOptions, draft.recipient]);
  const noun = p.noun ?? "مستند";
  const formRef = useRef<HTMLFormElement>(null);
  const [exporting, setExporting] = useState(false);
  const ex = p.exports === false ? null : (p.exports ?? {});
  const runExport = async (kind: "excel" | "pdf") => {
    const own = (kind === "excel" ? ex?.excel : ex?.pdf) || undefined;
    setExporting(true);
    try {
      if (own) await own();
      else if (!formRef.current || !(kind === "excel" ? exportShownExcel : exportShownPdf)(formRef.current, p.title)) toast.error("لا توجد صفوف ظاهرة للتصدير");
    } catch (e: any) { toast.error(e?.message ?? "تعذر التصدير"); }
    finally { setExporting(false); }
  };
  // owner 2026-11-30: closed at first — a search pill like Google's + an arrow that opens the SAME full filter below
  // closed or open at first: settings ← «البحث والعرض» (owner 2026-12-10)
  const [open, setOpen] = useState(() => getDisplaySettings().filtersOpen);
  const chips = filterChips(p.value, p);
  const count = filterCount(p.value);
  const searchOn = p.showSearch !== false;

  return (
    <form ref={formRef} className={cn("mb-4", open && "card-elevated p-4 md:p-5 space-y-4")} onSubmit={apply} role="search" data-unified-filters data-open={open ? "" : undefined}>
      {!open && <div className="flex items-center gap-2" data-uf-bar>
        <div className="relative flex-1 min-w-0">
          <div className="flex h-11 items-center gap-2 rounded-full border border-border bg-card px-4 shadow-sm transition focus-within:ring-2 focus-within:ring-primary/40 hover:shadow">
            <Search className="w-4 h-4 shrink-0 text-muted-foreground" />
            {searchOn ? (
              <input value={draft.q} onChange={(e) => { set({ q: e.target.value }); p.onSearchTyped?.(); }} {...p.searchInputProps}
                placeholder={p.searchPlaceholder ?? "ابحث برقم المستند، اسم العميل/المورد، التليفون..."} aria-label={`بحث في ${p.title}`}
                data-testid="uf-pill-search" className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
            ) : (
              <button type="button" onClick={() => setOpen(true)} className="h-full flex-1 text-start text-sm text-muted-foreground">فلاتر {p.title}</button>
            )}
            {chips.length > 0 && (
              <button type="button" onClick={() => setOpen(true)} title={chips.join(" · ")} data-testid="uf-chips"
                className="hidden sm:block max-w-[45%] truncate rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">{chips.join(" · ")}</button>
            )}
            <span className="hidden md:inline shrink-0 text-xs text-muted-foreground tabular-nums">{p.shown.total.toLocaleString("en-US")} {noun}</span>
            <Button type="submit" size="sm" className={cn("h-8 shrink-0 gap-1 rounded-full px-3", dirty && !auto && "ring-2 ring-primary/40 animate-pulse")}
              title={dirty && !auto ? "توجد تغييرات لم تُطبَّق بعد — اضغط بحث" : "بحث"} aria-label="بحث"><Search className="w-3.5 h-3.5" /> بحث</Button>
          </div>
          {!open && p.searchAddon}
        </div>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={open ? "أغلق الفلتر" : "افتح الفلتر"}
          title={open ? "أغلق الفلتر" : count ? `افتح الفلتر — ${count} فلتر نشط` : "افتح الفلتر"} data-testid="uf-toggle"
          className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border bg-card shadow-sm hover:bg-muted">
          <ChevronDown className={cn("w-5 h-5 transition-transform", open && "rotate-180")} />
          {count > 0 && <span className="absolute -top-1 -start-1 min-w-[18px] rounded-full bg-primary px-1 text-[11px] font-bold leading-[18px] text-primary-foreground tabular-nums" data-testid="uf-count">{count}</span>}
        </button>
      </div>}
      {open && <>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-8 h-8 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0"><Search className="w-4 h-4" /></span>
          <h3 className="font-extrabold text-foreground">فلاتر {p.title}</h3>
          <span className="rounded-full border border-border bg-surface-2 px-3 py-0.5 text-xs font-semibold text-muted-foreground tabular-nums whitespace-nowrap">
            يعرض {p.shown.total ? `${p.shown.from.toLocaleString("en-US")}–${p.shown.to.toLocaleString("en-US")}` : 0} من أصل {p.shown.total.toLocaleString("en-US")} {noun}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {p.showDate !== false && (
            <Select value={preset ?? "__custom__"} onValueChange={(k) => { if (k !== "__custom__") set(periodRange(k as PeriodKey)); }}>
              <SelectTrigger className="h-9 w-44 rounded-full bg-background" aria-label="الفترة">
                <CalendarIcon className="w-3.5 h-3.5 text-muted-foreground" />
                <SelectValue placeholder="اختر الفترة" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__custom__" disabled>{draft.from || draft.to ? "فترة مخصوصة" : "اختر الفترة"}</SelectItem>
                {PERIOD_PRESETS.map((x) => <SelectItem key={x.key} value={x.key}>{x.label}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <Button type="submit" size="sm" className={cn("h-9 gap-1.5 rounded-full px-4", dirty && !auto && "ring-2 ring-primary/40 animate-pulse")}
            title={dirty && !auto ? "توجد تغييرات لم تُطبَّق بعد — اضغط بحث" : "بحث"}>
            <Search className="w-4 h-4" /> بحث
          </Button>
          <Button type="button" variant="outline" size="sm" className="h-9 gap-1.5 rounded-full px-4"
            onClick={() => { setDraft(EMPTY_DOCUMENT_FILTERS); p.onReset(); }}
            disabled={!p.hasAnyFilter && !dirty} title="مسح الفلتر" aria-label="مسح الفلتر">
            <X className="w-4 h-4" /> مسح الفلتر
          </Button>
          {ex && (ex.excel !== false || ex.pdf !== false) && <>
            <span className="hidden sm:block h-6 w-px bg-border" aria-hidden="true" />
            {ex.excel !== false && <Button type="button" variant="outline" size="sm" disabled={exporting || ex.busy} onClick={() => runExport("excel")} data-testid="uf-export-excel"
              title={ex.excel ? "تصدير نتيجة الفلتر كلها Excel" : "تصدير الصفوف الظاهرة Excel"}
              className="h-9 gap-1.5 rounded-full px-4 border-success/50 bg-success/10 text-success hover:bg-success/20">
              {exporting || ex.busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4" />} Excel
            </Button>}
            {ex.pdf !== false && <Button type="button" variant="outline" size="sm" disabled={exporting || ex.busy} onClick={() => runExport("pdf")} data-testid="uf-export-pdf"
              title={ex.pdf ? "تصدير نتيجة الفلتر كلها PDF" : "تصدير الصفوف الظاهرة PDF"}
              className="h-9 gap-1.5 rounded-full px-4 border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20">
              {exporting || ex.busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />} PDF
            </Button>}
          </>}
          <button type="button" onClick={() => setOpen(false)} aria-expanded={true} aria-label="أغلق الفلتر" title="أغلق الفلتر" data-testid="uf-toggle"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-border bg-card hover:bg-muted">
            <ChevronDown className="w-5 h-5 rotate-180" />
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
        {p.showSearch !== false && (
          <Field label={p.searchLabel ?? "بحث شامل (رقم المستند، اسم العميل/المورد، التليفون)"} className="md:col-span-2 relative">
            <div className="relative">
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
              <Input value={draft.q} onChange={(e) => { set({ q: e.target.value }); p.onSearchTyped?.(); }} {...p.searchInputProps}
                placeholder={p.searchPlaceholder ?? "رقم المستند، اسم العميل/المورد، تليفون..."} className="h-10 pr-9 bg-background" />
            </div>
            {open && p.searchAddon}
          </Field>
        )}
        {p.showDate !== false && (
          <>
            <Field label="من تاريخ"><Input type="date" value={draft.from} onChange={(e) => set({ from: e.target.value })} className="h-10 bg-background" /></Field>
            <Field label="إلى تاريخ"><Input type="date" value={draft.to} onChange={(e) => set({ to: e.target.value })} className="h-10 bg-background" /></Field>
          </>
        )}

        {p.statusOptions && p.statusOptions.length > 0 && (
          <Field label="الحالة"><OptSelect value={draft.status} options={p.statusOptions} onChange={(s) => set({ status: s })} ariaLabel="الحالة" /></Field>
        )}
        {p.classOptions && p.classOptions.length > 0 && (
          <Field label="التصنيف"><OptSelect value={draft.settleClass} options={p.classOptions} onChange={(s) => set({ settleClass: s })} ariaLabel="التصنيف" /></Field>
        )}
        {p.payStateOptions && p.payStateOptions.length > 0 && (
          <Field label="حالة السداد"><OptSelect value={draft.payState} options={p.payStateOptions} onChange={(s) => set({ payState: s })} ariaLabel="حالة السداد" /></Field>
        )}
        {typeof p.customField === "function" ? p.customField(draft, set) : p.customField}
        {p.paymentOptions && p.paymentOptions.length > 0 && (
          <Field label="طريقة الدفع / الوعاء"><OptSelect value={draft.payment} options={p.paymentOptions} onChange={(s) => set({ payment: s })} ariaLabel="طريقة الدفع / الوعاء" /></Field>
        )}
        {p.showAmount && (
          <Field label="المبلغ من / إلى">
            <div className="flex h-10 items-center rounded-md border border-input bg-background focus-within:ring-2 focus-within:ring-ring">
              <Input type="number" min="0" value={draft.amountMin} onChange={(e) => set({ amountMin: e.target.value })} placeholder="من" aria-label="المبلغ من"
                className="h-full border-0 bg-transparent focus-visible:ring-0 focus-visible:ring-offset-0 text-center" />
              <span className="px-1 text-xs text-muted-foreground">—</span>
              <Input type="number" min="0" value={draft.amountMax} onChange={(e) => set({ amountMax: e.target.value })} placeholder="إلى" aria-label="المبلغ إلى"
                className="h-full border-0 bg-transparent focus-visible:ring-0 focus-visible:ring-offset-0 text-center" />
            </div>
          </Field>
        )}
        {p.recipientOptions && (
          <Field label={p.recipientLabel ?? "المستلم / البائع"}>
            <OptSelect value={draft.recipient} options={recipientOpts} onChange={(s) => set({ recipient: s })} ariaLabel={p.recipientLabel ?? "المستلم / البائع"} />
          </Field>
        )}
        {p.showNotes && (
          <Field label="بحث الملاحظات">
            <Input value={draft.notes} onChange={(e) => set({ notes: e.target.value })} className="h-10 bg-background" placeholder="نص في الملاحظات" />
          </Field>
        )}
        {typeof p.extraFields === "function" ? p.extraFields(draft, set) : p.extraFields}
      </div>
      {p.footer}
      </>}
    </form>
  );
}

UnifiedDocumentFilters.Field = Field;
UnifiedDocumentFilters.Select = OptSelect;
