import { FieldTitle } from "@/components/forms/Field";
import { useEffect, useState } from "react";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  PaymentMethod,
  PAYMENT_METHOD_OPTIONS,
  TransferFee,
  loadTransferFees,
  loadAllPaymentMethods,
  choosable,
  feeChoosable,
  type PaymentMethodOption,
  methodAccountLabel,
  methodReceiverLabel,
  methodSenderLabel,
  methodRequiresReference,
} from "@/lib/paymentMethods";
import { formatEGP } from "@/lib/format";
import { bearerOf, feeOf, partyAmount, type FeeMode } from "@/lib/paymentFee";
import { FeeField } from "@/components/payments/FeeField";
import { PaymentProofInput } from "@/components/payments/PaymentProofInput";
import { VesselAccountSelect } from "@/components/payments/VesselAccountSelect";
import { DrawerChoice } from "@/components/shifts/DrawerChoice";

export interface PaymentMethodValue {
  method: PaymentMethod;
  reference_number?: string;
  transfer_to_account?: string;
  transfer_from_account?: string;
  received_by_name?: string;
  fee_amount: number;
  fee_type?: "percentage" | "fixed";
  /** 0286: the fee is typed by whoever does the operation — none / fixed / percent of the amount (never on cash) */
  fee_mode?: FeeMode;
  fee_value?: string;
  total_with_fee: number;
  /** 0394: the fee is on the other side and booked as our income (mode other_fixed / other_percent with a fee) */
  fee_on_customer?: boolean;
  /** 0394: the amount booked on the other side — the typed amount is what moved in the vessel (see partyAmount) */
  party_amount?: number;
  /** «إيصال التحويل» files, uploaded to the payment's voucher after the save (attachPaymentProofs) */
  proof_files?: File[];
}

interface Props {
  amount: number;
  value: PaymentMethodValue;
  onChange: (v: PaymentMethodValue) => void;
  /** Show "received by" field for incoming payments */
  showReceivedBy?: boolean;
  /** Show "transferred from account" field (source account number) */
  showTransferFrom?: boolean;
  /** Allow toggling who pays the fee (customer vs company) */
  showFeeBearerToggle?: boolean;
  feeOnCustomer?: boolean;
  onFeeBearerChange?: (onCustomer: boolean) => void;
  /** label override */
  label?: string;
  disabled?: boolean;
  /** the other side's word in «العمولة علينا ولا على …؟» (default: in → العميل, out → المورد) */
  otherSide?: string;
  /** 0244: which side is the company's account — "in" (money received → «المستلم») / "out" (paid → «المرسل»);
   *  "both" = both sides are company accounts (money between two branches, 0245); "none" = both free text. */
  direction?: "in" | "out" | "none" | "both";
  /** 0368: the branch of the cash movement (default: the route's branch) — asks «من الدرج؟» while another person's shift is open */
  branchId?: string;
  /** 0394: the screen's door books a fee «على الطرف الآخر» as our income — ask its amount */
  otherFee?: boolean;
  /** 0394: `amount` is what the other side is owed (a salary's net) — the vessel moves it ∓ the fee */
  amountIsParty?: boolean;
}

export function PaymentMethodPicker({
  amount,
  value,
  onChange,
  showReceivedBy = false,
  showTransferFrom = false,
  showFeeBearerToggle = false,
  feeOnCustomer = false,
  onFeeBearerChange,
  label = "طريقة الدفع",
  disabled = false,
  direction = "in",
  otherSide,
  branchId,
  otherFee = false,
  amountIsParty = false,
}: Props) {
  const [fees, setFees] = useState<TransferFee[]>([]);
  // 0139: every enabled vessel of the company (built-ins + PayMob, «خصومات / عروض الشركات», …), not only the four built-ins
  const [options, setOptions] = useState<PaymentMethodOption[] | null>(null);

  useEffect(() => {
    loadTransferFees().then(setFees);
    loadAllPaymentMethods().then((m) => setOptions(m.filter(choosable))).catch(() => setOptions(null));
  }, []);

  const enabledOptions: { value: string; label: string }[] = options ?? PAYMENT_METHOD_OPTIONS.filter((o) => {
    if (o.value === "cash") return true;
    return feeChoosable(fees.find((x) => x.payment_method === (o.value as any)));
  });


  const requiresRef = methodRequiresReference(value.method, fees);
  // 0286 (owner 2026-11-25): the fee comes from what the person types, not from the settings
  // owner 2026-12-05: a payment with another side asks «علينا ولا عليه؟» first — undefined stays undefined (unanswered)
  const asks = direction === "in" || direction === "out";
  const mode: FeeMode | undefined = requiresRef ? (value.fee_mode ?? (asks ? undefined : "none")) : "none";
  void feeOnCustomer; void showFeeBearerToggle; void onFeeBearerChange; // «على العميل» is no longer our income
  useEffect(() => {
    const bearer = asks ? bearerOf(mode) : "us";
    const fee = bearer === "other" && !otherFee ? 0 : feeOf(value.method, amount, mode, value.fee_value);
    const onCust = bearer === "other" && fee > 0;
    const party = amountIsParty ? amount : partyAmount(amount, fee, direction, bearer);
    if (fee === value.fee_amount && value.total_with_fee === amount && !!value.fee_on_customer === onCust
        && value.party_amount === party) return;
    onChange({
      ...value,
      fee_amount: fee,
      fee_type: mode === "percent" || mode === "other_percent" ? "percentage" : mode === "fixed" || mode === "other_fixed" ? "fixed" : undefined,
      total_with_fee: amount,
      fee_on_customer: onCust,
      party_amount: party,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.method, amount, mode, value.fee_value, direction, otherFee, amountIsParty]);
  const vesselName = enabledOptions.find((o) => o.value === value.method)?.label ?? value.method;

  return (
    <div className="space-y-3 p-3 rounded-lg bg-muted/30 border">
      <div>
        <FieldTitle>{label}</FieldTitle>
        <Select
          value={value.method}
          disabled={disabled}
          onValueChange={(v) => onChange({ ...value, method: v as PaymentMethod, ...(v !== value.method ? { fee_mode: undefined, fee_value: "" } : {}) })}
        >
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {enabledOptions.map((o) => (
              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
            ))}
          </SelectContent>

        </Select>
      </div>

      <DrawerChoice branchId={branchId} direction={direction} method={value.method} />

      {requiresRef && (
        <>
          <div>
            <FieldTitle>رقم العملية (اختياري)</FieldTitle>
            <Input
              disabled={disabled}
              value={value.reference_number ?? ""}
              onChange={(e) => onChange({ ...value, reference_number: e.target.value })}
              className="mt-1.5"
              placeholder="رقم التحويل المرجعي"
            />
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <Label>{direction === "out" || direction === "both" ? "حسابنا الذي تم تحويله منه" : methodSenderLabel(value.method)} *</Label>
              {direction === "out" || direction === "both" ? (
                <VesselAccountSelect disabled={disabled} method={value.method} className="mt-1.5" sending
                                     value={value.transfer_from_account}
                                     onChange={(v) => onChange({ ...value, transfer_from_account: v })}
                                     placeholder="حسابنا الذي تم تحويله منه" />
              ) : (
              <Input
                disabled={disabled}
                dir="ltr"
                className="text-right mt-1.5"
                value={value.transfer_from_account ?? ""}
                onChange={(e) => onChange({ ...value, transfer_from_account: e.target.value })}
                placeholder="الحساب الذي تم تحويله منه"
              />
              )}
            </div>
            <div>
              <Label>{direction === "in" ? "حسابنا الذي الأموال وصلت عليه" : direction === "both" ? "الحساب الذي ستصل عليه (الفرع الآخر)" : methodReceiverLabel(value.method)} *</Label>
              {direction === "in" || direction === "both" ? (
                <VesselAccountSelect disabled={disabled} method={value.method} className="mt-1.5"
                                     value={value.transfer_to_account}
                                     onChange={(v) => onChange({ ...value, transfer_to_account: v })}
                                     placeholder="الحساب الذي تم تحويله إليه" />
              ) : (
              <Input
                disabled={disabled}
                dir="ltr"
                className="text-right mt-1.5"
                value={value.transfer_to_account ?? ""}
                onChange={(e) => onChange({ ...value, transfer_to_account: e.target.value })}
                placeholder="الحساب الذي تم تحويله إليه"
              />
              )}
            </div>
          </div>

          <PaymentProofInput disabled={disabled} files={value.proof_files}
                             onChange={(f) => onChange({ ...value, proof_files: f })} />

          <FeeField method={value.method} amount={amount} mode={mode} value={value.fee_value} disabled={disabled}
            direction={direction} vesselLabel={vesselName} otherSide={otherSide} otherFee={otherFee} amountIsParty={amountIsParty}
            onChange={(m, v) => onChange({ ...value, fee_mode: m, fee_value: v })} />
        </>
      )}


      {showReceivedBy && (
        <div>
          <FieldTitle>اسم المُستلِم</FieldTitle>
          <Input
            disabled={disabled}
            value={value.received_by_name ?? ""}
            onChange={(e) => onChange({ ...value, received_by_name: e.target.value })}
            className="mt-1.5"
            placeholder="اسم الموظف الذي استلم"
          />
        </div>
      )}
    </div>
  );
}

export function emptyPaymentValue(method: PaymentMethod = "cash"): PaymentMethodValue {
  return { method, fee_amount: 0, total_with_fee: 0 };
}
