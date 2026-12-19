/** «على مَن يقع الفرق؟» — one choice (a branch in the bulk settlement, or one item). Migration 0379; the partner 0407;
 *  0415: the surplus goes to the employee (a bonus) / the partner (his profit) too — `surplus` is its value at cost. */
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FieldTitle } from "@/components/forms/Field";
import { BEARER_HINT, BEARER_LABEL, bearersFor, type BearerChoice } from "@/lib/countBearer";
import { formatEGP } from "@/lib/format";

const empCache = new Map<string, Promise<{ id: string; name: string }[]>>();
function branchEmployees(branchId: string) {
  if (!empCache.has(branchId)) empCache.set(branchId, Promise.resolve(
    supabase.from("employees").select("id, name").eq("branch_id", branchId).eq("is_active", true).order("name"))
    .then(({ data }) => (data ?? []) as { id: string; name: string }[], () => []));
  return empCache.get(branchId)!;
}

let partnersP: Promise<{ id: string; name: string }[]> | null = null;
function activePartners() {
  partnersP ??= Promise.resolve(supabase.from("equity_partners").select("id, name").eq("is_active", true).is("archived_at", null).order("name"))
    .then(({ data }) => (data ?? []) as { id: string; name: string }[], () => []);
  return partnersP;
}

export function BearerPicker({ value, onChange, branchId, shortage, hasShortage, surplus = 0, testId, compact }: {
  value: BearerChoice; onChange: (v: BearerChoice) => void; branchId: string; shortage: number; hasShortage: boolean; surplus?: number; testId: string; compact?: boolean;
}) {
  const [emps, setEmps] = useState<{ id: string; name: string }[]>([]);
  const [partners, setPartners] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { let on = true; branchEmployees(branchId).then((x) => { if (on) setEmps(x); }); return () => { on = false; }; }, [branchId]);
  useEffect(() => { let on = true; activePartners().then((x) => { if (on) setPartners(x); }); return () => { on = false; }; }, []);
  const options = bearersFor(hasShortage);
  // a surplus only: no way of deducting to choose — the server still keeps a mode, «مرة واحدة» needs no instalment
  const firstMode = hasShortage ? value.mode ?? "advance" : "penalty";
  return (
    <div className="space-y-2" data-testid={testId}>
      <div className={`grid gap-2 ${compact ? "grid-cols-1 sm:grid-cols-2" : options.length > 3 ? "sm:grid-cols-2" : "sm:grid-cols-3"}`} role="radiogroup">
        {options.map((b) => {
          const on = value.bearer === b;
          return (
            <button key={b} type="button" role="radio" aria-checked={on} data-testid={`${testId}-opt-${b}`}
              onClick={() => onChange(b === "employee" ? { bearer: b, mode: firstMode, monthly: value.monthly ?? (Math.round(shortage) || undefined),
                employeeId: value.employeeId, employeeName: value.employeeName }
                : b === "partner" ? { bearer: b, mode: firstMode, partnerId: value.partnerId, partnerName: value.partnerName } : { bearer: b })}
              className={`flex items-start gap-2 rounded-lg border p-2.5 text-right transition-colors ${on ? "border-primary bg-primary/5" : "bg-card hover:bg-muted/40"}`}>
              <span className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${on ? "border-primary" : "border-muted-foreground/60"}`}>
                {on && <span className="h-2 w-2 rounded-full bg-primary" />}</span>
              <span className="min-w-0"><span className="block text-sm font-bold leading-6">{BEARER_LABEL[b]}</span>
                <span className="block text-[11px] leading-5 text-muted-foreground">{BEARER_HINT[b]}</span></span>
            </button>
          );
        })}
      </div>
      {value.bearer === "employee" && (
        <div className="grid gap-3 rounded-lg border bg-muted/30 p-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <FieldTitle required>الموظف</FieldTitle>
            <Select value={value.employeeId ?? ""} onValueChange={(id) => onChange({ ...value, employeeId: id, employeeName: emps.find((e) => e.id === id)?.name })}>
              <SelectTrigger className="h-10" data-testid={`${testId}-employee`}><SelectValue placeholder="— اختر —" /></SelectTrigger>
              <SelectContent>{emps.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {hasShortage && <div className="space-y-1.5">
            <FieldTitle required>طريقة الخصم</FieldTitle>
            <Select value={value.mode ?? "advance"} onValueChange={(m) => onChange({ ...value, mode: m as BearerChoice["mode"] })}>
              <SelectTrigger className="h-10" data-testid={`${testId}-mode`}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="advance">سلفة بأقساط شهرية</SelectItem>
                <SelectItem value="penalty">جزاء مرة واحدة</SelectItem>
              </SelectContent>
            </Select>
          </div>}
          {!hasShortage ? null : value.mode !== "penalty" ? (
            <div className="space-y-1.5">
              <FieldTitle required>القسط الشهري</FieldTitle>
              <Input type="number" min={1} value={value.monthly ?? ""} onChange={(e) => onChange({ ...value, monthly: Number(e.target.value) || undefined })}
                className="h-10 tabular-nums" data-testid={`${testId}-monthly`} />
            </div>
          ) : <div className="self-end pb-2 text-xs leading-6 text-muted-foreground">يُخصم من مرتب شهر الاعتماد</div>}
          {hasShortage && <div className="text-xs leading-6 text-muted-foreground sm:col-span-2">
            العجز بالتكلفة: <b className="tabular-nums" dir="ltr">{formatEGP(shortage)}</b> — يُسجَّل على الموظف عند اعتماد الجرد، ويُلغى إذا اخترت «تعديل الجرد».
          </div>}
          {(surplus > 0 || !hasShortage) && <div className="text-xs leading-6 text-muted-foreground sm:col-span-2" data-testid={`${testId}-surplus`}>
            الزيادة بالتكلفة: <b className="tabular-nums" dir="ltr">{formatEGP(surplus)}</b> — تُسجَّل مكافأة للموظف تُصرف مع مرتب شهر الاعتماد،
            وتُلغى إذا اخترت «تعديل الجرد» ما دام المرتب لم يُصرف.
          </div>}
        </div>
      )}
      {value.bearer === "partner" && (
        <div className="grid gap-3 rounded-lg border bg-muted/30 p-3 sm:grid-cols-2" data-testid={`${testId}-partner-box`}>
          <div className="space-y-1.5">
            <FieldTitle required>الشريك</FieldTitle>
            <Select value={value.partnerId ?? ""} onValueChange={(id) => onChange({ ...value, partnerId: id, partnerName: partners.find((q) => q.id === id)?.name })}>
              <SelectTrigger className="h-10" data-testid={`${testId}-partner`}><SelectValue placeholder="— اختر —" /></SelectTrigger>
              <SelectContent>{partners.map((q) => <SelectItem key={q.id} value={q.id}>{q.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {hasShortage && <div className="space-y-1.5">
            <FieldTitle required>طريقة الخصم</FieldTitle>
            <Select value={value.mode ?? "advance"} onValueChange={(m) => onChange({ ...value, mode: m as BearerChoice["mode"] })}>
              <SelectTrigger className="h-10" data-testid={`${testId}-partner-mode`}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="advance">سلفة من أرباحه</SelectItem>
                <SelectItem value="penalty">خصم مرة واحدة من أرباحه</SelectItem>
              </SelectContent>
            </Select>
          </div>}
          {hasShortage && <div className="text-xs leading-6 text-muted-foreground sm:col-span-2">
            العجز بالتكلفة: <b className="tabular-nums" dir="ltr">{formatEGP(shortage)}</b> — يُسجَّل على الشريك عند اعتماد الجرد بدون حركة خزنة،
            ويُلغى إذا اخترت «تعديل الجرد» ما دام لم يُخصم من توزيع أرباح.
          </div>}
          {(surplus > 0 || !hasShortage) && <div className="text-xs leading-6 text-muted-foreground sm:col-span-2" data-testid={`${testId}-partner-surplus`}>
            الزيادة بالتكلفة: <b className="tabular-nums" dir="ltr">{formatEGP(surplus)}</b> — تُضاف إلى أرباح الشريك عند اعتماد الجرد بدون حركة خزنة،
            وتخرج من إيراد السنة، وتُلغى إذا اخترت «تعديل الجرد».
          </div>}
        </div>
      )}
    </div>
  );
}
