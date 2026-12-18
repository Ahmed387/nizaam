/**
 * «القيمة المعتمدة» (spec stocktake-review §5.2 ب, migration 0407 — owner only, reason required): the value of an item's
 * difference that its bearer (an employee, a partner or prior years) is charged, at most the real value. Quantities and
 * the stock value never change; the owner picks where the gap between the two values goes (card 2026-12-17 «اختار كل مرة»).
 */
import { useState } from "react";
import { BadgeCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EffectBox, EffectLine, FormShell, ShellField } from "@/components/forms/FormShell";
import { formatEGP } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import { approvedEffect, approvedProblem, GAP_LABEL, SIDE_LABEL, type VOverride, type VRow } from "@/lib/countVarianceReport";

const money = (x: number) => <span dir="ltr" className="inline-block tabular-nums">{formatEGP(x)}</span>;

export function ApprovedValueDialog({ row, sessionId, branchId, onClose, onSaved }: {
  row: VRow; sessionId: string; branchId: string; onClose: () => void; onSaved: () => void;
}) {
  const real = Math.round(Math.abs(row.value) * 100) / 100;
  const [text, setText] = useState(row.approved == null ? "" : String(row.approved));
  const [gapTo, setGapTo] = useState<VOverride["gap_to"]>(row.gapTo ?? "year");
  const [reason, setReason] = useState(row.approvedReason ?? "");
  const [busy, setBusy] = useState(false);
  const approved = Number(text.replace(/,/g, "")) || 0;
  const valueProblem = approvedProblem(text, real);
  const problem = valueProblem ?? (!reason.trim() ? "اكتب السبب" : null);
  const fx = approvedEffect(real, approved, gapTo, row.bearerKey);

  const save = async (clear = false) => {
    setBusy(true);
    const { error } = await (supabase.rpc as any)("count_set_value", {
      p_session: sessionId, p_code: row.code, p_approved: clear ? null : approved, p_reason: clear ? null : reason.trim(), p_gap_to: gapTo,
    });
    setBusy(false);
    if (error) { toast.error(rpcErrorText(error)); return; }
    toast.success(clear ? "رجعت القيمة الحقيقية" : "اتحفظت القيمة المعتمدة");
    onSaved();
  };

  return (
    <FormShell open onOpenChange={(v) => !v && onClose()} testId="approved-value" icon={<BadgeCheck className="h-5 w-5" />} tone="warning"
      title={`القيمة المعتمدة — ${row.name}`} subtitle={`كود ${row.code}`}
      chips={[
        { label: SIDE_LABEL[row.side], value: `${Math.abs(row.diff)} قطعة` },
        { label: "القيمة الحقيقية", value: formatEGP(real), testId: "av-real" },
        { label: "من يتحمل الفرق", value: row.bearerLabel || "—" },
      ]}
      primaryLabel="احفظ القيمة المعتمدة" primaryTestId="av-save" onPrimary={() => save(false)} busy={busy} problem={problem}
      showProblem={!!text.trim() && !!valueProblem} backLabel="إلغاء" reviewBranchId={branchId}
      review={() => ({
        title: `القيمة المعتمدة — ${row.name}`,
        rows: [
          { label: "الصنف", value: `${row.name} (كود ${row.code})` },
          { label: "من يتحمل الفرق", value: row.bearerLabel || "—" },
          { label: "الفرق بين القيمتين يروح على", value: fx.gapLabel },
          { label: "السبب", value: reason.trim() },
        ],
        effects: [
          { label: "على من يتحمل الفرق", before: formatEGP(real), after: formatEGP(fx.charged), warn: true },
          { label: `الفرق على ${fx.gapLabel}`, before: formatEGP(0), after: formatEGP(fx.gap) },
          { label: "الكميات وقيمة المخزون", before: "كما هي", after: "لا تتغير" },
        ],
        note: fx.noEffect ? "الفرق حاليًا على السنة الحالية — القيمة المعتمدة تُطبَّق فقط لو اخترت موظفًا أو شريكًا أو أرباح السنوات السابقة." : "تُطبَّق عند اعتماد الجرد.",
        confirmLabel: "تأكيد وحفظ",
      })}
      footerExtra={row.approved != null ? (
        <Button type="button" variant="outline" disabled={busy} onClick={() => save(true)} data-testid="av-clear">رجّع القيمة الحقيقية</Button>
      ) : undefined}>
      <div className="space-y-4">
        <ShellField label="القيمة المعتمدة" required hint={<>من 0 حتى {money(real)}</>}>
          <Input inputMode="decimal" className="h-10 tabular-nums" dir="ltr" value={text} onChange={(e) => setText(e.target.value)}
            placeholder={String(real)} data-testid="av-value" />
        </ShellField>
        <ShellField label="الفرق بين القيمتين يروح على" required>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" data-testid="av-gap">
            {(Object.keys(GAP_LABEL) as VOverride["gap_to"][]).map((k) => {
              const on = gapTo === k;
              return (
                <button key={k} type="button" role="radio" aria-checked={on} onClick={() => setGapTo(k)} data-testid={`av-gap-${k}`}
                  className={`flex items-start gap-2 rounded-lg border p-2.5 text-right transition-colors ${on ? "border-primary bg-primary/5" : "bg-card hover:bg-muted/40"}`}>
                  <span className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${on ? "border-primary" : "border-muted-foreground/60"}`}>
                    {on && <span className="h-2 w-2 rounded-full bg-primary" />}</span>
                  <span className="min-w-0"><span className="block text-sm font-bold leading-6">{GAP_LABEL[k]}</span>
                    <span className="block text-[11px] leading-5 text-muted-foreground">
                      {k === "year" ? "يبقى في «فروقات الجرد» ويقلل ربح السنة" : "لا يلمس ربح السنة — يُحمَّل على أرباح السنوات السابقة"}</span></span>
                </button>
              );
            })}
          </div>
        </ShellField>
        <ShellField label="السبب" required>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثلًا: القطعة كانت تالفة وقيمتها الفعلية أقل" data-testid="av-reason" />
        </ShellField>
        <EffectBox testId="av-effect" note={fx.noEffect
          ? "الفرق حاليًا على السنة الحالية — القيمة المعتمدة تُطبَّق فقط لو اخترت موظفًا أو شريكًا أو أرباح السنوات السابقة."
          : "تُطبَّق عند اعتماد الجرد، وتُلغى مع «تعديل الجرد»."}>
          <EffectLine label="على من يتحمل الفرق" before={money(real)} after={money(fx.charged)} warn />
          <EffectLine label={`الفرق على ${fx.gapLabel}`} before={money(0)} after={money(fx.gap)} />
          <EffectLine label="الكميات وقيمة المخزون" before="كما هي" after="لا تتغير" />
        </EffectBox>
      </div>
    </FormShell>
  );
}
