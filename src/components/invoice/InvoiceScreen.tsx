// Shared pieces of the four «create» screens (owner design PDF 2026-12-04): coloured type tabs, the two-column layout
// (party / lines / notes on the right, a fixed summary + payment column on the left), numbered summary sections, the
// keyboard-friendly number boxes of a line and the save buttons. Rules (types, colours, vessels, remainder) live in
// src/lib/invoiceScreen.ts.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Check, ChevronDown, FileDown, FileSpreadsheet, FilePlus2, Keyboard, Loader2, Pencil, Plus, Printer, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { formatEGP } from "@/lib/format";
import { FieldTitle } from "@/components/forms/Field";
import { DOC_TYPES, TONE, docTypePath, payStatus, splitVessels, type DocTypeKey, type Tone, type VesselOption } from "@/lib/invoiceScreen";

const cn = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/**
 * Saving while a line box is still being typed in (owner 2026-12-12 «كل حاجة شغالة»): a line box keeps its own text
 * until Enter / leaving it, so F9 or a click on «حفظ» right after typing saved the OLD number — or the click was lost,
 * because committing the box on mousedown grew the «قبل ← بعد» list and moved the button away. Leave the box (its
 * number is committed on blur), then run `fn` once React applied it — `fn` must read the newest handler (a ref).
 */
export function afterTyping(fn: () => void) {
  const el = document.activeElement as HTMLElement | null;
  if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) el.blur();
  setTimeout(fn, 0);
}

/** Button props for a save / export action: the press keeps the focus where it is (nothing moves under the pointer),
 *  then `afterTyping` commits the box being typed and calls the NEWEST handler passed in. */
function useSafePress<T extends Record<string, (() => void) | undefined>>(handlers: T) {
  const ref = useRef(handlers);
  ref.current = handlers;
  return (key: keyof T) => ({
    onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault(),
    onClick: () => afterTyping(() => ref.current[key]?.()),
  });
}

/** The four coloured tabs on top + one «اختصارات» button. */
export function DocTypeTabs({ current, branchId, onShortcuts, extra }: {
  current: DocTypeKey; branchId: string; onShortcuts?: () => void; extra?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-1.5 mb-3 overflow-x-auto no-print" data-testid="doc-type-tabs">
      {DOC_TYPES.map((t) => {
        const on = t.key === current;
        return (
          <Link key={t.key} to={docTypePath(t.key, branchId)} aria-current={on ? "page" : undefined}
            className={cn("shrink-0 whitespace-nowrap rounded-md border px-3 py-1.5 text-sm font-semibold transition-colors",
              on ? TONE[t.tone].tab : cn("bg-background border-border hover:bg-muted", TONE[t.tone].text))}>
            <span className="hidden sm:inline">{t.label} | جديد</span>
            <span className="sm:hidden">{t.short}</span>
          </Link>
        );
      })}
      <span className="flex-1" />
      {extra}
      {onShortcuts && (
        <Button type="button" variant="outline" size="sm" onClick={onShortcuts} className="shrink-0 gap-1.5 whitespace-nowrap" title="اختصارات الكيبورد (?)">
          <Keyboard className="w-4 h-4" /> اختصارات
        </Button>
      )}
    </div>
  );
}

/** Right: the work; left: the summary column, sticky on a wide screen. */
export function InvoiceLayout({ main, aside }: { main: ReactNode; aside: ReactNode }) {
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(340px,400px)] items-start pb-24 lg:pb-0">
      <div className="space-y-3 min-w-0">{main}</div>
      <aside className="space-y-3 lg:sticky lg:top-3 lg:max-h-[calc(100vh-1.5rem)] lg:overflow-y-auto" data-testid="invoice-summary">{aside}</aside>
    </div>
  );
}

export function Panel({ children, className, testId }: { children: ReactNode; className?: string; testId?: string }) {
  return <div className={cn("rounded-xl border border-border bg-card p-3", className)} data-testid={testId}>{children}</div>;
}

/** A field title of the document screens = the ONE field title of the system (src/components/forms/Field.tsx). */
export function FieldLabel({ children, hint }: { children: ReactNode; hint?: string }) {
  // «المورد *» → the title + the one red «*» of a required field
  const req = typeof children === "string" && /\s*\*\s*$/.test(children);
  return <FieldTitle hint={hint} required={req}>{req ? (children as string).replace(/\s*\*\s*$/, "") : children}</FieldTitle>;
}

/**
 * The top row of EVERY document screen (sale, purchase, both returns, and their edits — owner 2026-12-12 «عدم تناسق
 * الخانات وترتيبهم»): the party first (wide), then the document's own fields (السبب، تاريخ الوصول…), then the date and
 * time last — one line, same titles, same heights, the hint line under each. The recipient and the notes are at the
 * bottom of the screen on every document.
 */
export function DocHeader({ party, middle = [], date, below, testId }: {
  party: ReactNode; middle?: ReactNode[]; date: ReactNode; below?: ReactNode; testId?: string;
}) {
  const cols = ["minmax(0,2fr)", ...middle.map(() => "minmax(0,1fr)"), "minmax(15rem,1.4fr)"].join(" ");
  return (
    <Panel testId={testId}>
      <div className="grid items-start gap-3 md:[grid-template-columns:var(--doc-cols)]" style={{ ["--doc-cols" as string]: cols }} data-doc-header="">
        <div className="min-w-0">{party}</div>
        {middle.map((m, i) => <div key={i} className="min-w-0">{m}</div>)}
        <div className="min-w-0">{date}</div>
      </div>
      {below && <div className="mt-2">{below}</div>}
    </Panel>
  );
}

/** A numbered block of the summary column: 1 الحساب · 2 الإجمالي · 3 الدفع · 4 الحفظ. */
export function SumSection({ n, title, children, className, hint }: { n: number; title: string; children: ReactNode; className?: string; hint?: ReactNode }) {
  return (
    <section className={cn("rounded-xl border border-border bg-card p-3", className)}>
      <div className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground whitespace-nowrap">
        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-muted text-[11px] font-bold text-foreground">{n}</span>
        {title}{hint}
      </div>
      {children}
    </section>
  );
}

/** label on the right, an optional control in the middle, the value on the left — values on one line. */
export function SumRow({ label, control, value, className, valueClass }: {
  label: ReactNode; control?: ReactNode; value?: ReactNode; className?: string; valueClass?: string;
}) {
  return (
    <div className={cn("grid grid-cols-[1fr_auto_110px] items-center gap-2 py-1 text-sm", className)}>
      <span className="whitespace-nowrap truncate">{label}</span>
      <span className="flex items-center gap-1">{control}</span>
      <span className={cn("text-left tabular-nums whitespace-nowrap", valueClass)}>{value}</span>
    </div>
  );
}

export function TotalBand({ tone, label, value, testId }: { tone: Tone; label: string; value: number; testId?: string }) {
  return (
    <div className={cn("flex items-center justify-between rounded-xl border px-4 py-3", TONE[tone].soft, TONE[tone].border)} data-testid={testId}>
      <span className={cn("text-sm font-semibold whitespace-nowrap", TONE[tone].text)}>
        <span className="me-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-background text-[11px] text-foreground">2</span>
        {label}
      </span>
      <span className={cn("text-2xl font-extrabold tabular-nums", TONE[tone].text)}>{formatEGP(value)}</span>
    </div>
  );
}

/** «ج.م | %» switch. */
export function AmountModeSwitch({ mode, onChange, compact }: { mode: "amount" | "percent"; onChange: (m: "amount" | "percent") => void; compact?: boolean }) {
  return (
    <span className="inline-flex shrink-0 overflow-hidden rounded-md border border-border text-[11px]">
      {(["amount", "percent"] as const).map((m) => (
        <button key={m} type="button" onClick={() => onChange(m)} aria-pressed={mode === m}
          className={cn(compact ? "px-1 py-1" : "px-2 py-1", m === "percent" && "border-r border-border", mode === m ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted")}>
          {m === "amount" ? "ج.م" : "%"}
        </button>
      ))}
    </span>
  );
}

/**
 * A number box of a line for the keyboard flow: typing keeps a local text, Enter / leaving the box commits it.
 * Enter → onEnter (next box), Esc → onEscape (cancel the line being added), ↑ → onUp.
 */
export function LineNumberInput({ value, onCommit, onEnter, onEscape, onUp, min = 0, step = "1", className, dataKey, label, integer }: {
  value: number; onCommit: (v: number) => void | Promise<void>; onEnter?: () => void; onEscape?: () => void; onUp?: () => void;
  min?: number; step?: string; className?: string; dataKey?: Record<string, string>; label: string; integer?: boolean;
}) {
  const [text, setText] = useState(String(value));
  const focused = useRef(false);
  // Enter commits, then the focus moves on and the blur would commit the same number again before the line re-renders
  const sent = useRef<number | null>(null);
  useEffect(() => { sent.current = null; if (!focused.current) setText(String(value)); }, [value]);
  const commit = async () => {
    const n = integer ? parseInt(text, 10) : parseFloat(text);
    if (!Number.isFinite(n) || n < min) { setText(String(value)); return; }
    if (n === value || n === sent.current) return;
    sent.current = n;
    await onCommit(n);
  };
  return (
    <Input type="number" inputMode="decimal" min={min} step={step} value={text} aria-label={label} {...(dataKey ?? {})}
      className={cn("h-8 text-center tabular-nums px-1", className)}
      onFocus={(e) => { focused.current = true; e.currentTarget.select(); }}
      onBlur={() => { focused.current = false; void commit(); }}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={async (e) => {
        if (e.key === "Enter") { e.preventDefault(); await commit(); onEnter?.(); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setText(String(value)); onEscape?.(); }
        else if (e.key === "ArrowUp" && onUp) { e.preventDefault(); onUp(); }
      }} />
  );
}

/** Section 4: «حفظ الفاتورة F9», «حفظ وجديد F10» and the small row طباعة · Excel · PDF · جديد. */
export function SaveButtons({ tone, busy, disabled, onSave, onSaveNew, onPrint, onExcel, onPdf, onNew, saveLabel = "حفظ الفاتورة" }: {
  tone: Tone; busy?: boolean; disabled?: boolean; saveLabel?: string;
  onSave: () => void; onSaveNew: () => void; onPrint?: () => void; onExcel?: () => void; onPdf?: () => void; onNew?: () => void;
}) {
  const small = "flex-1 gap-1 whitespace-nowrap text-xs h-8 px-1";
  const press = useSafePress({ onSave, onSaveNew, onPrint, onExcel, onPdf, onNew });
  return (
    <SumSection n={4} title="الحفظ">
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" {...press("onSave")} disabled={disabled || busy} className="h-11 whitespace-nowrap font-bold" data-testid="save-invoice">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <>{saveLabel} <span dir="ltr" className="text-xs opacity-80">F9</span></>}
        </Button>
        <Button type="button" {...press("onSaveNew")} disabled={disabled || busy} className={cn("h-11 whitespace-nowrap font-bold", TONE[tone].solid)} data-testid="save-new">
          حفظ وجديد <span dir="ltr" className="text-xs opacity-80">F10</span>
        </Button>
      </div>
      <div className="mt-2 flex gap-1">
        {onPrint && <Button type="button" variant="ghost" className={small} {...press("onPrint")} disabled={disabled || busy} title="يحفظ ويطبع (Ctrl+P)"><Printer className="w-3.5 h-3.5" /> طباعة</Button>}
        {onExcel && <Button type="button" variant="ghost" className={small} {...press("onExcel")}><FileSpreadsheet className="w-3.5 h-3.5" /> Excel</Button>}
        {onPdf && <Button type="button" variant="ghost" className={small} {...press("onPdf")} disabled={disabled || busy} title="يحفظ وينزّل الفاتورة ملف PDF"><FileDown className="w-3.5 h-3.5" /> PDF</Button>}
        {onNew && <Button type="button" variant="ghost" className={small} onClick={onNew}><FilePlus2 className="w-3.5 h-3.5" /> جديد</Button>}
      </div>
    </SumSection>
  );
}

/**
 * The top strip of an EDIT screen, where the new screens have the type tabs (owner 2026-12-12 «التعديل زي عمل فاتورة
 * البيع في كل حاجة»): what is edited, its saved day and total, and what the edit does.
 */
export function EditDocBanner({ title, number, date, savedTotal, note, extra }: {
  title: string; number?: string | null; date?: string | null; savedTotal: number; note: ReactNode; extra?: ReactNode;
}) {
  return (
    <div className="mb-3 rounded-xl border-2 border-warning/40 bg-warning/10 px-4 py-2.5 no-print" data-testid="edit-banner">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h1 className="text-base font-extrabold whitespace-nowrap">
          <Pencil className="me-1 inline h-4 w-4 text-warning" aria-hidden="true" />{title} {number && <bdi dir="ltr">{number}</bdi>}
        </h1>
        {date && <span className="text-sm text-muted-foreground whitespace-nowrap">بتاريخ {date}</span>}
        <span className="text-sm text-muted-foreground whitespace-nowrap">الإجمالي المحفوظ <b className="tabular-nums text-foreground">{formatEGP(savedTotal)}</b></span>
        <span className="flex-1" />
        {extra}
      </div>
      <div className="mt-1 flex items-start gap-1.5 text-xs text-muted-foreground">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" /><span>{note}</span>
      </div>
    </div>
  );
}

/** Who decides an edit, on the banner: the owner (nothing shown), a direct editor (the owner gets a notice) or a request. */
export function EditModeChip({ direct, owner }: { direct: boolean; owner?: boolean }) {
  if (direct && owner) return null;
  return direct
    ? <span className="rounded-full bg-background px-2 py-0.5 text-xs text-muted-foreground whitespace-nowrap" data-testid="edit-mode">تعديل مباشر — يصل المالك إشعار</span>
    : <span className="rounded-full bg-background px-2 py-0.5 text-xs font-semibold text-warning whitespace-nowrap" data-testid="edit-mode">يُرسل للمالك للموافقة</span>;
}

/**
 * Section 4 of an EDIT screen, in place of «حفظ الفاتورة / حفظ وجديد»: «قبل ← بعد» (every change before it is saved),
 * then «حفظ التعديلات F9» — «إرسال طلب التعديل» when it goes to the owner — and «إلغاء».
 */
export function EditSaveSection({ changes, busy, direct, onSave, onCancel, onExcel }: {
  changes: string[]; busy?: boolean; direct: boolean; onSave: () => void; onCancel: () => void; onExcel?: () => void;
}) {
  const press = useSafePress({ onSave, onExcel });
  return (
    <SumSection n={4} title="الحفظ — قبل ← بعد">
      {changes.length === 0 ? (
        <div className="text-xs text-muted-foreground" data-testid="edit-no-changes">لا توجد تغييرات بعد.</div>
      ) : (
        <div className="max-h-56 space-y-1 overflow-y-auto" data-testid="edit-changes">
          {changes.map((line, i) => (
            <div key={i} className="rounded border-r-4 border-primary/50 bg-muted/40 px-2 py-1 text-xs font-semibold leading-relaxed">{line}</div>
          ))}
        </div>
      )}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button type="button" {...press("onSave")} disabled={busy} className="h-11 whitespace-nowrap font-bold" data-testid="save-invoice">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <>{direct ? "حفظ التعديلات" : "إرسال طلب التعديل"} <span dir="ltr" className="text-xs opacity-80">F9</span></>}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy} className="h-11 whitespace-nowrap">إلغاء</Button>
      </div>
      {onExcel && (
        <div className="mt-2 flex gap-1">
          <Button type="button" variant="ghost" className="flex-1 gap-1 whitespace-nowrap text-xs h-8 px-1" {...press("onExcel")}><FileSpreadsheet className="w-3.5 h-3.5" /> Excel</Button>
        </div>
      )}
    </SumSection>
  );
}

/** Phone: the total and «حفظ» stay at the bottom of the screen. */
export function MobileTotalBar({ total, label = "الإجمالي", onSave, busy, disabled }: {
  total: number; label?: string; onSave: () => void; busy?: boolean; disabled?: boolean;
}) {
  const press = useSafePress({ onSave });
  return (
    <div className="lg:hidden fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 backdrop-blur px-4 py-2 flex items-center justify-between no-print">
      <div>
        <div className="text-[11px] text-muted-foreground">{label}</div>
        <div className="text-lg font-extrabold tabular-nums">{formatEGP(total)}</div>
      </div>
      <Button type="button" {...press("onSave")} disabled={disabled || busy} className="h-10 px-6 font-bold">
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "حفظ"}
      </Button>
    </div>
  );
}

export type PayRowView = { method: string; amount: number };

/**
 * Section 3 «الدفع»: fixed «نقدي (الدرج)» and «آجل», the direct vessels, «المزيد» for the rest; one row per vessel
 * (vessel · amount · ✕, its details under it), «+ إضافة وعاء آخر» and «المتبقي».
 */
export function PaymentVessels({ title, options, rows, total, creditActive, creditLabel = "آجل", creditHint, onPick, onCredit,
  onAmount, onRemove, onAddRow, details, rowNote, canCredit = true, maxRows, hint }: {
  title: string; options: VesselOption[]; rows: PayRowView[]; total: number; creditActive: boolean; creditLabel?: string;
  creditHint?: string; canCredit?: boolean; maxRows?: number;
  /** the (i) beside the title (OptionHint) */
  hint?: ReactNode;
  onPick: (method: string) => void; onCredit: () => void; onAmount: (idx: number, v: number) => void; onRemove: (idx: number) => void;
  onAddRow: () => void; details?: (idx: number) => ReactNode; rowNote?: (idx: number) => ReactNode;
}) {
  const { direct, more } = splitVessels(options);
  const used = new Set(rows.map((r) => r.method));
  const labelOf = (m: string) => m === "cash" ? "نقدي (الدرج)" : options.find((o) => o.value === m)?.label ?? m;
  const chip = (on: boolean) => cn("rounded-md border px-2.5 py-1 text-xs whitespace-nowrap transition-colors",
    on ? "bg-primary text-primary-foreground border-primary font-bold" : "bg-background border-border hover:bg-muted");
  const paid = rows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
  const st = payStatus(total, paid);
  const moreOn = more.some((o) => used.has(o.value));
  return (
    <SumSection n={3} title={title} hint={hint}>
      <div className="flex flex-wrap gap-1 mb-2" data-testid="pay-chips">
        <button type="button" className={chip(used.has("cash"))} onClick={() => onPick("cash")}>نقدي (الدرج)</button>
        {canCredit && <button type="button" className={chip(creditActive && rows.length === 0)} onClick={onCredit} title={creditHint}>{creditLabel}</button>}
        {direct.map((o) => <button key={o.value} type="button" className={chip(used.has(o.value))} onClick={() => onPick(o.value)}>{o.label}</button>)}
        {more.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={chip(moreOn)}>المزيد <ChevronDown className="inline w-3 h-3" /></button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {more.map((o) => <DropdownMenuItem key={o.value} onSelect={() => onPick(o.value)}>{o.label}</DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {rows.map((r, idx) => (
        <div key={idx} className="border-t border-border py-1.5" data-testid={`pay-row-${idx}`}>
          <div className="grid grid-cols-[1fr_110px_24px] items-center gap-2">
            <div className="min-w-0">
              <div className="text-sm truncate">{labelOf(r.method)}</div>
              {rowNote?.(idx)}
            </div>
            <Input type="number" min={0} step="0.01" value={r.amount || ""} data-pay-amount={idx} aria-label={`مبلغ ${labelOf(r.method)}`}
              onChange={(e) => onAmount(idx, Math.max(0, parseFloat(e.target.value) || 0))} className="h-8 text-left tabular-nums" />
            <button type="button" onClick={() => onRemove(idx)} className="text-destructive" aria-label="حذف الدفعة"><X className="w-4 h-4" /></button>
          </div>
          {details?.(idx)}
        </div>
      ))}
      {rows.length > 0 && st.state === "credit" && (maxRows == null || rows.length < maxRows) && (
        <button type="button" onClick={onAddRow} className="w-full border-t border-border py-1.5 text-xs text-primary flex items-center gap-1">
          <Plus className="w-3.5 h-3.5" /> إضافة وعاء آخر
        </button>
      )}
      <div data-testid="pay-rest"
        className={cn("mt-1 flex items-center justify-between rounded-md px-2 py-1.5 text-sm",
          st.state === "complete" ? "bg-success/10 text-success" : st.state === "over" ? "bg-destructive/10 text-destructive" : "bg-warning/10 text-warning")}>
        <span>المتبقي</span>
        <span className="font-bold tabular-nums whitespace-nowrap">
          {st.state === "complete" ? <>0 <Check className="inline w-3.5 h-3.5" /> مكتمل</>
            : st.state === "over" ? <>زيادة {formatEGP(-st.rest)}</>
            : <>{formatEGP(st.rest)} — {creditLabel}</>}
        </span>
      </div>
    </SumSection>
  );
}
