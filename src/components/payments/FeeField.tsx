import { OptionHint } from "@/components/ui/OptionHint";
import { Input } from "@/components/ui/input";
import { formatEGP } from "@/lib/format";
import { bearerOf, feeHint, feeOf, type FeeMode } from "@/lib/paymentFee";
import { isVirtualMethod } from "@/lib/paymentMethods";

/**
 * «العمولة» of one payment (0286, owner 2026-11-25): whoever does the operation types it — none / fixed / percent of the
 * amount — and the line under it says exactly where it goes. Never shown for cash.
 *
 * Owner 2026-12-05 «في كل عملية (بيع شراء قبض صرف مرتجعات) تسأل: العمولة علينا ولا على العميل/المورد؟ ولو علينا تظهر
 * الشاشة المعروفة»: a payment with another side (`direction` in / out) asks FIRST who carries the fee —
 *  - «علينا» → the known choices «لا يوجد / رقم ثابت / نسبة %» (our expense «عمولات تحويل»);
 *  - «على <الطرف الآخر>» → mode "other": no fee screen and nothing recorded for us.
 * Unanswered = mode undefined; the screen refuses to save it (`feeQuestionProblem`). A transfer between our own branches
 * (`direction` both / none) has no other side: the fee is ours and the question is not asked.
 */
export function FeeField({
  method, amount, mode, value, onChange, direction, vesselLabel, party, otherSide, disabled, compact,
}: {
  method: string;
  amount: number;
  mode: FeeMode | undefined;
  value: string | undefined;
  onChange: (mode: FeeMode, value: string) => void;
  direction: "in" | "out" | "both" | "none";
  vesselLabel: string;
  party?: string;
  /** the other side's word in the question: «العميل» / «المورد» / «الموظف» (default by direction) */
  otherSide?: string;
  disabled?: boolean;
  compact?: boolean;
  /** @deprecated the fee «على العميل» is no longer recorded as our income (owner 2026-12-05) — ignored */
  onCustomer?: boolean;
  /** @deprecated see onCustomer */
  onCustomerChange?: (v: boolean) => void;
}) {
  if (!method || method === "cash" || isVirtualMethod(method)) return null;
  const asks = direction === "in" || direction === "out";
  const side = otherSide || (direction === "in" ? "العميل" : "المورد");
  const bearer = asks ? bearerOf(mode) : "us";
  const m: FeeMode = mode && mode !== "other" ? mode : "none";
  const fee = bearer === "us" ? feeOf(method, amount, m, value) : 0;
  const chip = (on: boolean) => `text-xs px-3 py-1.5 rounded-full border ${on ? "bg-primary text-primary-foreground border-primary" : "bg-background"}`;
  return (
    <div className={`rounded-md border ${bearer ? "border-warning/30 bg-warning/5" : "border-destructive/50 bg-destructive/5"} ${compact ? "p-2 text-xs" : "p-2.5 text-sm"} space-y-2`}
         data-testid="fee-box" data-fee-bearer={bearer ?? "unanswered"}>
      {asks && (
        <div className="flex flex-wrap items-center gap-2" data-testid="fee-bearer">
          <span className="font-bold">العمولة علينا ولا على {side}؟</span>
          <OptionHint title="العمولة علينا ولا عليه؟" testId="hint-fee-bearer"
            text={`«علينا»: الشركة تدفع عمولة التحويل وتُسجَّل مصروفًا (عمولات تحويل). «على ${side}»: ${side} يتحملها، فلا يُسجَّل شيء علينا.`}
            example={`تحويل 10,000 بعمولة 1% → «علينا»: يُسجَّل مصروف 100 والوعاء ينقص 10,100. «على ${side}»: يُسجَّل 10,000 فقط.`} />
          <button type="button" disabled={disabled} aria-pressed={bearer === "us"} data-testid="fee-bearer-us"
            onClick={() => onChange(bearer === "us" ? m : "none", bearer === "us" ? value ?? "" : "")} className={chip(bearer === "us")}>
            علينا
          </button>
          <button type="button" disabled={disabled} aria-pressed={bearer === "other"} data-testid="fee-bearer-other"
            onClick={() => onChange("other", "")} className={chip(bearer === "other")}>
            على {side}
          </button>
          {!bearer && <span className="text-xs font-bold text-destructive">اختر قبل الحفظ</span>}
        </div>
      )}
      {bearer === "us" && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold">العمولة:</span>
          {([["none", "لا يوجد عمولة"], ["fixed", "عمولة ثابتة"], ["percent", "عمولة بنسبة %"]] as [FeeMode, string][]).map(([k, l]) => (
            <button key={k} type="button" disabled={disabled} aria-pressed={m === k}
              onClick={() => onChange(k, k === "none" ? "" : value ?? "")} className={chip(m === k)}>
              {l}
            </button>
          ))}
          {m !== "none" && (
            <Input type="number" min={0} step="0.01" disabled={disabled} aria-label={m === "percent" ? "نسبة العمولة" : "مبلغ العمولة"}
              className="h-8 w-28" value={value ?? ""} placeholder={m === "percent" ? "مثلاً 1" : "مثلاً 15"}
              onChange={(e) => onChange(m, e.target.value)} />
          )}
          {m === "percent" && fee > 0 && <span className="text-xs text-muted-foreground">= {formatEGP(fee)}</span>}
        </div>
      )}
      {bearer && (
        <p className="text-xs leading-6 text-muted-foreground" data-testid="fee-hint">
          💡 {bearer === "other"
            ? `العمولة على ${party || side} — لا يُسجَّل عندنا أي عمولة: ${vesselLabel} ${direction === "in" ? "يزيد" : "ينقص"} ${formatEGP(amount)} بالضبط.`
            : feeHint({ fee, amount, vessel: vesselLabel, direction, party })}
        </p>
      )}
    </div>
  );
}
