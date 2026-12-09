import { CANCEL_REASONS, pickReason } from "@/lib/cancelReasons";

/** the common reasons above a cancel's «سبب الإلغاء» box; a click fills the box, the details stay editable */
export function CancelReasonChips({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" data-testid="cancel-reason-chips" role="group" aria-label="أسباب شائعة">
      {CANCEL_REASONS.map((r) => {
        const on = value.trim() === r || value.trim().startsWith(`${r} — `);
        return (
          <button key={r} type="button" onClick={() => onChange(pickReason(value, r))} aria-pressed={on}
            className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors ${on ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:border-primary/50"}`}>
            {r}
          </button>
        );
      })}
    </div>
  );
}
