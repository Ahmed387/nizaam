/**
 * «تعديل بعد الاعتماد» (spec stocktake-phase5 §2, migration 0408 — owner only): one item of an approved count. The owner picks
 * what to change, answers «له تأثير على الأرقام؟», the effect date and the count date, and a reason; «ما سيحدث» is the server's
 * own result of the edit, run and rolled back (preview). Nothing is reversed: a quantity edit is the document «رقم الجرد/n».
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, PencilLine } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EffectBox, EffectLine, FormShell, ShellField } from "@/components/forms/FormShell";
import { DateTimeBoxes } from "@/components/forms/DateTimeBoxes";
import { BearerPicker } from "@/components/inventory/BearerPicker";
import { DEFAULT_BEARER } from "@/lib/countBearer";
import { DOC_KIND_LABEL, fetchCandidates, type Candidate } from "@/lib/countDocLink";
import { GAP_LABEL } from "@/lib/countVarianceReport";
import { cairoTodayDay } from "@/lib/cairoDate";
import { formatDateTime, formatEGP } from "@/lib/format";
import {
  EDIT_KIND_HINT, EDIT_KIND_LABEL, editProblem, impactOf, kindsFor, runEdit,
  type EditKind, type EditLine, type EditResult, type EditState,
} from "@/lib/countEdit";

const money = (x: number) => <span dir="ltr" className="inline-block tabular-nums">{formatEGP(x)}</span>;
const qty = (x: number | null | undefined) => <span dir="ltr" className="inline-block tabular-nums">{x == null ? "—" : x > 0 ? `+${x}` : x}</span>;

function Choice({ on, title, hint, onClick, testId }: { on: boolean; title: string; hint: string; onClick: () => void; testId: string }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onClick} data-testid={testId}
      className={`flex items-start gap-2 rounded-lg border p-2.5 text-right transition-colors ${on ? "border-primary bg-primary/5" : "bg-card hover:bg-muted/40"}`}>
      <span className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${on ? "border-primary" : "border-muted-foreground/60"}`}>
        {on && <span className="h-2 w-2 rounded-full bg-primary" />}</span>
      <span className="min-w-0"><span className="block text-sm font-bold leading-6">{title}</span>
        <span className="block text-[11px] leading-5 text-muted-foreground">{hint}</span></span>
    </button>
  );
}

export function CountEditDialog({ line, sessionId, branchId, countDay, others = [], onClose, onSaved }: {
  line: EditLine; sessionId: string; branchId: string; countDay: string;
  /** the other lines of this count with the opposite difference (the candidates of «نقل بين الأصناف») */
  others?: { code: string; name: string; diff: number }[];
  onClose: () => void; onSaved: () => void;
}) {
  const kinds = kindsFor(line);
  const [s, setS] = useState<EditState>({
    kind: "qty", impact: true, effectDate: cairoTodayDay(), countSession: sessionId, reason: "",
    actual: "", doc: null, bearer: DEFAULT_BEARER, approved: line.approved == null ? "" : String(line.approved), gapTo: "year",
    clearValue: false, note: "", otherCode: "", qty: "", costMode: "batch", unitCost: "", branchId: "", otherSession: "",
  });
  const set = (p: Partial<EditState>) => setS((x) => ({ ...x, ...p }));
  const [counts, setCounts] = useState<{ id: string; created_at: string }[]>([]);
  const [docs, setDocs] = useState<Candidate[] | null>(null);
  const [preview, setPreview] = useState<EditResult | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    supabase.from("inventory_sessions" as any).select("id, created_at").eq("branch_id", branchId).eq("status", "closed")
      .order("created_at", { ascending: false }).limit(50)
      .then(({ data }) => setCounts(((data as any[]) ?? []) as { id: string; created_at: string }[]));
  }, [branchId]);
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [otherCounts, setOtherCounts] = useState<{ id: string; created_at: string }[]>([]);
  useEffect(() => {
    if (s.kind !== "transfer" || branches.length) return;
    supabase.from("branches").select("id, name").order("name")
      .then(({ data }) => setBranches((((data as any[]) ?? []) as { id: string; name: string }[]).filter((b) => b.id !== branchId)));
  }, [s.kind, branches.length, branchId]);
  useEffect(() => {
    setOtherCounts([]);
    if (s.kind !== "transfer" || !s.branchId) return;
    supabase.from("inventory_sessions" as any).select("id, created_at").eq("branch_id", s.branchId).eq("status", "closed")
      .order("created_at", { ascending: false }).limit(20)
      .then(({ data }) => setOtherCounts(((data as any[]) ?? []) as { id: string; created_at: string }[]));
  }, [s.kind, s.branchId]);
  const pairs = others.filter((o) => o.code !== line.code && Math.sign(o.diff) === -Math.sign(line.diff));
  useEffect(() => {
    if (s.kind !== "link" || docs) return;
    fetchCandidates(line.id).then(setDocs).catch(() => setDocs([]));
  }, [s.kind, line.id, docs]);

  const problem = editProblem(s, line);
  const impact = impactOf(s);
  // «ما سيحدث» = the server's own answer: the edit is run and rolled back
  const key = JSON.stringify({ ...s, reason: "" });
  useEffect(() => {
    setPreview(null); setPreviewErr(null);
    if (!impact) return;
    const p = editProblem({ ...s, reason: s.reason || "-" }, line);
    if (p) return;
    const my = ++seq.current;
    setPreviewing(true);
    const t = setTimeout(() => {
      runEdit(sessionId, line.code, s, true)
        .then((r) => { if (my === seq.current) setPreview(r); })
        .catch((e) => { if (my === seq.current) setPreviewErr(e.message); })
        .finally(() => { if (my === seq.current) setPreviewing(false); });
    }, 450);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const save = async () => {
    setBusy(true);
    try {
      const r = await runEdit(sessionId, line.code, s, false);
      toast.success(r.doc ? `تم تسجيل التعديل — مستند ${r.doc}` : impactOf(s) ? "تم تسجيل التعديل" : "سُجّلت في سجل المالك");
      onSaved();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };

  const countLabel = (id: string) => {
    const c = counts.find((x) => x.id === id);
    return c ? `جرد ${formatDateTime(c.created_at)}${id === sessionId ? " (هذا الجرد)" : ""}` : "هذا الجرد";
  };
  const effects = useMemo(() => effectLines(preview), [preview]);

  return (
    <FormShell open onOpenChange={(v) => !v && onClose()} testId="count-edit" icon={<PencilLine className="h-5 w-5" />} tone="warning" wide
      title={`تعديل بعد الاعتماد — ${line.name}`} subtitle={`كود ${line.code}`}
      chips={[
        { label: "النظام", value: String(line.system) },
        { label: "المعدود", value: line.actual == null ? "—" : String(line.actual) },
        { label: "الفرق", value: <span dir="ltr">{qty(line.diff)}</span>, testId: "ce-diff" },
        { label: "قيمة الفرق", value: formatEGP(line.real) },
      ]}
      primaryLabel={impact ? "سجّل التعديل" : "سجّل في سجل المالك"} primaryTestId="ce-save" onPrimary={save} busy={busy}
      problem={problem ?? (impact && previewErr ? previewErr : null)} showProblem={(!!problem && problem !== "اكتب سبب التعديل") || !!previewErr}
      backLabel="إلغاء" reviewBranchId={branchId}
      review={() => ({
        title: `تعديل بعد الاعتماد — ${line.name}`,
        rows: [
          { label: "التعديل", value: EDIT_KIND_LABEL[s.kind] },
          { label: "له تأثير على الأرقام؟", value: impact ? "نعم" : "لا — للعلم فقط (سجل المالك)" },
          ...(impact ? [{ label: "تاريخ التأثير", value: s.effectDate }, { label: "تاريخ الجرد", value: countLabel(s.countSession) }] : []),
          { label: "السبب", value: s.reason.trim() || s.note.trim() },
        ],
        effects: effects.map((e) => ({ label: e.label, before: e.before, after: e.after, warn: e.warn })),
        note: impact ? "لا توجد حركة عكسية: الأرقام تتحرك بالفرق فقط، والسندات القديمة تتعدل في مكانها بنفس رقمها." : "لا يتغير أي رقم.",
        confirmLabel: "تأكيد وحفظ",
      })}>
      <div className="space-y-4">
        <ShellField label="ما الذي تريد تعديله؟" required>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" data-testid="ce-kind">
            {kinds.map((k: EditKind) => (
              <Choice key={k} on={s.kind === k} title={EDIT_KIND_LABEL[k]} hint={EDIT_KIND_HINT[k]} testId={`ce-kind-${k}`}
                onClick={() => set({ kind: k })} />
            ))}
          </div>
        </ShellField>

        {s.kind === "qty" && (
          <ShellField label="الكمية الفعلية الصحيحة" required hint={<>المعدود الآن {line.actual ?? "—"} — كمية النظام {line.system}</>}>
            <Input inputMode="numeric" dir="ltr" className="h-10 tabular-nums" value={s.actual} onChange={(e) => set({ actual: e.target.value })}
              placeholder={String(line.actual ?? 0)} data-testid="ce-actual" />
          </ShellField>
        )}

        {s.kind === "link" && (
          <ShellField label="المستند" required hint="المستندات التي صدرت لهذا الصنف في هذا الفرع بعد بداية الجرد ولم تُربط به">
            {docs === null ? <Loader2 className="h-4 w-4 animate-spin" /> : !docs.length ? (
              <div className="rounded-lg border p-3 text-sm text-muted-foreground">لا توجد مستندات لهذا الصنف بعد بداية الجرد.</div>
            ) : (
              <Select value={s.doc ? `${s.doc.kind}:${s.doc.id}` : ""} onValueChange={(v) => {
                const c = docs.find((d) => `${d.kind}:${d.doc_id}` === v);
                if (c) set({ doc: { kind: c.kind, id: c.doc_id, number: c.number, effect: Number(c.effect) } });
              }}>
                <SelectTrigger className="h-10" data-testid="ce-doc"><SelectValue placeholder="— اختر —" /></SelectTrigger>
                <SelectContent>{docs.map((d) => (
                  <SelectItem key={`${d.kind}:${d.doc_id}`} value={`${d.kind}:${d.doc_id}`}>
                    {DOC_KIND_LABEL[d.kind]} {d.number ?? ""} — {formatDateTime(d.at)} — أثره {Number(d.effect) > 0 ? `+${d.effect}` : d.effect}
                  </SelectItem>))}
                </SelectContent>
              </Select>
            )}
          </ShellField>
        )}

        {s.kind === "bearer" && (
          <ShellField label="من يتحمل الفرق" required>
            <BearerPicker value={s.bearer} onChange={(b) => set({ bearer: b })} branchId={branchId} shortage={line.diff < 0 ? line.real : 0}
              hasShortage={line.diff < 0} surplus={line.diff > 0 ? line.real : 0} testId="ce-bearer" compact />
          </ShellField>
        )}

        {s.kind === "value" && (
          <>
            <ShellField label="القيمة المعتمدة" required hint={<>من 0 حتى {money(line.real)}{line.approved != null && " — أو إرجاع القيمة الحقيقية"}</>}>
              <Input inputMode="decimal" dir="ltr" className="h-10 tabular-nums" value={s.clearValue ? "" : s.approved} disabled={s.clearValue}
                onChange={(e) => set({ approved: e.target.value })} placeholder={String(line.real)} data-testid="ce-approved" />
            </ShellField>
            {line.approved != null && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={s.clearValue} onChange={(e) => set({ clearValue: e.target.checked })} data-testid="ce-clear" />
                إرجاع القيمة الحقيقية
              </label>
            )}
            {!s.clearValue && (
              <ShellField label="الفرق بين القيمتين يروح على" required>
                <div className="grid gap-2 sm:grid-cols-2" role="radiogroup">
                  {(["year", "prior"] as const).map((k) => (
                    <Choice key={k} on={s.gapTo === k} title={GAP_LABEL[k]} testId={`ce-gap-${k}`} onClick={() => set({ gapTo: k })}
                      hint={k === "year" ? "يبقى في «فروقات الجرد» ويقلل ربح السنة" : "لا يلمس ربح السنة"} />
                  ))}
                </div>
              </ShellField>
            )}
          </>
        )}

        {s.kind === "move" && (
          <>
            <ShellField label={line.diff < 0 ? "الصنف الذي عُدّت القطع تحته (فيه زيادة)" : "الصنف الذي نقصت منه القطع (فيه عجز)"} required
              hint="من نفس الجرد، فرقه عكس فرق هذا الصنف">
              {!pairs.length ? (
                <div className="rounded-lg border p-3 text-sm text-muted-foreground">لا يوجد صنف في هذا الجرد بفرق عكس فرق هذا الصنف.</div>
              ) : (
                <Select value={s.otherCode} onValueChange={(v) => set({ otherCode: v })}>
                  <SelectTrigger className="h-10" data-testid="ce-other"><SelectValue placeholder="— اختر —" /></SelectTrigger>
                  <SelectContent>{pairs.map((o) => (
                    <SelectItem key={o.code} value={o.code}>{o.code} — {o.name} (الفرق {o.diff > 0 ? `+${o.diff}` : o.diff})</SelectItem>))}
                  </SelectContent>
                </Select>
              )}
            </ShellField>
            <ShellField label="تكلفة القطع المنقولة" required>
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup">
                {([["batch", "بتكلفة دفعاتها الحقيقية", "سعر شراء الدفعات التي خرجت منها"], ["carry", "بتكلفة الصنف الخارج", "لا ربح ولا خسارة"], ["own", "بتكلفة الصنف الصحيح", "الفرق ربح أو خسارة جرد"],
                   ["custom", "تكلفة أحددها", "اكتب تكلفة القطعة"]] as const).map(([k, t, h]) => (
                  <Choice key={k} on={s.costMode === k} title={t} hint={h} testId={`ce-cost-${k}`} onClick={() => set({ costMode: k })} />
                ))}
              </div>
            </ShellField>
            {s.costMode === "custom" && (
              <ShellField label="تكلفة القطعة" required>
                <Input inputMode="decimal" dir="ltr" className="h-10 tabular-nums" value={s.unitCost} onChange={(e) => set({ unitCost: e.target.value })} data-testid="ce-unit" />
              </ShellField>
            )}
          </>
        )}

        {s.kind === "transfer" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <ShellField label={line.diff < 0 ? "الفرع الذي ذهبت إليه القطع" : "الفرع الذي جاءت منه القطع"} required>
              <Select value={s.branchId} onValueChange={(v) => set({ branchId: v, otherSession: "" })}>
                <SelectTrigger className="h-10" data-testid="ce-branch"><SelectValue placeholder="— اختر —" /></SelectTrigger>
                <SelectContent>{branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
              </Select>
            </ShellField>
            <ShellField label="جرد الفرع الآخر" hint="اختره إذا كان جرده المعتمد فيه الفرق المقابل، ليتعدل معه">
              <Select value={s.otherSession || "none"} onValueChange={(v) => set({ otherSession: v === "none" ? "" : v })} disabled={!s.branchId}>
                <SelectTrigger className="h-10" data-testid="ce-other-count"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">بدون — تحويل فقط</SelectItem>
                  {otherCounts.map((c) => <SelectItem key={c.id} value={c.id}>جرد {formatDateTime(c.created_at)}</SelectItem>)}
                </SelectContent>
              </Select>
            </ShellField>
          </div>
        )}

        {(s.kind === "move" || s.kind === "transfer") && (
          <ShellField label="عدد القطع" required hint={<>حتى {Math.abs(line.diff)} — فرق هذا الصنف</>}>
            <Input inputMode="numeric" dir="ltr" className="h-10 tabular-nums" value={s.qty} onChange={(e) => set({ qty: e.target.value })} data-testid="ce-qty" />
          </ShellField>
        )}

        {s.kind === "move" || s.kind === "transfer" ? null : s.kind === "note" ? (
          <ShellField label="الملاحظة" required hint="تُحفظ في سجل المالك فقط، ولا تغيّر أي رقم">
            <Input value={s.note} onChange={(e) => set({ note: e.target.value })} data-testid="ce-note" />
          </ShellField>
        ) : (
          <ShellField label="له تأثير على الأرقام؟" required>
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" data-testid="ce-impact">
              <Choice on={s.impact} title="نعم" hint="الأرقام تتحرك بتاريخ التأثير، والسجل يظهر لكل من يرى الجرد" testId="ce-impact-yes" onClick={() => set({ impact: true })} />
              <Choice on={!s.impact} title="لا — للعلم فقط" hint="سطر في سجل المالك فقط، لا يتغير أي رقم" testId="ce-impact-no" onClick={() => set({ impact: false })} />
            </div>
          </ShellField>
        )}

        {impact && (
          <div className="grid gap-4 sm:grid-cols-2">
            <DateTimeBoxes date={s.effectDate} onDate={(d) => set({ effectDate: d })} min={countDay} testId="ce-date" dateLabel="تاريخ التأثير" required
              note="من يوم الجرد حتى اليوم — القديم يعيد حساب تكلفة المبيعات بعده" />
            <ShellField label="تاريخ الجرد" required hint="الجرد المعتمد للفرع الذي يُربط به التعديل">
              <Select value={s.countSession} onValueChange={(v) => set({ countSession: v })}>
                <SelectTrigger className="h-10" data-testid="ce-count"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {!counts.some((c) => c.id === sessionId) && <SelectItem value={sessionId}>هذا الجرد</SelectItem>}
                  {counts.map((c) => <SelectItem key={c.id} value={c.id}>{countLabel(c.id)}</SelectItem>)}
                </SelectContent>
              </Select>
            </ShellField>
          </div>
        )}

        <ShellField label="سبب التعديل" required={s.kind !== "note"}>
          <Input value={s.reason} onChange={(e) => set({ reason: e.target.value })} placeholder="مثلًا: وُجدت قطعة في المخزن الخلفي" data-testid="ce-reason" />
        </ShellField>

        <EffectBox testId="ce-effect" note={!impact ? "لا يتغير أي رقم — سطر في سجل المالك فقط."
          : previewing ? "جارٍ الحساب…" : previewErr ? previewErr : !preview ? "أكمل البيانات لتظهر الأرقام."
          : "لا توجد حركة عكسية: الأرقام تتحرك بالفرق فقط، والسندات القديمة تتعدل في مكانها بنفس رقمها."}>
          {impact && effects.map((e, i) => <EffectLine key={i} label={e.label} before={e.before} after={e.after} warn={e.warn} />)}
          {!impact && <EffectLine label="الأرقام" before="كما هي" after="لا تتغير" />}
        </EffectBox>
      </div>
    </FormShell>
  );
}

/** «قبل ← بعد» from the server's preview */
export function effectLines(r: EditResult | null): { label: string; before: string; after: string; warn?: boolean }[] {
  if (!r) return [];
  const out: { label: string; before: string; after: string; warn?: boolean }[] = [];
  const b = r.before ?? {}, a = r.after ?? {};
  if (r.kind === "qty" || r.kind === "link") {
    out.push({ label: "فرق الصنف", before: String(b.difference ?? "—"), after: String(a.difference ?? "—") });
    if (r.line) {
      out.push({ label: "رصيد الصنف في الفرع", before: String(r.line.stock_before), after: String(r.line.stock_after) });
      if (r.doc) out.push({ label: "مستند المخزون", before: "—", after: r.doc });
    }
  }
  if (r.kind === "move" || r.kind === "transfer") {
    out.push({ label: "فرق الصنف", before: String(b.difference ?? "—"), after: String(a.difference ?? "—") });
    out.push(r.kind === "move"
      ? { label: "نقل بين الأصناف", before: "—", after: `${a.qty} من ${a.from_code} إلى ${a.to_code}` }
      : { label: "تحويل", before: "—", after: `${a.qty} ${a.direction === "out" ? "إلى" : "من"} ${a.branch}` });
  }
  if (r.kind === "bearer") out.push({ label: "من يتحمل الفرق", before: b.who || bearerWord(b.bearer), after: a.who || bearerWord(a.bearer), warn: true });
  if (r.kind === "value") out.push({ label: "القيمة المعتمدة", before: b.approved == null ? "الحقيقية" : formatEGP(Number(b.approved)), after: a.approved == null ? "الحقيقية" : formatEGP(Number(a.approved)), warn: true });
  for (const x of r.bearers?.records ?? []) {
    const what = x.mode === "bonus" ? " — مكافأة الزيادة" : x.mode === "credit" ? " — الزيادة على أرباحه" : "";
    out.push({ label: `${x.doc} — ${x.who}${what}${x.new ? " (سند جديد)" : x.cancelled ? " (يُلغى)" : " (نفس السند)"}`, before: formatEGP(x.from), after: formatEGP(x.to), warn: true });
  }
  for (const l of r.bearers?.lines ?? []) {
    out.push({ label: `قيد الفرق — ${l.name}`, before: "0", after: l.debit ? `مدين ${formatEGP(l.debit)}` : `دائن ${formatEGP(l.credit)}` });
  }
  if (r.recost && r.recost.lines_recosted) out.push({ label: "سطور مبيعات اتعاد حساب تكلفتها", before: "—", after: String(r.recost.lines_recosted) });
  return out;
}

const bearerWord = (k?: string) => ({ year: "السنة الحالية", prior: "أرباح السنوات السابقة", employee: "موظف", partner: "شريك" } as Record<string, string>)[k ?? ""] ?? "—";
