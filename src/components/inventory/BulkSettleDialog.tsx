import { BearerPicker } from "@/components/inventory/BearerPicker";
import { DEFAULT_BEARER, bearerProblem, bearerText, saveBearer, useBearerAvailable, type BearerChoice } from "@/lib/countBearer";
import { rpcErrorText } from "@/lib/rpcError";
import { Button } from "@/components/ui/button";
import { settleProvisional, useProvisionalAvailable } from "@/lib/countProvisional";
import { confirmAlert } from "@/components/ConfirmDialog";
import { Fragment, useEffect, useMemo, useState } from "react";
import { Layers, AlertTriangle, ChevronDown, ChevronLeft } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { FormShell, EffectBox, EffectLine, ShellField } from "@/components/forms/FormShell";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { formatEGP } from "@/lib/format";
import { toast } from "sonner";
import { bulkSummary, type CompareRow } from "@/lib/countCompare";
import { storyHint, storyLine, storySummary, type StoryDoc } from "@/lib/itemStory";

/**
 * «تسوية جماعية» (owner 2026-12-10 «تسوية جماعية وتحسبلي لكل فرع»): every shortage / surplus of the comparison, per
 * branch, valued at the branch row's average cost, with the transfers still to do listed first. PROTOTYPE for the
 * owner's pictures; «نفذ» 2026-12-11: (أ) records the decision of every line through `count_compare_act` (owner → settled,
 * anybody else → a request to the owner), (ب) the same, then approves the chosen branches' counts (`approve_inventory_session`).
 */
interface Props {
  rows: CompareRow[];
  branches: { id: string; name: string }[];
  productOf: (branch: string, code: string) => string | undefined;
  /** the count day of each branch (YYYY-MM-DD) — the story stops there */
  countDayOf: (branch: string) => string;
  isOwner: boolean;
  onClose: () => void;
  /** the count of each branch and the state a line already has (settled / waiting) — those are skipped */
  sessionOf: (branch: string) => string | undefined;
  stateOf: (branch: string, code: string) => "settled" | "pending" | null;
  /** the comparison was opened from this count */
  sessionId: string;
  onDone: () => void;
}

export function BulkSettleDialog({ rows, branches, productOf, countDayOf, isOwner, onClose, sessionOf, stateOf, sessionId, onDone }: Props) {
  const [busy, setBusy] = useState(false);
  const canProvisional = useProvisionalAvailable(isOwner); // owner only, and only once 0376 is on the server
  const [cost, setCost] = useState<Record<string, number> | null>(null);
  const [picked, setPicked] = useState<Record<string, boolean>>(() => Object.fromEntries(branches.map((b) => [b.id, true])));
  const [mode, setMode] = useState<"record" | "approve">("record");
  const [open, setOpen] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  // 0379 «الفرق على مين؟» — per branch, the owner's money decision
  const canBearer = useBearerAvailable(isOwner);
  const [bearer, setBearer] = useState<Record<string, BearerChoice>>({});
  const bearerOf = (b: string) => bearer[b] ?? DEFAULT_BEARER;
  /** saves each chosen branch's choice on its count before anything is recorded; false = stop */
  const saveBearers = async (): Promise<boolean> => {
    if (!canBearer) return true;
    for (const b of chosen) {
      const sid = sessionOf(b.branch), c = bearerOf(b.branch);
      if (!sid) { if (c.bearer === "year") continue; toast.error(`${short(b.branch)}: تعذّر معرفة جرد الفرع — حدّث الصفحة`); return false; }
      try { await saveBearer(sid, null, c); }
      catch (e: any) { toast.error(`${short(b.branch)}: ${e.message}`, { duration: 10000 }); return false; }
    }
    return true;
  };

  const ids = useMemo(() => {
    const s = new Set<string>();
    for (const r of rows) for (const x of [...r.shortages, ...r.surpluses]) { const p = productOf(x.branch, r.code); if (p) s.add(p); }
    return [...s];
  }, [rows, productOf]);
  const [fromOthers, setFromOthers] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!ids.length) { setCost({}); return; }
    (async () => {
      const { data } = await supabase.from("products").select("id, sku, avg_cost, cost_price").in("id", ids);
      const own: Record<string, number> = Object.fromEntries((data ?? []).map((p: any) => [p.id, Number(p.avg_cost) || Number(p.cost_price) || 0]));
      // no cost in its own branch → the average of the other branches' cost of the same code (owner 2026-12-11)
      const missing = (data ?? []).filter((p: any) => !own[p.id] && p.sku).map((p: any) => p.sku);
      const note: Record<string, string> = {};
      if (missing.length) {
        const { data: others } = await supabase.from("products").select("id, sku, avg_cost, cost_price, branch_id").in("sku", missing);
        for (const p of (data ?? []) as any[]) {
          if (own[p.id] || !p.sku) continue;
          const vals = ((others ?? []) as any[]).filter((o) => o.sku === p.sku && o.id !== p.id).map((o) => Number(o.avg_cost) || Number(o.cost_price) || 0).filter((v) => v > 0);
          if (vals.length) { own[p.id] = Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100; note[p.id] = `متوسط الفروع الأخرى (${vals.length})`; }
        }
      }
      setFromOthers(note); setCost(own);
    })();
  }, [ids]);
  const [story, setStory] = useState<string | null>(null);

  const sum = useMemo(() => bulkSummary(rows, branches.map((b) => b.id), (b, c) => cost?.[productOf(b, c) ?? ""] ?? 0), [rows, branches, cost, productOf]);
  const chosen = sum.branches.filter((b) => picked[b.branch] && (b.shortages.length || b.surpluses.length));
  const tot = chosen.reduce((t, b) => ({ s: t.s + b.shortValue, o: t.o + b.overValue, n: t.n + b.shortages.length + b.surpluses.length }), { s: 0, o: 0, n: 0 });
  const nameOf = (id: string) => branches.find((b) => b.id === id)?.name ?? "";
  const short = (id: string) => nameOf(id).replace(/^(معرض|مكتب ومخزن)\s+/, "").replace(/\s+مجمع المحاكم$/, "");
  const money = (n: number) => <span className="tabular-nums" dir="ltr">{formatEGP(n)}</span>;
  const bearerIssue = canBearer ? chosen.map((b) => { const why = bearerProblem(bearerOf(b.branch)); return why ? `${short(b.branch)}: ${why}` : null; }).find(Boolean) ?? null : null;

  return (
    <FormShell open onOpenChange={(v) => !v && onClose()} testId="cc-bulk" xwide icon={<Layers className="h-5 w-5" />} tone="warning"
      title="تسوية جماعية" subtitle={`${branches.length} فروع — ${sum.branches.reduce((s, b) => s + b.shortages.length + b.surpluses.length, 0)} سطر فيه فرق`}
      primaryLabel={!isOwner ? "أرسل لصاحب الشركة للموافقة" : mode === "approve" ? "سوِّ واعتمد الجرد الآن" : "سجّل التسوية"}
      footerExtra={canProvisional ? (
        <Button type="button" variant="outline" className="border-warning/60 text-warning hover:bg-warning/10" disabled={busy || !chosen.length || !reason.trim() || !!bearerIssue}
          title={!reason.trim() ? "اكتب السبب أولًا" : "تسوية فعلية الآن — ترجع إليها: تأكيد نهائي أو تعديل الجرد"} data-testid="cc-bulk-provisional" onClick={async () => {
            if (!(await confirmAlert({ title: "تسوية مؤقتة", tone: "warning", confirmLabel: "سوِّ الآن (مؤقتة)", cancelLabel: "رجوع",
              description: `تُعدَّل الكميات الآن وتُسجَّل «فروقات الجرد» لـ ${chosen.length} فرع (الصافي ${tot.o - tot.s < 0 ? "−" : "+"}${formatEGP(Math.abs(tot.o - tot.s))}). تبقى التسوية «مؤقتة» في اللسان الجانبي وصندوق الوارد حتى تختار «تأكيد نهائي» أو «تعديل الجرد».` }))) return;
            setBusy(true);
            if (!(await saveBearers())) { setBusy(false); return; }
            let ok = 0; const errs: string[] = [];
            for (const b of chosen) {
              let lineFailed = false; let firstErr: string | undefined;
              for (const x of [...b.shortages, ...b.surpluses]) {
                if (stateOf(b.branch, x.code)) continue;
                const { error } = await (supabase.rpc as any)("count_compare_act", {
                  p_session: sessionId, p_kind: "settle", p_code: x.code, p_from: null, p_to: null, p_branch: b.branch, p_qty: x.qty,
                  p_reason: reason.trim(), p_moves: ["تسوية مؤقتة من مقارنة الجرد"],
                });
                if (error) { lineFailed = true; firstErr ??= `${x.name ?? x.code}: ${rpcErrorText(error)}`; }
              }
              const sid = sessionOf(b.branch);
              if (!sid || lineFailed) { errs.push(`${short(b.branch)}: تعذّر تسجيل بعض الأصناف${firstErr ? ` — ${firstErr}` : ""}`); continue; }
              try { await settleProvisional(sid); ok++; } catch (e: any) { errs.push(`${short(b.branch)}: ${e.message}`); }
            }
            setBusy(false);
            if (errs.length) toast.error(errs.join(" — "), { duration: 9000 });
            if (ok) toast.success(`تمت تسوية ${ok} فرع تسوية مؤقتة — تجدها في اللسان الجانبي وصندوق الوارد`);
            onDone(); if (ok) onClose();
          }}>تسوية مؤقتة</Button>
      ) : undefined}
      busy={busy} onPrimary={async () => {
        setBusy(true);
        if (isOwner && !(await saveBearers())) { setBusy(false); return; }
        let done = 0, sent = 0, failed = 0, approved = 0; let firstErr: string | undefined;
        for (const b of chosen) {
          for (const x of [...b.shortages, ...b.surpluses]) {
            if (stateOf(b.branch, x.code)) continue;
            const { data, error } = await (supabase.rpc as any)("count_compare_act", {
              p_session: sessionId, p_kind: "settle", p_code: x.code, p_from: null, p_to: null, p_branch: b.branch, p_qty: x.qty,
              p_reason: reason.trim(), p_moves: ["تسوية جماعية من مقارنة الجرد"],
            });
            if (error) { failed++; firstErr ??= `${x.name ?? x.code}: ${rpcErrorText(error)}`; } else if (data?.status === "pending") sent++; else done++;
          }
          if (isOwner && mode === "approve" && !failed) {
            const sid = sessionOf(b.branch);
            if (sid) { const { error } = await supabase.rpc("approve_inventory_session" as any, { p_session_id: sid } as any); if (error) failed++; else approved++; }
          }
        }
        setBusy(false);
        if (failed) toast.error(`لم يتم ${failed} — الباقي سُجّل.${firstErr ? ` السبب: ${firstErr}` : ""}`, { duration: 12000 });
        toast.success([done && `تقرّر ${done} سطر`, sent && `أُرسل ${sent} لصاحب الشركة`, approved && `اعتُمد جرد ${approved} فرع`].filter(Boolean).join(" — ") || "لا جديد — كل السطور متقرر عليها من قبل");
        onDone(); onClose();
      }}
      review={() => ({
        title: "تسوية جماعية",
        rows: [...chosen.map((b) => ({ label: nameOf(b.branch), value: `عجز ${b.shortages.length} صنف (−${formatEGP(b.shortValue)}) — زيادة ${b.surpluses.length} صنف (+${formatEGP(b.overValue)})` })),
          ...(canBearer ? chosen.map((b) => ({ label: `${short(b.branch)} — يقع الفرق على`, value: bearerText(bearerOf(b.branch), b.shortValue, b.overValue) })) : []),
          { label: "الطريقة", value: !isOwner ? "تُرسل لصاحب الشركة للموافقة" : mode === "approve" ? "سجّل واعتمد الجرد الآن" : "سجّل القرار فقط" },
          { label: "السبب", value: reason.trim() }],
        amount: `${tot.o - tot.s < 0 ? "−" : "+"}${formatEGP(Math.abs(tot.o - tot.s))}`, amountLabel: "الصافي على الربح",
        note: mode === "approve" && isOwner ? "تتعدل الكميات ويُسجَّل مستند التسوية لكل فرع مختار." : "لا تتغير الكميات ولا الأموال قبل اعتماد الجرد.",
      })}
      problem={!chosen.length ? "اختر فرعًا واحدًا على الأقل" : !reason.trim() ? "اكتب السبب" : bearerIssue} showProblem={!!bearerIssue} backLabel="رجوع">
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
                            {[...b.shortages.map((x) => ({ ...x, s: -1 })), ...b.surpluses.map((x) => ({ ...x, s: 1 }))].sort((x, y) => y.value - x.value).map((x) => {
                              const key = `${b.branch}:${x.code}`; const pid = productOf(b.branch, x.code);
                              return (<Fragment key={x.code + x.s}>
                              <tr className={`border-t cursor-pointer hover:bg-muted/50 ${story === key ? "bg-primary/5" : ""}`} onClick={() => setStory(story === key ? null : key)} data-testid={`cc-story-open-${x.code}`}>
                                <td className="p-1 tabular-nums">{story === key ? "▾" : "◂"} {x.code}</td><td className="max-w-[260px] truncate p-1" title={x.name}>{x.name}</td>
                                <td className={`p-1 text-center font-semibold ${x.s < 0 ? "text-destructive" : "text-success"}`} dir="ltr">{x.s < 0 ? "−" : "+"}{x.qty}</td>
                                <td className="p-1 text-center">{money(x.cost)}{pid && fromOthers[pid] && <span className="block text-[10px] text-warning">{fromOthers[pid]}</span>}</td>
                                <td className={`p-1 text-center ${x.s < 0 ? "text-destructive" : "text-success"}`}>{x.s < 0 ? "−" : "+"}{money(x.value)}</td>
                              </tr>
                              {story === key && pid && (() => {
                                const cell = rows.find((r) => r.code === x.code)?.cells[b.branch];
                                const c = cell && cell !== "not_counted" ? cell : { system: 0, actual: 0 };
                                return <tr><td colSpan={5} className="bg-background p-2"><ItemStory productId={pid} countDay={countDayOf(b.branch)} system={c.system} actual={c.actual} cost={x.cost} branchName={short(b.branch)} name={x.name} /></td></tr>;
                              })()}
                              </Fragment>); })}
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

        {canBearer && chosen.length > 0 && (
          <section className="space-y-3 rounded-xl border p-3" data-testid="cc-bearer">
            <div>
              <h4 className="text-sm font-bold leading-6">على مَن يقع الفرق؟</h4>
              <p className="text-xs leading-6 text-muted-foreground">لكل فرع: أين يُسجَّل فرقه عند اعتماد جرده. الصنف الذي سوّيته منفردًا من المقارنة يبقى على اختياره هو.</p>
            </div>
            {chosen.map((b) => (
              <div key={b.branch} className="space-y-2 border-t pt-3 first:border-t-0 first:pt-0">
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <b className="leading-6">{nameOf(b.branch)}</b>
                  <span className="text-xs text-muted-foreground">عجز <span className="text-destructive">{money(b.shortValue)}</span> · زيادة <span className="text-success">{money(b.overValue)}</span></span>
                </div>
                <BearerPicker value={bearerOf(b.branch)} onChange={(v) => setBearer((m) => ({ ...m, [b.branch]: v }))} branchId={b.branch}
                  shortage={b.shortValue} hasShortage={b.shortages.length > 0} surplus={b.overValue} testId={`cc-bearer-${b.branch}`} />
              </div>
            ))}
          </section>
        )}
        {canProvisional && (
          <div className="rounded-lg border border-warning/40 bg-warning/5 p-3 text-xs leading-6" data-testid="cc-bulk-provisional-note">
            <b>«تسوية مؤقتة»</b>: تُنفَّذ التسوية فعلًا الآن (الكميات وفروقات الجرد)، وتبقى في اللسان الجانبي وصندوق الوارد حتى تقرر: <b>تأكيد نهائي</b> أو <b>تعديل الجرد</b> (يرجع كل شيء ويُفتح الجرد للتعديل).
          </div>
        )}
        <div className="rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground" data-testid="cc-bulk-mode">
          (أ) يُسجَّل القرار فقط (اختيار المالك 2026-12-11 «أأمن»): كل الأصناف تُعلَّم «تقرّر: تُسوّى مع الاعتماد»، ولا تتغير الكميات ولا الأموال حتى تضغط «اعتماد» في جرد كل فرع.
        </div>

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

/** «قصة الصنف»: its documents in the branch up to the count day, the count, and the sentence that explains the difference */
function ItemStory({ productId, countDay, system, actual, cost, branchName, name }: { productId: string; countDay: string; system: number; actual: number; cost: number; branchName: string; name: string }) {
  const [docs, setDocs] = useState<StoryDoc[] | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    (supabase.rpc as any)("product_document_movements", { p_product: productId }).then(({ data }: any) =>
      setDocs(((data ?? []) as any[]).map((m) => ({ d: m.line_date, k: m.kind, no: m.doc_number, c: m.contact_name, i: Number(m.qty_in), o: Number(m.qty_out), b: Number(m.balance), u: m.unit_price == null ? null : Number(m.unit_price) }))));
  }, [productId]);
  if (!docs) return <div className="p-3 text-xs text-muted-foreground">جارٍ تحميل قصة الصنف…</div>;
  const s = storySummary(docs, countDay, actual, system, cost);
  const hint = storyHint(s);
  const shown = all ? docs : docs.slice(-12);
  const fmt = (n: number) => formatEGP(n).replace(/\s*ج\.م$/, "");
  const dd = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "—");
  return (
    <div className="rounded-lg border border-primary/30 p-2" data-testid="cc-story">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs">
        <b>قصة الصنف في {branchName}: {name}</b>
        <span className="text-muted-foreground">من أول السنة حتى الجرد ({dd(countDay)}) — {docs.length - 1} مستند</span>
      </div>
      <table className="w-full text-[11px]" data-no-resize>
        <thead className="text-muted-foreground"><tr>
          <th className="p-1 text-start">التاريخ</th><th className="p-1 text-start">المستند</th><th className="p-1 text-start">الحساب</th>
          <th className="p-1">داخل</th><th className="p-1">خارج</th><th className="p-1">الرصيد بعدها</th><th className="p-1">سعر القطعة</th><th className="p-1">الإجمالي</th>
        </tr></thead>
        <tbody>
          {!all && docs.length > 12 && <tr><td colSpan={8} className="p-1 text-center"><button className="text-primary underline" onClick={() => setAll(true)}>اعرض كل المستندات ({docs.length - 1})</button></td></tr>}
          {shown.map((x, i) => {
            const after = !!x.d && x.d > countDay;
            const q = x.i || x.o;
            return (
              <tr key={i} className={`border-t ${after ? "bg-warning/10" : ""}`}>
                <td className="p-1 tabular-nums">{dd(x.d)}{after && <span className="block text-[9px] text-warning">بعد الجرد</span>}</td>
                <td className="p-1">{x.k} <bdi className="tabular-nums text-primary">{x.no ?? ""}</bdi></td>
                <td className="max-w-[140px] truncate p-1" title={x.c ?? ""}>{x.c ?? "—"}</td>
                <td className="p-1 text-center text-success tabular-nums">{x.i || ""}</td>
                <td className="p-1 text-center text-destructive tabular-nums">{x.o || ""}</td>
                <td className="p-1 text-center font-semibold tabular-nums">{x.b}</td>
                <td className="p-1 text-center tabular-nums">{x.u == null ? "—" : fmt(x.u)}</td>
                <td className="p-1 text-center tabular-nums">{x.u == null || !q ? "—" : fmt(q * x.u)}</td>
              </tr>
            );
          })}
          <tr className="border-t-2 bg-primary/5 font-semibold">
            <td className="p-1 tabular-nums">{dd(countDay)}</td><td className="p-1">الجرد</td><td className="p-1"></td><td></td><td></td>
            <td className="p-1 text-center">المعدود {actual}</td>
            <td className={`p-1 text-center ${s.diff < 0 ? "text-destructive" : "text-success"}`} colSpan={2}>{s.diff < 0 ? `عجز ${-s.diff}` : `زيادة ${s.diff}`}</td>
          </tr>
        </tbody>
      </table>
      <div className={`mt-2 rounded-md p-2 text-xs font-semibold ${s.diff < 0 ? "bg-destructive/10 text-destructive" : "bg-success/10 text-success"}`} data-testid="cc-story-line">{storyLine(s, fmt)}</div>
      {hint && <div className="mt-1 rounded-md bg-warning/10 p-2 text-[11px] text-warning" data-testid="cc-story-hint">⚠ {hint}</div>}
      {s.afterCount > 0 && <div className="mt-1 text-[11px] text-muted-foreground">{s.afterCount} مستند بعد يوم الجرد — معلَّم بالأصفر ولا يدخل في الحساب.</div>}
    </div>
  );
}
