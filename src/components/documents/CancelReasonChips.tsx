import { pickReason } from "@/lib/cancelReasons";
import { useCommonReasons, type ReasonKind } from "@/lib/commonReasons";

/**
 * One-click common reasons under a reason box (owner 2026-12-09). `kind` picks the company's list from «الأسباب الشائعة»
 * (settings, owner only): edit / cancel / reject. A fixed `reasons` list still wins when a screen passes one.
 */
export function CancelReasonChips({ value, onChange, reasons, kind = "cancel" }: {
  value: string; onChange: (v: string) => void; reasons?: readonly string[]; kind?: ReasonKind;
}) {
  const company = useCommonReasons(kind);
  const list = reasons ?? company;
  if (!list.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5" data-testid={kind === "cancel" ? "cancel-reason-chips" : `${kind}-reason-chips`} role="group" aria-label="أسباب شائعة">
      {list.map((r) => {
        const on = value.trim() === r || value.trim().startsWith(`${r} — `);
        return (
          <button key={r} type="button" onClick={() => onChange(pickReason(value, r, list))} aria-pressed={on}
            className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors ${on ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:border-primary/50"}`}>
            {r}
          </button>
        );
      })}
    </div>
  );
}

/** the same chips, named for edit / reject boxes */
export const ReasonChips = CancelReasonChips;
