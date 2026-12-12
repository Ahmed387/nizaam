// The parts an EDIT adds to a create window (owner 2026-12-12 «أي تعديل يفتح الشاشة الأصلية ساعة إنشائها وأي بيانات
// فيها تظهر كانت موجودة»): the window is the create window filled with the saved data; it only adds «قبل ← بعد» and the
// reason. The title says «تعديل …» and the button «حفظ التعديلات».
import { Textarea } from "@/components/ui/textarea";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { Field } from "./Field";

/** «قبل ← بعد»: every change before it is saved. */
export function EditChangesBox({ changes }: { changes: string[] }) {
  return (
    <Field label="قبل ← بعد" testId="edit-window-changes">
      {changes.length === 0 ? (
        <div className="text-xs text-muted-foreground" data-testid="edit-no-changes">لا توجد تغييرات بعد.</div>
      ) : (
        <div className="space-y-1" data-testid="edit-changes">
          {changes.map((line, i) => (
            <div key={i} className="rounded border-r-4 border-primary/50 bg-muted/40 px-2 py-1 text-xs font-semibold leading-relaxed">{line}</div>
          ))}
        </div>
      )}
    </Field>
  );
}

/** «سبب التعديل» (required) with the ready reasons under it. */
export function EditReasonField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Field label="سبب التعديل" required testId="edit-reason">
      <Textarea value={value} onChange={(e) => onChange(e.target.value)} placeholder="مثال: طريقة الدفع كانت خاطئة" className="min-h-[64px]" />
      <CancelReasonChips value={value} onChange={onChange} kind="edit" />
    </Field>
  );
}

/** One «قبل ← بعد» line when the value changed, nothing when it did not. */
export function changeLine(label: string, before: unknown, after: unknown, show: (v: unknown) => string = (v) => (v === null || v === undefined || v === "" ? "—" : String(v))): string[] {
  const b = show(before); const a = show(after);
  return b === a ? [] : [`${label}: ${b} ← ${a}`];
}
