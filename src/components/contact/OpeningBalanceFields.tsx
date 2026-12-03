import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatEGP } from "@/lib/format";
import { OPENING_DATE_TEXT, OpeningForm, openingEffect, openingProblem } from "@/lib/contactOpening";

/**
 * «الرصيد الافتتاحي» in the account form (0307). Shown only to whoever has `contact_opening.update`
 * (the owner, or an employee he opened it for) — the caller decides; the server checks again.
 */
export function OpeningBalanceFields({ value, onChange, current }: {
  value: OpeningForm;
  onChange: (v: OpeningForm) => void;
  current: number | null;
}) {
  const problem = openingProblem(value);
  const effect = openingEffect(value, current, formatEGP);
  return (
    <div className="rounded-md border border-border p-3 space-y-2" data-testid="opening-balance-fields">
      <div className="flex items-center justify-between gap-2">
        <Label>الرصيد الافتتاحي (اختياري)</Label>
        <span className="text-xs text-muted-foreground">بتاريخ {OPENING_DATE_TEXT}</span>
      </div>
      <div className="flex gap-2">
        <Input
          dir="ltr" inputMode="decimal" className="text-right flex-1" placeholder="0"
          value={value.amount} onChange={(e) => onChange({ ...value, amount: e.target.value })}
          data-testid="opening-amount"
        />
        <div className="inline-flex rounded-md border border-border overflow-hidden" role="radiogroup" aria-label="نوع الرصيد">
          {([["debit", "مدين (لنا لديه)"], ["credit", "دائن (علينا له)"]] as const).map(([k, label]) => (
            <button
              key={k} type="button" role="radio" aria-checked={value.side === k}
              onClick={() => onChange({ ...value, side: k })}
              className={`px-3 text-sm whitespace-nowrap ${value.side === k ? (k === "debit" ? "bg-emerald-600 text-white" : "bg-red-600 text-white") : "bg-background hover:bg-muted"}`}
              data-testid={`opening-side-${k}`}
            >{label}</button>
          ))}
        </div>
      </div>
      {current !== null && current !== 0 && !effect && !problem && (
        <p className="text-xs text-muted-foreground">الرصيد الافتتاحي الحالي: {formatEGP(Math.abs(current))} {current > 0 ? "مدين" : "دائن"}</p>
      )}
      {problem && <p className="text-xs text-destructive">{problem}</p>}
      {effect && <p className="text-xs text-primary" data-testid="opening-effect">{effect}</p>}
    </div>
  );
}
