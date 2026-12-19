// ONE look for money forms (owner 2026-12-09 «زي اللي في السفر»): the band on top (icon in a circle, title, a line that says
// what happens, small chips), big tidy fields with a hint line under each, a «ما سيحدث» box, then a separator and the big blue
// button on the right with «رجوع» next to it — faded until the form is complete (the missing thing is written beside it).
// Used by «حوالة بين حسابين», «طلب أموال من فرع», «تحويل بين الأوعية», «تسوية الوعاء», «تحويل لفرع آخر».
import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FieldHint, FieldTitle } from "@/components/forms/Field";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatEGP } from "@/lib/format";
import { useReview } from "@/components/review/ReviewBeforeSave";
import type { ReviewSpec } from "@/lib/review";

export type ShellTone = "primary" | "success" | "warning" | "info";
const TONE: Record<ShellTone, { band: string; icon: string }> = {
  primary: { band: "bg-primary/5", icon: "bg-primary/15 text-primary" },
  success: { band: "bg-success/5", icon: "bg-success/15 text-success" },
  warning: { band: "bg-warning/5", icon: "bg-warning/15 text-warning" },
  info: { band: "bg-muted/40", icon: "bg-muted text-foreground" },
};

export type ShellChip = { label: string; value: ReactNode; testId?: string };

export function ShellChips({ items }: { items: ShellChip[] }) {
  if (!items.length) return null;
  return (
    <div className="flex flex-wrap gap-2 mt-3 text-xs" data-testid="shell-chips">
      {items.map((c) => (
        <span key={c.label} className="rounded-full border bg-background px-2.5 py-1" data-testid={c.testId}>{c.label}: <b className="tabular-nums">{c.value}</b></span>
      ))}
    </div>
  );
}

/** the small line under a field — the system's one hint line (src/components/forms/Field.tsx) */
export { FieldHint };

/** a field: label + control + hint — the system's one field title and hint line */
export function ShellField({ label, htmlFor, required, hint, children, className }: {
  label: ReactNode; htmlFor?: string; required?: boolean; hint?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={className}>
      <FieldTitle htmlFor={htmlFor} required={required}>{label}</FieldTitle>
      <div>{children}</div>
      {hint && <FieldHint>{hint}</FieldHint>}
    </section>
  );
}

/** the amount alone, wide and big, «ج.م» beside it */
export function AmountField({ id, label = "المبلغ", value, onChange, testId, hint, required, autoFocus }: {
  id: string; label?: ReactNode; value: string; onChange: (v: string) => void; testId?: string; hint?: ReactNode; required?: boolean; autoFocus?: boolean;
}) {
  const n = Number(value || 0);
  return (
    <ShellField label={label} htmlFor={id} required={required} hint={hint}>
      <div className="relative">
        <Input id={id} type="number" inputMode="decimal" min={0} value={value} onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus}
          className="h-14 text-2xl font-bold tabular-nums pl-14" placeholder="0" data-testid={testId} />
        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">ج.م</span>
      </div>
      {n > 0 && <div className="mt-1 text-xs text-muted-foreground tabular-nums">{formatEGP(n)}</div>}
    </ShellField>
  );
}

/** one line of «ما سيحدث»: before → after */
export function EffectLine({ label, before, after, warn }: { label: ReactNode; before: ReactNode; after?: ReactNode; warn?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-muted-foreground min-w-28">{label}</span>
      <b className="tabular-nums">{before}</b>
      {after !== undefined && <><ArrowLeft className="w-4 h-4 text-muted-foreground" /><b className={`tabular-nums ${warn ? "text-destructive" : "text-primary"}`}>{after}</b></>}
    </div>
  );
}

export function EffectBox({ children, note, testId }: { children: ReactNode; note?: ReactNode; testId?: string }) {
  return (
    <section className="rounded-xl border bg-muted/40 p-4 space-y-2 text-sm" data-testid={testId}>
      <div className="font-semibold text-xs text-muted-foreground">ما سيحدث</div>
      {children}
      {note && <div className="text-[11px] text-muted-foreground pt-1 border-t">{note}</div>}
    </section>
  );
}

export function FormShell({
  open, onOpenChange, icon, tone = "primary", title, subtitle, description, chips = [], top, children,
  primaryLabel, onPrimary, busy, problem, showProblem = true, backLabel = "رجوع", primaryTestId, testId, wide, xwide, footerExtra, blocked, review, reviewBranchId,
}: {
  open: boolean; onOpenChange: (v: boolean) => void; icon: ReactNode; tone?: ShellTone; title: ReactNode; subtitle?: ReactNode;
  description?: ReactNode; chips?: ShellChip[]; top?: ReactNode; children: ReactNode;
  primaryLabel: ReactNode; onPrimary: () => void; busy?: boolean; problem?: string | null; showProblem?: boolean; backLabel?: string;
  primaryTestId?: string; testId?: string; wide?: boolean; /** a window that holds a table (owner 2026-12-12 «كبر النافذة شوي وبالعرض») */ xwide?: boolean; footerExtra?: ReactNode;
  /** the button cannot be pressed at all (e.g. a request is still waiting) */ blocked?: boolean;
  /** «راجع قبل التنفيذ» (owner 2026-12-11): built when the button is pressed on a complete form; null = no page */
  review?: (() => ReviewSpec | null) | { rows: ReviewSpec["rows"]; amount?: ReviewSpec["amount"]; effects?: ReviewSpec["effects"] };
  reviewBranchId?: string | null;
}) {
  const t = TONE[tone];
  const askReview = useReview(reviewBranchId);
  const press = async () => {
    if (!problem && review) {
      // a plain object = the page is built from this window's own title, line under it, chips and description
      const spec = typeof review === "function" ? review() : {
        title: typeof title === "string" ? title : typeof subtitle === "string" ? subtitle : "تأكيد",
        rows: [...(typeof subtitle === "string" && typeof title === "string" ? [{ label: "التفاصيل", value: subtitle }] : []),
          // a chip's number is a count (money chips come already formatted), so it must not reach the page as a number → «ج.م»
          ...chips.map((c) => ({ label: c.label, value: typeof c.value === "number" ? String(c.value) : c.value })), ...review.rows],
        amount: review.amount, effects: review.effects,
        note: typeof description === "string" ? description : undefined,
        confirmLabel: typeof primaryLabel === "string" ? primaryLabel : undefined,
      };
      if (spec && !(await askReview(spec))) return;
    }
    onPrimary();
  };
  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent dir="rtl" data-shell="" className={`${xwide ? "max-w-5xl max-h-[96vh]" : wide ? "max-w-2xl max-h-[92vh]" : "max-w-xl max-h-[92vh]"} w-[calc(100vw-2rem)] p-0 gap-0 overflow-hidden flex flex-col text-right`} data-testid={testId}>
        <DialogHeader className={`px-6 pt-6 pb-4 border-b ${t.band}`}>
          <div className="flex items-start gap-3">
            <div className={`shrink-0 rounded-full p-2.5 ${t.icon}`}>{icon}</div>
            <div className="min-w-0 text-right">
              <DialogTitle className="text-lg">{title}</DialogTitle>
              {subtitle && <div className="text-sm font-semibold text-muted-foreground mt-0.5">{subtitle}</div>}
            </div>
          </div>
          {description && <DialogDescription className="text-xs leading-5 mt-2 text-right">{description}</DialogDescription>}
          {top}
          <ShellChips items={chips} />
        </DialogHeader>
        <div className="px-6 py-5 space-y-5 overflow-y-auto min-w-0">{children}</div>
        <div className="flex flex-wrap items-center gap-2 border-t bg-background px-6 py-3">
          <Button onClick={press} data-primary="" disabled={busy || blocked} className={`h-10 px-6 ${problem ? "opacity-60" : ""}`} data-testid={primaryTestId}>
            {busy ? "جاري الحفظ…" : primaryLabel}
          </Button>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>{backLabel}</Button>
          {footerExtra}
          {problem && showProblem && <span className="text-xs text-muted-foreground mr-auto" data-testid="shell-problem">{problem}</span>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
