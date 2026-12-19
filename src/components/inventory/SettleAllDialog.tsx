/**
 * «تسوية جماعية» on «تقرير فروقات الجرد» (0412, owner «نفذ» 2026-12-19): the approval of the whole count in one step.
 * The window lists the items below zero at the opening with the owner's choice for each (0414 «انا احدد»), then the items
 * that had an operation after the count — what was counted and when, what happened after, what the stock is now and what
 * it will be. «راجع قبل التنفيذ» shows exactly what the approval writes (0414 «تمام ونفذ»): the server runs the approval
 * and rolls it back (`count_settle_dry_run`) — every item before → after, the stock document, every journal entry with its
 * accounts, the advances / penalties / partner rows of «من يتحمل الفرق», and where each of them shows in the system.
 * «على مَن يقع الفرق؟» (owner 2026-12-19 «فين تحديد على من تكون العجز او الزيادة اللى اتفقنا عليها»): the owner picks it here
 * for the whole branch, and may give one item its own choice; each choice is saved on the count at once (`count_set_bearer`)
 * so «راجع قبل التنفيذ» already shows the advances / penalties / bonuses / partner rows it makes.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { History, Scale, TriangleAlert, UserRound } from "lucide-react";
import { toast } from "sonner";
import { FormShell, EffectBox, EffectLine } from "@/components/forms/FormShell";
import { formatDateTime, formatEGP } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import type { ReviewSpec } from "@/lib/review";
import { supabase } from "@/integrations/supabase/client";
import { BearerPicker } from "@/components/inventory/BearerPicker";
import { BEARER_LABEL, DEFAULT_BEARER, bearerProblem, bearerText, saveBearer, useBearerAvailable, type BearerChoice } from "@/lib/countBearer";
import {
  bearerLines, drySummary, fetchDryRun, fetchSettlePreview, MOVE_WORD, movedItems, moveText, NEGATIVE_HINT, NEGATIVE_LABEL, NEGATIVE_MODES,
  negativeItems, negativesMissing, openReal, setNegativeMode, settleAll, type BearerOfCode, type DryRun, type NegativeMode, type SettleItem,
  type SettleMove, type SettlePreview,
} from "@/lib/countSettle";

const signed = (x: number) => <span dir="ltr" className="tabular-nums">{x > 0 ? `+${x}` : x}</span>;
/** one line per item (a table row holds one line): the moves after the count, the ones before it marked «قبل العدّ» */
const oneMove = (m: SettleMove, k: string, before?: boolean) => (
  <span key={k} className={before ? "text-muted-foreground" : undefined}>
    {before ? "قبل العدّ: " : ""}{MOVE_WORD[m.kind] ?? m.kind}{m.doc_number ? <> <bdi>{m.doc_number}</bdi></> : null} {signed(m.effect)}
  </span>);
const movesLine = (i: SettleItem) => {
  const parts = [...i.before.map((m, k) => oneMove(m, `b${k}`, true)), ...i.after.map((m, k) => oneMove(m, `a${k}`))];
  return parts.flatMap((x, k) => (k ? [<span key={`s${k}`}>، </span>, x] : [x]));
};
const movesTitle = (i: SettleItem) => [
  ...i.before.map((m) => `${moveText(m)} — ${formatDateTime(m.doc_at)} — قبل عدّ الصنف، ليست فرقًا`),
  ...i.after.map((m) => `${moveText(m)} — ${formatDateTime(m.doc_at)}`),
].join("\n");
const money = (x: number) => formatEGP(x);

/** a row of «من يتحمل الفرق» saved on the count (`count_bearers_of`); code null = the whole branch */
type SavedBearer = { code: string | null; bearer: BearerChoice["bearer"]; employee_id: string | null; employee: string | null;
  partner_id?: string | null; partner?: string | null; mode: BearerChoice["mode"] | null; monthly: number | null };
const toChoice = (b?: SavedBearer): BearerChoice => (!b ? DEFAULT_BEARER : {
  bearer: b.bearer, employeeId: b.employee_id ?? undefined, employeeName: b.employee ?? undefined, partnerId: b.partner_id ?? undefined,
  partnerName: b.partner ?? undefined, mode: b.mode ?? undefined, monthly: b.monthly ?? undefined,
});
const sameChoice = (a: BearerChoice, b: BearerChoice) => a.bearer === b.bearer && (a.employeeId ?? null) === (b.employeeId ?? null)
  && (a.partnerId ?? null) === (b.partnerId ?? null) && (a.mode ?? null) === (b.mode ?? null) && (Number(a.monthly) || 0) === (Number(b.monthly) || 0);

export function SettleAllDialog({ sessionId, branchId, isOwner = false, open, onOpenChange, bearerOf: reportBearerOf, stockValue, onDone }: {
  sessionId: string; branchId?: string; isOwner?: boolean; open: boolean; onOpenChange: (v: boolean) => void; bearerOf: BearerOfCode;
  /** «تكلفة البضاعة المتاحة حاليًا» of the report (the count's items in the branch) */
  stockValue: number; onDone: () => void;
}) {
  const [p, setP] = useState<SettlePreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dry, setDry] = useState<DryRun | null>(null);
  const [dryErr, setDryErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  // «على مَن يقع الفرق؟» — the owner's (count_set_bearer is the owner's on the server too)
  const canBearer = useBearerAvailable(isOwner && !!branchId && open);
  const [saved, setSaved] = useState<SavedBearer[] | null>(null);
  const [branchChoice, setBranchChoice] = useState<BearerChoice>(DEFAULT_BEARER);
  const [itemsOpen, setItemsOpen] = useState(false);
  const [itemEdit, setItemEdit] = useState<{ code: string; choice: BearerChoice } | null>(null);
  const saveTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    fetchSettlePreview(sessionId).then(setP).catch((e) => { toast.error(rpcErrorText(e)); onOpenChange(false); }).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sessionId, reload]);
  useEffect(() => { if (!open) { setP(null); setDry(null); setDryErr(null); setSaved(null); setItemEdit(null); setItemsOpen(false); } }, [open]);
  useEffect(() => {
    if (!open || !canBearer) return;
    let live = true;
    Promise.resolve((supabase.rpc as any)("count_bearers_of", { p_session: sessionId })).then(({ data, error }: any) => {
      if (!live || error) return;
      const rows = (data ?? []) as SavedBearer[];
      setSaved(rows);
      setBranchChoice((c) => (rows.length || c === DEFAULT_BEARER ? toChoice(rows.find((r) => r.code == null)) : c));
    });
    return () => { live = false; };
  }, [open, canBearer, sessionId, reload]);

  /** the branch's choice is saved by itself once it is complete (a short pause for the instalment being typed) */
  const savedBranch = useMemo(() => toChoice(saved?.find((r) => r.code == null)), [saved]);
  const branchIssue = canBearer ? bearerProblem(branchChoice) : null;
  useEffect(() => {
    if (!canBearer || !saved || branchIssue || sameChoice(branchChoice, savedBranch)) return;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(async () => {
      setSaving(true);
      try { await saveBearer(sessionId, null, branchChoice); setReload((k) => k + 1); }
      catch (e) { toast.error(rpcErrorText(e)); }
      finally { setSaving(false); }
    }, 700);
    return () => { if (saveTimer.current) window.clearTimeout(saveTimer.current); };
  }, [canBearer, saved, branchChoice, savedBranch, branchIssue, sessionId]);

  /** the label of what an item's difference goes to: its own choice, else the branch's */
  const bearerOf: BearerOfCode = useMemo(() => {
    if (!saved) return reportBearerOf;
    return (code: string) => {
      const b = saved.find((x) => x.code === code) ?? saved.find((x) => x.code == null);
      if (!b || b.bearer === "year") return { key: "year", label: BEARER_LABEL.year };
      if (b.bearer === "prior") return { key: "prior", label: BEARER_LABEL.prior };
      // the words follow the item's own direction: a shortage → advance / penalty, a surplus → bonus / added to his profit
      const it = p?.items.find((i) => i.product_code === code);
      const v = it ? it.delta * it.unit_cost : -1;
      return { key: `${b.bearer}:${b.employee_id ?? b.partner_id ?? ""}`, label: bearerText(toChoice(b), v < 0 ? -v : 0, v > 0 ? v : 0) };
    };
  }, [saved, reportBearerOf, p]);
  const ownChoice = (code: string) => saved?.find((x) => x.code === code);
  const saveItem = async () => {
    if (!itemEdit || bearerProblem(itemEdit.choice)) return;
    setSaving(true);
    try { await saveBearer(sessionId, itemEdit.code, itemEdit.choice); setItemEdit(null); setReload((k) => k + 1); }
    catch (e) { toast.error(rpcErrorText(e)); }
    finally { setSaving(false); }
  };

  // «راجع قبل التنفيذ» needs the dry run: asked again whenever the preview changes and nothing blocks the approval
  useEffect(() => {
    setDry(null); setDryErr(null);
    if (!open || !p || p.blocked.length) return;
    let live = true;
    fetchDryRun(sessionId).then((d) => { if (live) setDry(d); }).catch((e) => { if (live) setDryErr(rpcErrorText(e)); });
    return () => { live = false; };
  }, [open, sessionId, p]);

  const moved = useMemo(() => (p ? movedItems(p.items) : []), [p]);
  const negatives = useMemo(() => (p ? negativeItems(p.items) : []), [p]);
  const missing = useMemo(() => (p ? negativesMissing(p.items) : []), [p]);
  const s = useMemo(() => (dry ? drySummary(dry) : null), [dry]);
  const otherBlocks = (p?.blocked ?? []).filter((b) => !b.includes("بالسالب وقت فتح الجرد"));
  const diffItems = useMemo(() => (p ? p.items.filter((i) => i.delta !== 0) : []), [p]);
  const branchShort = diffItems.reduce((x, i) => x + (i.delta < 0 ? -i.delta * i.unit_cost : 0), 0);
  const branchSurplus = diffItems.reduce((x, i) => x + (i.delta > 0 ? i.delta * i.unit_cost : 0), 0);
  const problem = loading || !p ? "جارٍ تجهيز التسوية…"
    : otherBlocks.length ? otherBlocks[0]
    : branchIssue ? `على مَن يقع الفرق: ${branchIssue}`
    : missing.length ? `حدد ما يحدث لـ${missing.length} صنف كان رصيده بالسالب وقت فتح الجرد`
    : dryErr ? dryErr
    : !dry ? "جارٍ تجهيز «راجع قبل التنفيذ»…" : null;

  const choose = async (ids: string[], mode: NegativeMode) => {
    if (!ids.length) return;
    setSaving(true);
    try { await setNegativeMode(sessionId, ids, mode); setReload((k) => k + 1); }
    catch (e) { toast.error(rpcErrorText(e)); }
    finally { setSaving(false); }
  };

  const review = (): ReviewSpec | null => {
    if (!dry || !s) return null;
    const bl = bearerLines(dry, money);
    return {
      title: "تسوية جماعية — اعتماد الجرد",
      rows: [
        { label: "أصناف تزيد", value: `${s.up} صنف — ${s.upQty} قطعة — ${money(s.upValue)}` },
        { label: "أصناف تقل", value: `${s.down} صنف — ${s.downQty} قطعة — ${money(s.downValue)}` },
        { label: "أصناف اتحركت بعد الجرد", value: moved.length ? `${moved.length} صنف — محسوبة على كميتها الحالية` : "لا يوجد" },
        negatives.length ? { label: "أصناف كانت بالسالب وقت فتح الجرد", value: `${negatives.length} صنف — حسب اختيارك لكل صنف` } : null,
        canBearer ? { label: "على مَن يقع الفرق", value: bearerText(savedBranch, s.downValue, s.upValue) } : null,
        canBearer && (saved ?? []).some((x) => x.code != null) ? { label: "أصناف لها اختيار خاص", value: `${(saved ?? []).filter((x) => x.code != null).length} صنف` } : null,
        { label: "الجرد", value: "يُقفل ويصبح «معتمد»" },
      ],
      amountLabel: "صافي الفرق", amount: money(s.net),
      effects: [
        { label: "تكلفة البضاعة المتاحة", before: money(stockValue), after: money(stockValue + s.net), warn: s.net < 0 },
        { label: "أرباح السنة الحالية (فروقات الجرد)", before: money(0), after: money(s.yearProfit), warn: s.yearProfit < 0 },
        ...(s.prior ? [{ label: "أرباح السنوات السابقة — لا تؤثر على ربح السنة", before: money(0), after: money(s.prior) }] : []),
        ...(s.people ? [{ label: "على الموظفين والشركاء — لا يؤثر على ربح السنة", before: money(0), after: money(s.people) }] : []),
        ...(s.toPeople ? [{ label: "زيادة للموظفين (مكافأة مع المرتب) والشركاء (تُضاف لأرباحهم)", before: money(0), after: money(s.toPeople) }] : []),
      ],
      effectsNode: <DryDetails dry={dry} bearers={bl} bearerOf={bearerOf} />,
      confirmLabel: "تأكيد وتنفيذ",
      wide: true,
    };
  };

  const run = async () => {
    setBusy(true);
    try { await settleAll(sessionId); toast.success("تمت التسوية واعتُمد الجرد"); onOpenChange(false); onDone(); }
    catch (e) { toast.error(rpcErrorText(e)); }
    finally { setBusy(false); }
  };

  return (
    <FormShell open={open} onOpenChange={onOpenChange} xwide testId="settle-dialog" busy={busy || saving} tone="warning"
      icon={<Scale className="h-5 w-5" />} title="تسوية جماعية" subtitle="تطبيق كل فروقات الجرد واعتماده"
      description="الكمية بعد التسوية = ما اتعدّ وقت جرد الصنف + ما حصل عليه بعد ذلك. الأصناف التي كانت بالسالب وقت فتح الجرد تختار أنت ما يحدث لها، والأصناف التي حصلت عليها عمليات بعد الجرد تظهر هنا لتراجعها."
      primaryLabel="التالي: راجع قبل التنفيذ" primaryTestId="settle-ok" onPrimary={run} problem={problem} review={review}>
      {otherBlocks.length > 0 && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm space-y-1" data-testid="settle-blocked">
          {otherBlocks.map((b, i) => <div key={i}>{b}</div>)}
        </div>)}
      {p && s && (
        <EffectBox testId="settle-summary">
          <EffectLine label="أصناف تزيد" before={`${s.up} صنف — ${money(s.upValue)}`} />
          <EffectLine label="أصناف تقل" before={`${s.down} صنف — ${money(s.downValue)}`} />
          <EffectLine label="تكلفة البضاعة المتاحة" before={money(stockValue)} after={money(stockValue + s.net)} warn={s.net < 0} />
        </EffectBox>)}
      {p && canBearer && branchId && (
        <div className="space-y-2" data-testid="settle-bearer">
          <div className="flex items-center gap-2 font-bold"><UserRound className="h-4 w-4 text-primary" /> على مَن يقع الفرق؟</div>
          <div className="text-xs text-muted-foreground">لكل الفرع: أين يُسجَّل العجز والزيادة عند الاعتماد. يُحفظ الاختيار وحده، ويظهر أثره في «راجع قبل التنفيذ».</div>
          <BearerPicker value={branchChoice} onChange={setBranchChoice} branchId={branchId} shortage={Math.round(branchShort * 100) / 100}
            hasShortage={branchShort > 0} surplus={Math.round(branchSurplus * 100) / 100} testId="settle-bearer-branch" />
          <button type="button" className="text-xs text-primary underline-offset-2 hover:underline" data-testid="settle-bearer-items-toggle"
            onClick={() => setItemsOpen((v) => !v)}>
            {itemsOpen ? "إخفاء الأصناف" : "صنف له اختيار مختلف عن الفرع؟"}
            {(saved ?? []).some((x) => x.code != null) && ` (${(saved ?? []).filter((x) => x.code != null).length} صنف له اختيار خاص)`}
          </button>
          {itemsOpen && (
            <div className="overflow-x-auto rounded-lg border" data-wide>
              <table className="w-full min-w-[860px] text-sm" data-testid="settle-bearer-items">
                <thead className="bg-muted/50 text-xs">
                  <tr><th className="p-2 text-right">الكود</th><th className="p-2 text-right">الصنف</th><th className="p-2 text-center">الفرق</th>
                    <th className="p-2 text-center">القيمة</th><th className="p-2 text-right">على مَن يقع</th><th className="p-2 text-center w-[110px]"></th></tr>
                </thead>
                <tbody>
                  {diffItems.map((i) => {
                    const code = i.product_code ?? "", own = ownChoice(code), editing = itemEdit?.code === code;
                    const value = Math.round(i.delta * i.unit_cost * 100) / 100;
                    return [
                      <tr key={i.item_id} className="border-t" data-testid={`bearer-item-${code}`}>
                        <td className="p-2 tabular-nums">{code}</td>
                        <td className="p-2">{i.product_name}</td>
                        <td className="p-2 text-center">{signed(i.delta)}</td>
                        <td className={`p-2 text-center tabular-nums ${value < 0 ? "text-destructive" : "text-success"}`}><span dir="ltr">{money(value)}</span></td>
                        <td className="p-2 text-xs">{bearerOf(code).label}{own ? <span className="ms-1 text-primary">(خاص بالصنف)</span> : <span className="ms-1 text-muted-foreground">(زي الفرع)</span>}</td>
                        <td className="p-2 text-center">
                          <button type="button" disabled={saving} className="rounded-md border px-2 py-0.5 text-xs hover:bg-muted disabled:opacity-50"
                            data-testid={`bearer-item-${code}-edit`}
                            onClick={() => setItemEdit(editing ? null : { code, choice: own ? toChoice(own) : branchChoice })}>{editing ? "إغلاق" : "غيّر"}</button>
                        </td>
                      </tr>,
                      editing && itemEdit ? (
                        <tr key={`${i.item_id}-edit`} className="bg-muted/20">
                          <td colSpan={6} className="p-3 space-y-2">
                            <BearerPicker value={itemEdit.choice} onChange={(c) => setItemEdit({ code, choice: c })} branchId={branchId} compact
                              shortage={i.delta < 0 ? -value : 0} hasShortage={i.delta < 0} surplus={i.delta > 0 ? value : 0} testId={`bearer-item-${code}-picker`} />
                            <div className="flex items-center gap-2">
                              <button type="button" disabled={saving || !!bearerProblem(itemEdit.choice)} data-testid={`bearer-item-${code}-save`}
                                className="rounded-md bg-primary px-3 py-1.5 text-xs text-primary-foreground disabled:opacity-50" onClick={saveItem}>احفظ لهذا الصنف</button>
                              {bearerProblem(itemEdit.choice) && <span className="text-xs text-destructive">{bearerProblem(itemEdit.choice)}</span>}
                            </div>
                          </td>
                        </tr>) : null,
                    ];
                  })}
                </tbody>
              </table>
            </div>)}
        </div>)}
      {p && negatives.length > 0 && (
        <div className="space-y-2" data-testid="settle-negatives">
          <div className="flex flex-wrap items-center gap-2 font-bold">
            <TriangleAlert className="h-4 w-4 text-warning" /> كانت بالسالب وقت فتح الجرد: {negatives.length} صنف
            {missing.length > 0 && <span className="text-xs font-normal text-destructive">— باقي {missing.length} صنف معدود بدون اختيار</span>}
          </div>
          <div className="text-xs text-muted-foreground">
            بيعت قبل تسجيل فاتورة شرائها، فدخلت الجرد بصفر. اختر لكل صنف: {NEGATIVE_MODES.map((m) => `«${NEGATIVE_LABEL[m]}» ${NEGATIVE_HINT[m]}`).join("، ")}.
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">للكل:</span>
            {NEGATIVE_MODES.map((m) => (
              <button key={m} type="button" disabled={saving} data-testid={`neg-all-${m}`}
                className="rounded-md border px-2 py-1 hover:bg-muted disabled:opacity-50"
                onClick={() => choose(negatives.map((i) => i.item_id), m)}>{NEGATIVE_LABEL[m]}</button>))}
          </div>
          <div className="overflow-x-auto rounded-lg border" data-wide>
            <table className="w-full min-w-[860px] text-sm">
              <thead className="bg-muted/50 text-xs">
                <tr>
                  <th className="p-2 text-right">الكود</th><th className="p-2 text-right">الصنف</th>
                  <th className="p-2 text-center">وقت فتح الجرد</th><th className="p-2 text-center">اتعدّ</th>
                  <th className="p-2 text-center">الحالية</th><th className="p-2 text-right">ما يحدث له</th><th className="p-2 text-center">بعد التسوية</th>
                </tr>
              </thead>
              <tbody>
                {negatives.map((i) => (
                  <tr key={i.item_id} className="border-t align-top" data-testid={`neg-row-${i.product_code}`}>
                    <td className="p-2 tabular-nums">{i.product_code}</td>
                    <td className="p-2">{i.product_name}</td>
                    <td className="p-2 text-center">{signed(openReal(i))}</td>
                    <td className="p-2 text-center">{i.not_counted ? <span className="text-xs text-muted-foreground">لم يُعدّ</span> : <b className="tabular-nums">{i.actual}</b>}</td>
                    <td className="p-2 text-center">{signed(i.current)}</td>
                    <td className="p-2 w-[200px]">
                      <div className="flex flex-col items-stretch gap-1">
                        {NEGATIVE_MODES.map((m) => {
                          const on = i.negative_mode === m;
                          return (
                            <button key={m} type="button" disabled={saving} title={NEGATIVE_HINT[m]} data-testid={`neg-${i.product_code}-${m}`}
                              className={`whitespace-nowrap rounded-md border px-2 py-0.5 text-right text-xs disabled:opacity-50 ${on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                              onClick={() => choose([i.item_id], m)}>
                              {NEGATIVE_LABEL[m]} ← <span dir="ltr" className="tabular-nums">{i.outcomes?.[m] ?? "—"}</span>
                            </button>);
                        })}
                      </div>
                    </td>
                    <td className="p-2 text-center"><b className="tabular-nums" dir="ltr">{i.current + i.delta}</b>
                      {i.delta !== 0 && <span className="ms-1 text-[11px]">({signed(i.delta)})</span>}</td>
                  </tr>))}
              </tbody>
            </table>
          </div>
        </div>)}
      {p && (
        <div className="space-y-2" data-testid="settle-moved">
          <div className="flex items-center gap-2 font-bold"><History className="h-4 w-4 text-warning" /> اتحرك بعد الجرد: {moved.length} صنف</div>
          {moved.length === 0
            ? <div className="rounded-lg border p-4 text-center text-sm text-muted-foreground">لا توجد أصناف حصلت عليها عمليات بعد الجرد</div>
            : (
              <div className="overflow-x-auto rounded-lg border" data-wide>
                <table className="w-full min-w-[860px] text-sm">
                  <thead className="bg-muted/50 text-xs">
                    <tr>
                      <th className="p-2 text-right">الكود</th><th className="p-2 text-right">الصنف</th>
                      <th className="p-2 text-center">كانت وقت الجرد</th><th className="p-2 text-right">وقت العدّ</th><th className="p-2 text-right">حصل عليها</th>
                      <th className="p-2 text-center">الحالية</th><th className="p-2 text-center">بعد التسوية</th>
                    </tr>
                  </thead>
                  <tbody>
                    {moved.map((i) => (
                      <tr key={i.item_id} className="border-t align-top" data-testid={`settle-row-${i.product_code}`}>
                        <td className="p-2 tabular-nums">{i.product_code}</td>
                        <td className="p-2">{i.product_name}</td>
                        <td className="p-2 text-center"><b className="tabular-nums">{i.actual}</b></td>
                        <td className="p-2 text-xs text-muted-foreground">{i.recorded ? formatDateTime(i.counted_at) : `فتح الجرد ${formatDateTime(p.snapshot_at)}`}</td>
                        <td className="p-2 text-xs" title={movesTitle(i)}>{movesLine(i)}</td>
                        <td className="p-2 text-center tabular-nums">{i.current}</td>
                        <td className="p-2 text-center"><b className="tabular-nums" dir="ltr">{i.current + i.delta}</b>
                          {i.delta !== 0 && <span className="ms-1 text-[11px]">({signed(i.delta)})</span>}</td>
                      </tr>))}
                  </tbody>
                </table>
              </div>)}
        </div>)}
    </FormShell>
  );
}

/** the detail block of «راجع قبل التنفيذ»: items, documents and entries, people, and where everything shows */
function DryDetails({ dry, bearers, bearerOf }: { dry: DryRun; bearers: string[]; bearerOf: BearerOfCode }) {
  const hasPrior = dry.entries.some((e) => e.lines.some((l) => l.code === "3800"));
  const hasPeople = bearers.length > 0;
  return (
    <div className="mt-2 space-y-4 border-t pt-2 text-xs leading-6" data-testid="settle-review-items">
      <section>
        <div className="mb-1 font-semibold">الأصناف ({dry.items.length})</div>
        <div className="overflow-x-auto rounded-md border" data-wide>
          <table className="w-full min-w-[640px]">
            <thead className="bg-muted/50">
              <tr><th className="p-1.5 text-right">الصنف</th><th className="p-1.5 text-center">الحالية ← بعد</th>
                <th className="p-1.5 text-center">الفرق × التكلفة</th><th className="p-1.5 text-center">القيمة</th><th className="p-1.5 text-right">من يتحمل الفرق</th></tr>
            </thead>
            <tbody>
              {dry.items.map((i) => (
                <tr key={i.code} className="border-t" data-testid={`review-item-${i.code}`}>
                  <td className="p-1.5"><bdi className="font-medium">{i.code} — {i.name}</bdi></td>
                  <td className="p-1.5 text-center"><span dir="ltr" className="tabular-nums">{i.before} → <b>{i.after}</b></span></td>
                  <td className="p-1.5 text-center">{signed(i.diff)} × {money(i.unit_cost)}</td>
                  <td className={`p-1.5 text-center tabular-nums ${i.value < 0 ? "text-destructive" : "text-success"}`}><span dir="ltr">{money(i.value)}</span></td>
                  <td className="p-1.5">{bearerOf(i.code).label || "أرباح السنة الحالية"}</td>
                </tr>))}
            </tbody>
          </table>
        </div>
      </section>
      <section data-testid="review-docs">
        <div className="mb-1 font-semibold">المستندات والقيود التي ستُسجَّل</div>
        <div>مستند تسوية مخزون «جرد مخزن» — {dry.items.length} صنف (رقمه يتحدد بوقت التنفيذ، مثل <bdi dir="ltr" className="whitespace-nowrap">{dry.number ?? "JRD-…"}</bdi>).</div>
        {dry.entries.length === 0 && <div className="text-muted-foreground">لا يوجد قيد: لا قيمة للفروق.</div>}
        {dry.entries.map((e, k) => (
          <div key={k} className="mt-1 overflow-x-auto rounded-md border" data-wide>
            <div className="bg-muted/40 px-2 py-1 font-medium">{e.description} — {e.date}</div>
            <table className="w-full min-w-[560px]">
              <thead><tr><th className="p-1.5 text-right">الحساب</th><th className="p-1.5 text-center">مدين</th><th className="p-1.5 text-center">دائن</th><th className="p-1.5 text-right">البيان</th></tr></thead>
              <tbody>
                {e.lines.map((l, j) => (
                  <tr key={j} className="border-t">
                    <td className="p-1.5">{l.account}</td>
                    <td className="p-1.5 text-center tabular-nums">{l.debit ? money(l.debit) : ""}</td>
                    <td className="p-1.5 text-center tabular-nums">{l.credit ? money(l.credit) : ""}</td>
                    <td className="p-1.5 text-muted-foreground">{l.description}</td>
                  </tr>))}
              </tbody>
            </table>
          </div>))}
      </section>
      {hasPeople && (
        <section data-testid="review-bearers">
          <div className="mb-1 font-semibold">على الموظفين والشركاء والسنوات السابقة</div>
          <ul className="list-disc ps-5">{bearers.map((b, k) => <li key={k}>{b}</li>)}</ul>
        </section>)}
      <section data-testid="review-where">
        <div className="mb-1 font-semibold">أين سيظهر ذلك</div>
        <ul className="list-disc ps-5">
          <li>رصيد كل صنف في «المخزون» وفي كارت الصنف وحركة الصنف، بسبب «جرد مخزن».</li>
          <li>قيد فروقات الجرد في «دفتر اليومية»، وفي «القوائم المالية ← قائمة الدخل» تحت «فروقات الجرد» (العجز مصروف، والزيادة إيراد).</li>
          {hasPrior && <li>ما على السنوات السابقة في «الأرباح المحتجزة» وفي «قائمة التغيرات في حقوق الملكية»، ولا يغيّر ربح السنة.</li>}
          {hasPeople && <li>السلف والجزاءات في صفحة الموظف وعند صرف المرتب، وما على الشريك في صفحة الشريك وحسابه.</li>}
          <li>الجرد يصبح «معتمد» ويُقفل، وأي تعديل بعده من «تعديل بعد الاعتماد» في تقرير الفروقات.</li>
        </ul>
      </section>
    </div>
  );
}
