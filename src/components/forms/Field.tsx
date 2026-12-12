// ONE look for every field of every form (owner 2026-12-12 «عاوز التنسيق في السيستم كله ومش عاوز كل شوي اقول الكلام
// دة … اي شاشة تتعمل بعد كدا تكون الفورم اللي اتفقنا عليها»): the title above the box in the plain label style (the
// same as `<Label>` with no classes), «*» for a required field, a shortcut in brackets, the box (h-10), and ONE small
// line under it. Screens never style a field title themselves — src/test/formLook.test.ts fails when one does.
import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";

/** The look of a field title — the same as a plain `<Label>`: text-sm, medium weight, the text colour. */
export const FIELD_TITLE_CLASS = "mb-1.5 flex min-h-5 items-center gap-1.5 whitespace-nowrap";

/** The title above a field. `hint` = a keyboard shortcut shown in brackets, e.g. (F4). */
export function FieldTitle({ children, hint, required, htmlFor }: { children: ReactNode; hint?: string; required?: boolean; htmlFor?: string }) {
  return (
    <Label htmlFor={htmlFor} className={FIELD_TITLE_CLASS}>
      <span className="truncate px-0.5 -mx-0.5 py-px">{children}</span>
      {required && <span className="text-destructive" aria-hidden="true">*</span>}
      {hint && <span dir="ltr" className="text-[10px] font-normal text-muted-foreground">({hint})</span>}
    </Label>
  );
}

/** The small line under a field (what it means, «الآن», a lock note…). */
export function FieldHint({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`mt-1 flex flex-wrap items-center gap-x-2 text-[11px] leading-5 text-muted-foreground ${className}`}>{children}</div>;
}

/** A whole field: title + box + hint line. */
export function Field({ label, hint, shortcut, required, htmlFor, children, className, testId }: {
  label: ReactNode; hint?: ReactNode; shortcut?: string; required?: boolean; htmlFor?: string; children: ReactNode; className?: string; testId?: string;
}) {
  return (
    <div className={`min-w-0 ${className ?? ""}`} data-testid={testId}>
      <FieldTitle hint={shortcut} required={required} htmlFor={htmlFor}>{label}</FieldTitle>
      {children}
      {hint && <FieldHint>{hint}</FieldHint>}
    </div>
  );
}

/** A box that shows a value that cannot be changed here (same height and look as an input). */
export function ReadOnlyBox({ children, testId, title }: { children: ReactNode; testId?: string; title?: string }) {
  return (
    <div className="flex h-10 min-w-0 items-center gap-2 rounded-md border border-border bg-muted/40 px-3 text-sm font-semibold" data-testid={testId} title={title} data-readonly-box="">
      {children}
    </div>
  );
}

/** A yes / no field: the box and its words on one line (a new screen uses this, never a hand-made <Label>). */
export function CheckField({ id, checked, onChange, children, hint, disabled, testId }: {
  id: string; checked: boolean; onChange: (v: boolean) => void; children: ReactNode; hint?: ReactNode; disabled?: boolean; testId?: string;
}) {
  return (
    <div className="min-w-0" data-testid={testId}>
      <div className="flex items-center gap-2">
        <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(v) => onChange(v === true)} />
        <Label htmlFor={id} className="cursor-pointer">{children}</Label>
      </div>
      {hint && <FieldHint>{hint}</FieldHint>}
    </div>
  );
}
