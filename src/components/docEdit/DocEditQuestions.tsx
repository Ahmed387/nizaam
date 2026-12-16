import { FieldTitle } from "@/components/forms/Field";
import { OptionHint } from "@/components/ui/OptionHint";
import { HINTS } from "@/lib/optionHintTexts";
import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertTriangle, Undo2 } from "lucide-react";
import { formatEGP } from "@/lib/format";
import { calculateFee, choosable, loadAllPaymentMethods, loadTransferFees, type PaymentMethodOption, type TransferFee } from "@/lib/paymentMethods";
import type { ExcessChoice, ReturnAction } from "@/lib/documentEdit";
import { feeQuestionCheck, NO_FEE_ANSWER, type FeeAnswer } from "@/lib/feeQuestion";
import { FeeField } from "@/components/payments/FeeField";
import { toast } from "sonner";

/**
 * The two questions before a document edit is sent (0141):
 *  1) the document has active returns → «الغي المرتجع وكمّل / سيب المرتجع وكمّل / عدّل المرتجع / رجوع», with what
 *     keeping it does to the stock and the account;
 *  2) the new total is below what was paid → «يفضل على حسابه» or «يرجعله دلوقتي» from a vessel (the one he paid with
 *     is suggested) with its fee.
 * `ask()` resolves with the answers, or null when the user went back.
 */
export type AskReturns = { numbers: string[]; effects: string[]; onEditReturn?: () => void };
export type AskExcess = { amount: number; defaultMethod?: string | null; partyWord?: string };
export type Answers = { returnAction?: ReturnAction; excess?: ExcessChoice };

export function useDocEditQuestions() {
  const [step, setStep] = useState<null | "returns" | "excess">(null);
  const [opts, setOpts] = useState<{ returns?: AskReturns; excess?: AskExcess }>({});
  const answers = useRef<Answers>({});
  const resolver = useRef<((a: Answers | null) => void) | null>(null);
  const [method, setMethod] = useState("cash");
  const [methods, setMethods] = useState<PaymentMethodOption[]>([]);
  const [fees, setFees] = useState<TransferFee[]>([]);
  // owner 2026-12-05: money given back by a transfer asks «العمولة علينا ولا على العميل؟» (0337: the server takes it)
  const [fee, setFee] = useState<FeeAnswer>(NO_FEE_ANSWER);

  useEffect(() => {
    if (step !== "excess") return;
    loadAllPaymentMethods().then((m) => setMethods(m.filter(choosable))).catch(() => setMethods([]));
    loadTransferFees().then(setFees).catch(() => setFees([]));
  }, [step]);

  const finish = (a: Answers | null) => { setStep(null); resolver.current?.(a); resolver.current = null; };
  const next = (from: "returns" | "excess") => {
    if (from === "returns" && opts.excess && opts.excess.amount > 0) { setStep("excess"); return; }
    finish(answers.current);
  };

  const ask = useCallback((o: { returns?: AskReturns; excess?: AskExcess }): Promise<Answers | null> => {
    answers.current = {};
    setOpts(o);
    setMethod(o.excess?.defaultMethod || "cash");
    setFee(NO_FEE_ANSWER);
    const first = o.returns && o.returns.numbers.length > 0 ? "returns" : o.excess && o.excess.amount > 0 ? "excess" : null;
    if (!first) return Promise.resolve({});
    setStep(first);
    return new Promise((res) => { resolver.current = res; });
  }, []);

  void calculateFee; void fees; // 0337: the fee is typed, not read from the settings
  const word = opts.excess?.partyWord ?? "العميل";

  const dialog = (
    <>
      <Dialog open={step === "returns"} onOpenChange={(o) => { if (!o) finish(null); }}>
        <DialogContent dir="rtl" className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><AlertTriangle className="w-5 h-5 text-warning" /> هذا المستند عليه مرتجع <OptionHint {...HINTS.editWithReturns} testId="hint-edit-with-returns" /></DialogTitle>
            <DialogDescription>
              عليه {opts.returns?.numbers.join("، ")}. هل ستلغي المرتجع أم تبقيه؟
            </DialogDescription>
          </DialogHeader>
          {(opts.returns?.effects.length ?? 0) > 0 && (
            <div className="rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm space-y-1">
              <div className="font-semibold">لو سبت المرتجع:</div>
              {opts.returns!.effects.map((e) => <div key={e}>• {e}</div>)}
            </div>
          )}
          <DialogFooter className="flex-wrap gap-2 sm:justify-start">
            <Button onClick={() => { answers.current.returnAction = "cancel"; next("returns"); }}>الغي المرتجع وكمّل</Button>
            <Button variant="secondary" onClick={() => { answers.current.returnAction = "keep"; next("returns"); }}>اترك المرتجع وكمّل</Button>
            {opts.returns?.onEditReturn && (
              <Button variant="outline" onClick={() => { finish(null); opts.returns?.onEditReturn?.(); }}>عدّل المرتجع</Button>
            )}
            <Button variant="ghost" onClick={() => finish(null)}><Undo2 className="w-4 h-4 ml-1" /> رجوع</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={step === "excess"} onOpenChange={(o) => { if (!o) finish(null); }}>
        <DialogContent dir="rtl" className="max-w-md">
          <DialogHeader>
            <DialogTitle>{word} دافع أكثر من الإجمالي الجديد</DialogTitle>
            <DialogDescription>
              الفرق {formatEGP(opts.excess?.amount ?? 0)}. أيبقى على حسابه أم يُردّ إليه الآن؟
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <FieldTitle>لو سيعيد له الآن: من أنهي وعاء</FieldTitle>
            <Select value={method} onValueChange={(v) => { setMethod(v); setFee(NO_FEE_ANSWER); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {(methods.length ? methods : [{ value: "cash", label: "نقدي", is_builtin: true, is_enabled: true }]).map((m) => (
                  <SelectItem key={m.value} value={m.value}>{m.label}{m.value === opts.excess?.defaultMethod ? " (ما دفع بيه)" : ""}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FeeField amountIsParty compact method={method} amount={opts.excess?.amount ?? 0} mode={fee.mode} value={fee.value} direction="out" otherSide={word}
              vesselLabel={methods.find((m) => m.value === method)?.label ?? method} onChange={(m, v) => setFee({ mode: m, value: v })} />
          </div>
          <DialogFooter className="flex-wrap gap-2 sm:justify-start">
            <Button variant="secondary" onClick={() => { answers.current.excess = { action: "keep", amount: opts.excess!.amount }; finish(answers.current); }}>
              يبقى على حسابه
            </Button>
            <Button onClick={() => {
              const fq = feeQuestionCheck([{ method, mode: fee.mode }]);
              if (fq) { toast.error(fq); return; }
              answers.current.excess = { action: "refund", amount: opts.excess!.amount, method,
                ...(fee.mode === "fixed" || fee.mode === "percent" ? { fee_mode: fee.mode, fee_value: Number(fee.value) || 0 } : {}) };
              finish(answers.current);
            }}>
              يُردّ إليه {formatEGP(opts.excess?.amount ?? 0)} الآن
            </Button>
            <Button variant="ghost" onClick={() => finish(null)}>رجوع</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );

  return { ask, dialog };
}
