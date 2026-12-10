import { useEffect, useMemo, useState } from "react";
import { Layers, AlertTriangle, ChevronDown, ChevronLeft } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { FormShell, EffectBox, EffectLine, ShellField } from "@/components/forms/FormShell";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { formatEGP } from "@/lib/format";
import { bulkSummary, type CompareRow } from "@/lib/countCompare";

/**
 * «تسوية جماعية» (owner 2026-12-10 «تسوية جماعية وتحسبلي لكل فرع»): every shortage / surplus of the comparison, per
 * branch, valued at the branch row's average cost, with the transfers still to do listed first. PROTOTYPE for the
 * owner's pictures — the save is decided by him: (أ) record the decisions / (ب) record + approve the counts now.
 */
interface Props {
  rows: CompareRow[];
  branches: { id: string; name: string }[];
  productOf: (branch: string, code: string) => string | undefined;
  isOwner: boolean;
  onClose: () => void;
}

export function BulkSettleDialog({ rows, branches, productOf, isOwner, onClose }: Props) {
  const [cost, setCost] = useState<Record<string, number> | null>(null);
  const [picked, setPicked] = useState<Record<string, boolean>>(() => Object.fromEntries(branches.map((b) => [b.id, true])));
  const [mode, setMode] = useState<"record" | "approve">("record");
  const [open, setOpen] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  const ids = useMemo(() => {
    const s = new Set<string>();
    for (const r of rows) for (const x of [...r.shortages, ...r.surpluses]) { const p = productOf(x.branch, r.code); if (p) s.add(p); }
    return [...s];
  }, [rows, productOf]);
  useEffect(() => {
    if (!ids.length) { setCost({}); return; }
    supabase.from("products").select("id, avg_cost, cost_price").in("id", ids)
      .then(({ data }) => setCost(Object.fromEntries((data ?? []).map((p: any) => [p.id, Number(p.avg_cost) || Number(p.cost_price) || 0]))));
  }, [ids]);

  const sum = useMemo(() => bulkSummary(rows, branches.map((b) => b.id), (b, c) => cost?.[productOf(b, c) ?? ""] ?? 0), [rows, branches, cost, productOf]);
  const chosen = sum.branches.filter((b) => picked[b.branch] && (b.shortages.length || b.surpluses.length));
  const tot = chosen.reduce((t, b) => ({ s: t.s + b.shortValue, o: t.o + b.overValue, n: t.n + b.shortages.length + b.surpluses.length }), { s: 0, o: 0, n: 0 });
  const nameOf = (id: string) => branches.find((b) => b.id === id)?.name ?? "";
  const short = (id: string) => nameOf(id).replace(/^(معرض|مكتب ومخزن)\s+/, "").replace(/\s+مجمع المحاكم$/, "");
  const money = (n: number) => <span className="tabular-nums" dir="ltr">{formatEGP(n)}</span>;

  return (
    <FormShell open onOpenChange={(v) => !v && onClose()} testId="cc-bulk" wide icon={<Layers className="h-5 w-5" />} tone="warning"
      title="تسوية جماعية" subtitle={`${branches.length} فروع — ${sum.branches.reduce((s, b) => s + b.shortages.length + b.surpluses.length, 0)} سطر فيه فرق`}
      primaryLabel={!isOwner ? "أرسل لصاحب الشركة للموافقة" : mode === "approve" ? "سوِّ واعتمد الجرد الآن" : "سجّل التسوية"}
      onPrimary={onClose} problem={!chosen.length ? "اختر فرعًا واحدًا على الأقل" : reason.trim() ? null : "اكتب السبب"} showProblem={false} backLabel="رجوع">
      <div className="space-y-4">
        {sum.moves.length > 0 && (
          <section className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm" data-testid="cc-bulk-moves">
            <div className="mb-1 flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4 text-warning" /> {sum.moves.length} نقل لم يُنفَّذ بعد — نفّذه أولًا (النقل ليس خسارة)</div>
            {sum.moves.map((m) => <div key={m.code + m.from} className="text-xs leading-6">• {m.code} {m.name.slice(0, 40)} — {m.qty} من {short(m.from)} إلى {short(m.to)}</div>)}
            <div className="text-[11px] text-muted-foreground">الأرقام أدناه محسوبة بعد هذا النقل — التسوية الجماعية لا تنفّذه.</div>
          </section>
        )}

        <section className="overflow-hidden rounded-xl border" data-testid="cc-bulk-branches">
          <table className="w-full text-sm" data-no-resize>
            <thead className="bg-muted/50 text-xs text-muted-foreground"><tr>
              <th className="w-8 p-2"></th><th className="p-2 text-start">الفرع</th>
              <th className="p-2">العجز</th><th className="p-2">الزيادة</th><th className="p-2">الصافي على الربح</th>
            </tr></thead>
            <tbody>
              {sum.branches.map((b) => {
                const has = b.shortages.length + b.surpluses.length > 0;
                return (
                  <>
                    <tr key={b.branch} className="border-t">
                      <td className="p-2 text-center"><Checkbox checked={!!picked[b.branch] && has} disabled={!has} onCheckedChange={(v) => setPicked((p) => ({ ...p, [b.branch]: !!v }))} /></td>
                      <td className="p-2"><button className="flex items-center gap-1 font-semibold" onClick={() => setOpen(open === b.branch ? null : b.branch)} data-testid={`cc-bulk-open-${b.branch}`}>
                        {open === b.branch ? <ChevronDown className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}{short(b.branch)}</button>
                        {b.noCost > 0 && <span className="block text-[11px] text-warning">{b.noCost} صنف بلا تكلفة — يُحسب 0</span>}</td>
                      <td className="p-2 text-center text-destructive">{b.shortages.length} صنف · {b.shortQty} قطعة<div className="font-semibold">−{money(b.shortValue)}</div></td>
                      <td className="p-2 text-center text-success">{b.surpluses.length} صنف · {b.overQty} قطعة<div className="font-semibold">+{money(b.overValue)}</div></td>
                      <td className={`p-2 text-center font-bold ${b.net < 0 ? "text-destructive" : "text-success"}`}>{b.net < 0 ? "−" : "+"}{money(Math.abs(b.net))}</td>
                    </tr>
                    {open === b.branch && (
                      <tr key={b.branch + "-items"} className="bg-muted/30"><td></td><td colSpan={4} className="p-2">
                        <table className="w-full text-xs" data-no-resize><thead className="text-muted-foreground"><tr><th className="p-1 text-start">الكود</th><th className="p-1 text-start">الصنف</th><th className="p-1">الكمية</th><th className="p-1">متوسط التكلفة</th><th className="p-1">القيمة</th></tr></thead>
                          <tbody>
                            {[...b.shortages.map((x) => ({ ...x, s: -1 })), ...b.surpluses.map((x) => ({ ...x, s: 1 }))].sort((x, y) => y.value - x.value).map((x) => (
                              <tr key={x.code + x.s} className="border-t">
                                <td className="p-1 tabular-nums">{x.code}</td><td className="max-w-[260px] truncate p-1" title={x.name}>{x.name}</td>
                                <td className={`p-1 text-center font-semibold ${x.s < 0 ? "text-destructive" : "text-success"}`} dir="ltr">{x.s < 0 ? "−" : "+"}{x.qty}</td>
                                <td className="p-1 text-center">{money(x.cost)}</td>
                                <td className={`p-1 text-center ${x.s < 0 ? "text-destructive" : "text-success"}`}>{x.s < 0 ? "−" : "+"}{money(x.value)}</td>
                              </tr>))}
                          </tbody></table>
                      </td></tr>
                    )}
                  </>
                );
              })}
              <tr className="border-t-2 bg-muted/40 font-bold">
                <td></td><td className="p-2">الإجمالي ({chosen.length} فرع)</td>
                <td className="p-2 text-center text-destructive">−{money(tot.s)}</td>
                <td className="p-2 text-center text-success">+{money(tot.o)}</td>
                <td className={`p-2 text-center ${tot.o - tot.s < 0 ? "text-destructive" : "text-success"}`}>{tot.o - tot.s < 0 ? "−" : "+"}{money(Math.abs(tot.o - tot.s))}</td>
              </tr>
            </tbody>
          </table>
        </section>

        <section className="grid gap-2 sm:grid-cols-2" data-testid="cc-bulk-mode">
          {([["record", "(أ) سجّل القرار فقط", "تُعلَّم كل الأصناف «تقرّر: تُسوّى مع الاعتماد». لا تتغير الكميات ولا الأموال إلا عند اعتماد جرد كل فرع."],
             ["approve", "(ب) سجّل واعتمد الجرد الآن", "يُعتمد جرد الفروع المختارة الآن: تُعدَّل الكميات، ويُسجَّل مستند تسوية وقيد بتاريخ اليوم. لا يمكن التراجع."]] as const).map(([k, t, d]) => (
            <button key={k} onClick={() => setMode(k)} data-testid={`cc-bulk-mode-${k}`}
              className={`rounded-xl border p-3 text-start text-sm ${mode === k ? "border-primary bg-primary/5 ring-1 ring-primary" : "bg-card"}`}>
              <div className="font-semibold">{t}</div><div className="mt-1 text-xs text-muted-foreground leading-5">{d}</div>
            </button>
          ))}
        </section>

        <EffectBox testId="cc-bulk-effect">
          {chosen.map((b) => (
            <EffectLine key={b.branch} label={short(b.branch)} before={`${b.shortages.length + b.surpluses.length} صنف`}
              after={mode === "approve" ? <>يُعتمد الجرد — «فروقات الجرد» {b.net < 0 ? "خسارة" : "مكسب"} {money(Math.abs(b.net))} بتاريخ اليوم</>
                : <>تقرّر — «فروقات الجرد» {b.net < 0 ? "خسارة" : "مكسب"} {money(Math.abs(b.net))} عند اعتماد جرده</>} warn={b.net < 0} />
          ))}
          {!isOwner && <EffectLine label="الموافقة" before="طلب واحد لصاحب الشركة" after="بملخص كل فرع وقائمة الأصناف" />}
        </EffectBox>

        <ShellField label="السبب (لكل الأصناف)" required>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثلًا: جرد نهاية السنة — الفروقات بعد مراجعة المدير" data-testid="cc-bulk-reason" />
        </ShellField>
      </div>
    </FormShell>
  );
}
