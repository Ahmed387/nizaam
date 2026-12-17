import { FieldTitle } from "@/components/forms/Field";
import { FeeField } from "@/components/payments/FeeField";
import { bearerOf, feeOf, partyAmount, type FeeMode } from "@/lib/paymentFee";
import { useEffect, useMemo, useState } from "react";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Plus, Trash2 } from "lucide-react";
import { InstallmentScheduler, InstallmentRow } from "./InstallmentScheduler";
import { formatEGP } from "@/lib/format";
import {
  PaymentMethod,
  PAYMENT_METHOD_OPTIONS,
  TransferFee,
  loadTransferFees,
  feeChoosable,
  calculateFee,
  methodRequiresReference,
  methodReceiverLabel,
  methodSenderLabel,
} from "@/lib/paymentMethods";
import { VesselAccountSelect } from "@/components/payments/VesselAccountSelect";
import { PaymentProofInput } from "@/components/payments/PaymentProofInput";

export type PayMode = "full" | "partial" | "credit";
export type ScheduleType = "scheduled" | "open";

export interface PaymentSplit {
  id: string;
  method: PaymentMethod;
  amount: number;
  reference_number?: string;
  transfer_to_account?: string;
  transfer_from_account?: string;
  received_by_name?: string;
  fee_amount: number;
  fee_type?: "percentage" | "fixed";
  /** 0286: typed by whoever pays — none / fixed / percent */
  fee_mode?: FeeMode;
  fee_value?: string;
  /** 0394: the fee is on the other side — our income */
  fee_on_customer?: boolean;
  /** «إيصال التحويل» — uploaded to this payment's voucher after the save */
  proof_files?: File[];
  /** the purchase screen's automatic row: its amount follows the total until typed (never sent) */
  follow?: boolean;
}

export interface PaymentPlanState {
  mode: PayMode;
  paidNow: number;
  splits: PaymentSplit[];
  feeOnCustomer: boolean;
  scheduleType: ScheduleType;
  installments: InstallmentRow[];
  /** legacy — kept for back-compat readers; equals first split */
  method?: any;
}

const newSplit = (amount = 0): PaymentSplit => ({
  id: crypto.randomUUID(),
  method: "cash",
  amount,
  fee_amount: 0,
});

export const defaultPlan = (): PaymentPlanState => ({
  mode: "full",
  paidNow: 0,
  splits: [newSplit(0)],
  feeOnCustomer: false,
  scheduleType: "open",
  installments: [],
});

interface Props {
  total: number;
  value: PaymentPlanState;
  onChange: (v: PaymentPlanState) => void;
  showFeeBearerToggle?: boolean;
}

export function PaymentPlanSelector({ total, value, onChange, showFeeBearerToggle }: Props) {
  const [fees, setFees] = useState<TransferFee[]>([]);
  useEffect(() => { loadTransferFees().then(setFees); }, []);

  // Sync paidNow based on mode
  useEffect(() => {
    if (value.mode === "full") {
      const splits = value.splits.length === 1
        ? [{ ...value.splits[0], amount: total }]
        : value.splits.length === 0
          ? [newSplit(total)]
          : value.splits;
      onChange({ ...value, paidNow: total, splits: recalcFees(splits, fees) });
    } else if (value.mode === "credit") {
      onChange({ ...value, paidNow: 0, splits: [] });
    } else if (value.mode === "partial") {
      // Don't auto-populate — user enters amounts explicitly. Clamp only if paidNow > total.
      if (value.paidNow > total && total > 0) {
        onChange({ ...value, paidNow: 0, splits: [] });
      }
    }
    // eslint-disable-next-line
  }, [value.mode, total]);

  // Recompute fees when fees list loads
  useEffect(() => {
    if (!fees.length) return;
    onChange({ ...value, splits: recalcFees(value.splits, fees) });
    // eslint-disable-next-line
  }, [fees]);

  const splitsSum = useMemo(
    () => value.splits.reduce((s, l) => s + Number(l.amount || 0), 0),
    [value.splits]
  );
  const targetPaid = value.mode === "credit" ? 0 : Number(value.paidNow || 0);
  const remainingToSplit = Math.round((targetPaid - splitsSum) * 100) / 100;
  const remainingForInstallments = Math.max(0, total - targetPaid);

  const updateSplit = (id: string, patch: Partial<PaymentSplit>) => {
    const splits = value.splits.map((s) => {
      if (s.id !== id) return s;
      const merged = { ...s, ...patch };
      return withFee(merged);
    });
    onChange({ ...value, splits });
  };

  const addSplit = () => {
    const rem = Math.max(0, targetPaid - splitsSum);
    onChange({ ...value, splits: [...value.splits, newSplit(rem)] });
  };

  const removeSplit = (id: string) => {
    if (value.splits.length <= 1) return;
    onChange({ ...value, splits: value.splits.filter((s) => s.id !== id) });
  };

  const enabledOpts = PAYMENT_METHOD_OPTIONS.filter((o) => {
    if (o.value === "cash") return true;
    return feeChoosable(fees.find((x) => x.payment_method === (o.value as any)));
  });

  return (
    <div className="space-y-3 p-4 rounded-lg border bg-muted/10">
      <div>
        <Label>طريقة التسديد</Label>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-2">
          {([
            { v: "full", l: "دفع كامل الآن" },
            { v: "partial", l: "جزئي + آجل" },
            { v: "credit", l: "آجل بالكامل" },
          ] as const).map((opt) => (
            <button
              key={opt.v}
              type="button"
              onClick={() => {
                if (opt.v === "partial" && value.mode !== "partial") {
                  onChange({ ...value, mode: opt.v, paidNow: 0, splits: [] });
                } else {
                  onChange({ ...value, mode: opt.v });
                }
              }}
              className={`px-3 py-2 rounded border text-sm ${value.mode === opt.v ? "bg-primary text-primary-foreground border-primary" : "bg-background"}`}
            >
              {opt.l}
            </button>
          ))}
        </div>
      </div>

      {(value.mode === "full" || value.mode === "partial") && (
        <>
          {value.mode === "partial" && (
            <div>
              <FieldTitle>المبلغ المدفوع الآن</FieldTitle>
              <Input
                type="number" min={0} max={total} step="0.01"
                value={value.paidNow}
                onChange={(e) => onChange({ ...value, paidNow: Number(e.target.value) })}
                className="mt-1.5"
              />
            </div>
          )}

          {/* Splits — hidden until user enters paidNow or adds a method */}
          {(value.splits.length > 0 || targetPaid > 0) && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>طرق الدفع ({value.splits.length})</Label>
                {(value.splits.length > 0 && targetPaid > 0) && (
                  <div className={`text-xs font-bold ${Math.abs(remainingToSplit) < 0.01 ? "text-success" : "text-warning"}`}>
                    {Math.abs(remainingToSplit) < 0.01
                      ? "✓ مطابق"
                      : remainingToSplit > 0
                        ? `متبقي: ${formatEGP(remainingToSplit)}`
                        : `زيادة: ${formatEGP(-remainingToSplit)}`}
                  </div>
                )}
              </div>

              {value.splits.map((sp, idx) => {
                const requiresRef = methodRequiresReference(sp.method);
                return (
                  <div key={sp.id} className="card-elevated p-3 space-y-2 bg-muted/30">
                    <div className="flex items-center justify-between">
                      <div className="text-sm font-semibold">#{idx + 1}</div>
                      <Button size="sm" variant="ghost" onClick={() => removeSplit(sp.id)} className="text-destructive h-7 w-7 p-0">
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-2">
                      <div>
                        <FieldTitle>المبلغ</FieldTitle>
                        <Input
                          type="number" min={0} step="0.01" value={sp.amount}
                          onChange={(e) => updateSplit(sp.id, { amount: Number(e.target.value) })}
                          className="mt-1 h-9"
                        />
                      </div>
                      <div>
                        <FieldTitle>الطريقة</FieldTitle>
                        <Select value={sp.method} onValueChange={(v) => updateSplit(sp.id, { method: v as PaymentMethod, ...(v !== sp.method ? { fee_mode: undefined, fee_value: "" } : {}) })}>
                          <SelectTrigger className="h-10"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {enabledOpts.map((o) => (
                              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    {requiresRef && (
                      <div className="space-y-2">
                        <div>
                          <FieldTitle>رقم العملية (اختياري)</FieldTitle>
                          <Input
                            value={sp.reference_number ?? ""}
                            onChange={(e) => updateSplit(sp.id, { reference_number: e.target.value })}
                            className="mt-1 h-9" placeholder="مرجع التحويل"
                          />
                        </div>
                        <div className="grid sm:grid-cols-2 gap-2">
                          <div>
                            <FieldTitle required>حسابنا الذي تم تحويله منه</FieldTitle>
                            <VesselAccountSelect sending method={sp.method} className="h-9" value={sp.transfer_from_account}
                                                 onChange={(v) => updateSplit(sp.id, { transfer_from_account: v })}
                                                 placeholder="حسابنا الذي تم تحويله منه" />
                          </div>
                          <div>
                            <FieldTitle>{methodReceiverLabel(sp.method)}</FieldTitle>
                            <Input
                              dir="ltr" className="text-right h-10"
                              value={sp.transfer_to_account ?? ""}
                              onChange={(e) => updateSplit(sp.id, { transfer_to_account: e.target.value })}
                            />
                          </div>
                        </div>
                        <PaymentProofInput compact files={sp.proof_files} onChange={(f) => updateSplit(sp.id, { proof_files: f })} />
                      </div>
                    )}

                    {sp.method !== "cash" && (
                      <FeeField amountIsParty compact method={sp.method} amount={Number(sp.amount) || 0} mode={sp.fee_mode} value={sp.fee_value}
                        direction="out" party="المورد" vesselLabel={PAYMENT_METHOD_OPTIONS.find((o) => o.value === sp.method)?.label ?? sp.method}
                        onChange={(m, v) => updateSplit(sp.id, { fee_mode: m, fee_value: v })} />
                    )}
                  </div>
                );
              })}

              <Button variant="outline" size="sm" onClick={addSplit} className="w-full">
                <Plus className="w-4 h-4 ml-1" /> إضافة طريقة دفع أخرى
              </Button>
            </div>
          )}

          {value.splits.length === 0 && value.mode === "partial" && (
            <Button variant="outline" size="sm" onClick={addSplit} className="w-full">
              <Plus className="w-4 h-4 ml-1" /> إضافة طريقة دفع
            </Button>
          )}

        </>
      )}

      {(value.mode === "partial" || value.mode === "credit") && (
        <div className="space-y-2 border-t pt-3">
          <div className="flex justify-between text-sm">
            <span>المتبقي على الحساب (آجل):</span>
            <b className="text-warning text-base">{formatEGP(remainingForInstallments)}</b>
          </div>
        </div>
      )}
    </div>
  );
}

export function withFee(s: PaymentSplit): PaymentSplit {
  const fee = feeOf(s.method, s.amount, s.fee_mode, s.fee_value);
  const k = s.fee_mode === "percent" || s.fee_mode === "other_percent" ? "percentage" : s.fee_mode === "fixed" || s.fee_mode === "other_fixed" ? "fixed" : undefined;
  return { ...s, fee_amount: fee, fee_type: k, fee_on_customer: bearerOf(s.fee_mode) === "other" && fee > 0 };
}

/** 0394: a split holds what moved in the vessel; this is what is booked on the party */
export function splitParty(s: Pick<PaymentSplit, "amount" | "fee_amount" | "fee_mode">, direction: "in" | "out"): number {
  return partyAmount(Number(s.amount) || 0, Number(s.fee_amount) || 0, direction, bearerOf(s.fee_mode));
}

function recalcFees(splits: PaymentSplit[], _fees?: TransferFee[]): PaymentSplit[] {
  return splits.map(withFee);
}
