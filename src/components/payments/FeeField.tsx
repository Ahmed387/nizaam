import { OptionHint } from "@/components/ui/OptionHint";
import { Input } from "@/components/ui/input";
import { formatEGP } from "@/lib/format";
import { bearerOf, feeHint, feeKind, feeModeOf, feeOf, partyAmount, vesselAmountOf, type FeeMode } from "@/lib/paymentFee";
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
 *
 * 0394 (owner 2026-12-16): the amount is what REALLY moved in the vessel. «على <الطرف الآخر>» now also asks the fee
 * (`otherFee`): it is booked as our income «عمولات تحويل» under that vessel, and the other side is booked V − F (in) /
 * V + F (out). «علينا» books V + F (in) / V − F (out) on him and the fee as our expense.
 */
export function FeeField({
  method, amount, mode, value, onChange, direction, vesselLabel, party, otherSide, disabled, compact, otherFee = false, amountIsParty = false,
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
  /** 0394: «على الطرف الآخر» asks the fee too (our income). false = a door that cannot book it: nothing recorded. */
  otherFee?: boolean;
  /** 0394: `amount` is what the other side is owed (a salary's net), not what moves in the vessel */
  amountIsParty?: boolean;
  /** @deprecated the fee «على العميل» is no longer recorded as our income (owner 2026-12-05) — ignored */
  onCustomer?: boolean;
  /** @deprecated see onCustomer */
  onCustomerChange?: (v: boolean) => void;
}) {
  if (!method || method === "cash" || isVirtualMethod(method)) return null;
  const asks = direction === "in" || direction === "out";
  const side = otherSide || (direction === "in" ? "العميل" : "المورد");
  const bearer = asks ? bearerOf(mode) : "us";
  const k = feeKind(mode);
  const asksAmount = bearer === "us" || (bearer === "other" && otherFee);
  const fee = asksAmount ? feeOf(method, amount, mode, value) : 0;
  const vAmount = amountIsParty ? vesselAmountOf(amount, fee, direction, bearer) : amount;
  const pAmount = amountIsParty ? amount : partyAmount(amount, fee, direction, bearer);
  const chip = (on: boolean) => `text-xs px-3 py-1.5 rounded-full border ${on ? "bg-primary text-primary-foreground border-primary" : "bg-background"}`;
  return (
    <div className={`rounded-md border ${bearer ? "border-warning/30 bg-warning/5" : "border-destructive/50 bg-destructive/5"} ${compact ? "p-2 text-xs" : "p-2.5 text-sm"} space-y-2`}
         data-testid="fee-box" data-fee-bearer={bearer ?? "unanswered"}>
      {asks && (
        <div className="flex flex-wrap items-center gap-2" data-testid="fee-bearer">
          <span className="font-bold">العمولة علينا ولا على {side}؟</span>
          <OptionHint title="العمولة علينا ولا عليه؟" testId="hint-fee-bearer"
            text={otherFee
              ? `اكتب المبلغ اللي اتحرك فعلًا في الوعاء. «علينا»: العمولة مصروف «عمولات تحويل» (خسارة). «على ${side}»: العمولة إيراد «عمولات تحويل» تحت الوعاء (ربح).`
              : `«علينا»: الشركة تدفع عمولة التحويل وتُسجَّل مصروفًا (عمولات تحويل). «على ${side}»: ${side} يتحملها، فلا يُسجَّل شيء علينا.`}
            example={direction === "in"
              ? `وصل 10,000 في الوعاء بعمولة 100 → «على ${side}»: يتسجل عليه 9,900 و100 إيراد. «علينا»: يتسجل له 10,100 و100 مصروف.`
              : `خرج 10,000 من الوعاء بعمولة 100 → «علينا»: يتسجل له 9,900 و100 مصروف. «على ${side}»: يتسجل له 10,100 و100 إيراد.`} />
          <button type="button" disabled={disabled} aria-pressed={bearer === "us"} data-testid="fee-bearer-us"
            onClick={() => onChange(feeModeOf("us", k), value ?? "")} className={chip(bearer === "us")}>
            علينا
          </button>
          <button type="button" disabled={disabled} aria-pressed={bearer === "other"} data-testid="fee-bearer-other"
            onClick={() => onChange(otherFee ? feeModeOf("other", k) : "other", otherFee ? value ?? "" : "")} className={chip(bearer === "other")}>
            على {side}
          </button>
          {!bearer && <span className="text-xs font-bold text-destructive">اختر قبل الحفظ</span>}
        </div>
      )}
      {asksAmount && bearer && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold">العمولة:</span>
          {([["none", "لا يوجد عمولة"], ["fixed", "عمولة ثابتة"], ["percent", "عمولة بنسبة %"]] as ["none" | "fixed" | "percent", string][]).map(([kk, l]) => (
            <button key={kk} type="button" disabled={disabled} aria-pressed={k === kk}
              onClick={() => onChange(feeModeOf(bearer, kk), kk === "none" ? "" : value ?? "")} className={chip(k === kk)}>
              {l}
            </button>
          ))}
          {k !== "none" && (
            <Input type="number" min={0} step="0.01" disabled={disabled} aria-label={k === "percent" ? "نسبة العمولة" : "مبلغ العمولة"}
              className="h-8 w-28" value={value ?? ""} placeholder={k === "percent" ? "مثلاً 1" : "مثلاً 15"}
              onChange={(e) => onChange(feeModeOf(bearer, k), e.target.value)} />
          )}
          {k === "percent" && fee > 0 && <span className="text-xs text-muted-foreground">= {formatEGP(fee)}</span>}
          {asks && fee > 0 && (
            <span className="text-xs font-bold" data-testid="fee-party-amount">
              {amountIsParty ? `يخرج من الوعاء: ${formatEGP(vAmount)}` : `يتسجل على ${party || side}: ${formatEGP(pAmount)}`}
            </span>
          )}
        </div>
      )}
      {bearer && (
        <p className="text-xs leading-6 text-muted-foreground" data-testid="fee-hint">
          💡 {bearer === "other" && !otherFee
            ? `العمولة على ${party || side} — لا يُسجَّل عندنا أي عمولة: ${vesselLabel} ${direction === "in" ? "يزيد" : "ينقص"} ${formatEGP(amount)} بالضبط.`
            : feeHint({ fee, amount: vAmount, vessel: vesselLabel, direction, party: party || side, bearer })}
        </p>
      )}
    </div>
  );
}
