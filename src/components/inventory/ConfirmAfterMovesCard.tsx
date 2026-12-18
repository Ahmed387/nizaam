/**
 * «اتحرك بعد العدّ» on «مراجعة الفروقات» (0411, owner «نفذ» 2026-12-18): the counted items that were sold / bought /
 * returned / transferred after their count. «اطلب تأكيد» sends the chosen items to be counted again BLIND (the counter sees
 * names only, page «تأكيد العدّ»); the results show the first count, the moves after it, the expected figure, the new count
 * and the result; the owner decides an item whose counts never agreed. Sending for approval waits for all of it.
 */
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, ClipboardCheck, Gavel, History, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormShell, EffectBox, EffectLine } from "@/components/forms/FormShell";
import { Field } from "@/components/forms/Field";
import { searchMatch } from "@/lib/search";
import { rpcErrorText } from "@/lib/rpcError";
import {
  confirmIsDone, confirmIsOpen, confirmStateLabel, decideConfirm, fetchConfirmCandidates, fetchConfirmResults, MOVE_KIND_LABEL,
  ownerChoices, requestConfirm, roundResultText, type ConfirmCandidate, type ConfirmRound,
} from "@/lib/countConfirm";

type Line = { id: string; product_code: string | null; product_name: string; actual_quantity: number | null };

const day = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("ar-EG", { day: "2-digit", month: "2-digit", hour: "numeric", minute: "2-digit" }) : "—");
const signed = (n: number) => <span dir="ltr">{n > 0 ? `+${n}` : n}</span>;

function StateBadge({ state, round }: { state: ConfirmCandidate["state"]; round?: number | null }) {
  if (!state) return null;
  const tone = confirmIsDone(state) ? "bg-success/15 text-success" : state === "owner" ? "bg-destructive/15 text-destructive" : "bg-warning/15 text-warning";
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone}`}>{confirmStateLabel(state, round)}</span>;
}

export function ConfirmAfterMovesCard({ sessionId, lines, canRequest, canView, isOwner, canEdit, onChanged }: {
  sessionId: string; lines: Line[]; canRequest: boolean; canView: boolean; isOwner: boolean; canEdit: boolean;
  /** told how many items still wait (pending or the owner), after every change */
  onChanged: (open: number) => void;
}) {
  const [cands, setCands] = useState<ConfirmCandidate[]>([]);
  const [rounds, setRounds] = useState<ConfirmRound[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [moreOf, setMoreOf] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [extraQuery, setExtraQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [decideFor, setDecideFor] = useState<ConfirmRound | null>(null);
  const [choice, setChoice] = useState<string>("");
  const [note, setNote] = useState("");

  const load = async () => {
    setLoading(true);
    const [c, r] = await Promise.all([
      canRequest ? fetchConfirmCandidates(sessionId).catch(() => []) : Promise.resolve([]),
      canView ? fetchConfirmResults(sessionId).catch(() => []) : Promise.resolve([]),
    ]);
    setCands(c); setRounds(r); setLoading(false);
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [sessionId, canRequest, canView]);

  // the latest round of every item
  const latest = useMemo(() => {
    const m = new Map<string, ConfirmRound>();
    for (const r of rounds) { const p = m.get(r.item_id); if (!p || r.round > p.round) m.set(r.item_id, r); }
    return m;
  }, [rounds]);
  const stateOf = (itemId: string) => latest.get(itemId)?.result ?? cands.find((c) => c.item_id === itemId)?.state ?? null;
  const openCount = useMemo(() => {
    const ids = new Set([...cands.map((c) => c.item_id), ...latest.keys()]);
    return [...ids].filter((id) => confirmIsOpen(stateOf(id))).length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cands, latest]);
  useEffect(() => { if (!loading) onChanged(openCount); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [openCount, loading]);

  const free = cands.filter((c) => !c.state);
  const waitingOwner = [...latest.values()].filter((r) => r.result === "owner");
  const done = [...new Set([...cands.map((c) => c.item_id), ...latest.keys()])].filter((id) => confirmIsDone(stateOf(id))).length;
  if (loading || (!cands.length && !rounds.length)) return null;

  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const asked = new Set([...cands.filter((c) => c.state).map((c) => c.item_id), ...latest.keys()]);
  const extraHits = extraQuery.trim()
    ? lines.filter((l) => l.actual_quantity != null && !asked.has(l.id) && !picked.has(l.id)
        && searchMatch(extraQuery, l.product_code, l.product_name)).slice(0, 8)
    : [];
  const nameOf = (id: string) => {
    const c = cands.find((x) => x.item_id === id); if (c) return `${c.product_code ?? ""} — ${c.product_name}`;
    const l = lines.find((x) => x.id === id); return l ? `${l.product_code ?? ""} — ${l.product_name}` : id;
  };

  const ask = async () => {
    setBusy(true);
    try {
      const r = await requestConfirm(sessionId, [...picked], reason);
      toast.success(`طُلب تأكيد ${r.requested} صنف${r.skipped ? ` — و${r.skipped} طُلب من قبل` : ""}. يظهر لمن يعدّ التأكيد في «تأكيد العدّ».`);
      setAsking(false); setPicked(new Set()); setReason(""); setExtraQuery("");
      await load();
    } catch (e) { toast.error(rpcErrorText(e)); } finally { setBusy(false); }
  };

  const choices = decideFor ? ownerChoices(rounds, decideFor.item_id) : [];
  const decide = async () => {
    if (!decideFor) return;
    setBusy(true);
    try {
      await decideConfirm(decideFor.id, choice === "recount" ? { recount: true } : { qty: Number(choice) }, note);
      toast.success(choice === "recount" ? "رجع الصنف للعدّ مرة أخرى" : `اعتُمد ${choice} للصنف`);
      setDecideFor(null); setChoice(""); setNote("");
      await load();
    } catch (e) { toast.error(rpcErrorText(e)); } finally { setBusy(false); }
  };

  const itemIds = [...new Set([...cands.map((c) => c.item_id), ...latest.keys()])];
  const firstOf = (id: string) => cands.find((c) => c.item_id === id);

  return (
    <div className="card-elevated mb-4 space-y-3 border-warning/40 bg-warning/5 p-4" data-testid="confirm-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <History className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
          <div>
            <div className="font-bold">اتحرك بعد العدّ: {itemIds.length} صنف</div>
            <div className="text-sm text-muted-foreground">
              أصناف عليها بيع أو شراء أو مرتجع أو تحويل بعد وقت عدّها. اطلب تأكيدها: يعدّها أحد من جديد وهو لا يرى أي رقم،
              والنظام يقارن. لا يُرسل الجرد للاعتماد وفيه صنف ينتظر التأكيد.
            </div>
            <div className="mt-1 flex flex-wrap gap-2 text-xs">
              <span className="rounded-full bg-muted px-2 py-0.5">لم يُطلب: <b>{free.length}</b></span>
              <span className="rounded-full bg-warning/15 px-2 py-0.5 text-warning">في الانتظار: <b>{openCount}</b></span>
              {waitingOwner.length > 0 && <span className="rounded-full bg-destructive/15 px-2 py-0.5 text-destructive">قرار المالك: <b>{waitingOwner.length}</b></span>}
              <span className="rounded-full bg-success/15 px-2 py-0.5 text-success">تأكد: <b>{done}</b></span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {canRequest && canEdit && (
            <Button size="sm" className="gap-1" disabled={!picked.size} onClick={() => setAsking(true)} data-testid="confirm-ask-btn">
              <ClipboardCheck className="h-4 w-4" /> اطلب تأكيد{picked.size ? ` (${picked.size})` : ""}
            </Button>)}
          <Button size="sm" variant="outline" className="gap-1" onClick={() => setOpen((v) => !v)} data-testid="confirm-toggle">
            {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />} {open ? "إخفاء الأصناف" : "اعرض الأصناف"}
          </Button>
        </div>
      </div>

      {open && (
        <div className="divide-y rounded-lg border bg-card text-sm" data-testid="confirm-list">
          {itemIds.map((id) => {
            const c = firstOf(id); const r = latest.get(id); const st = stateOf(id);
            const myRounds = rounds.filter((x) => x.item_id === id).sort((a, b) => a.round - b.round);
            const label = c ? `${c.product_code ?? ""} — ${c.product_name}` : r ? `${r.product_code ?? ""} — ${r.product_name}` : id;
            const showMore = moreOf === id;
            return (
              <div key={id} className="px-3 py-2" data-testid={`confirm-row-${id}`}>
                <div className="grid items-center gap-2 md:grid-cols-[auto_minmax(0,1fr)_10rem_10rem_auto]">
                  {canRequest && canEdit && !st
                    ? <input type="checkbox" className="h-4 w-4" checked={picked.has(id)} onChange={() => toggle(id)} aria-label={`اختر ${label}`} data-testid={`confirm-pick-${id}`} />
                    : <span className="w-4" />}
                  <div className="min-w-0 truncate font-medium" title={label}>{label}</div>
                  <div className="text-xs text-muted-foreground">
                    {c ? <>العدّ الأول <b className="text-foreground tabular-nums">{c.first_count}</b> · {day(c.counted_at)}{!c.recorded && <span title="وقت آخر تعديل على السطر — الجرد اتعدّ قبل تسجيل وقت العدّ"> *</span>}</> : null}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {c ? <>بعده {c.moves_count} حركة · الصافي <b className="text-foreground tabular-nums">{signed(c.moved)}</b></> : null}
                  </div>
                  <div className="flex items-center justify-end gap-1.5">
                    <StateBadge state={st} round={r?.round} />
                    {isOwner && r?.result === "owner" && (
                      <Button size="sm" variant="destructive" className="h-7 gap-1" onClick={() => { setDecideFor(r); setChoice(""); setNote(""); }} data-testid={`confirm-decide-${id}`}>
                        <Gavel className="h-3.5 w-3.5" /> قرّر</Button>)}
                    {(c?.moves.length || myRounds.length) ? (
                      <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setMoreOf(showMore ? null : id)} title="التفاصيل" aria-label="التفاصيل">
                        {showMore ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}</Button>) : null}
                  </div>
                </div>
                {showMore && (
                  <div className="mt-2 space-y-2 rounded-md bg-muted/40 p-2 text-xs">
                    {c && c.moves.length > 0 && (
                      <div>
                        <div className="mb-1 font-semibold">الحركات بعد العدّ</div>
                        {c.moves.map((m, i) => (
                          <div key={i} className="flex flex-wrap gap-3 tabular-nums">
                            <span className="w-28">{day(m.doc_at)}</span><span className="w-24">{MOVE_KIND_LABEL[m.kind] ?? m.kind}</span>
                            <bdi className="w-24">{m.doc_number ?? "—"}</bdi><b className={m.effect < 0 ? "text-destructive" : "text-success"}>{signed(m.effect)}</b>
                          </div>))}
                      </div>)}
                    {myRounds.length > 0 && (
                      <div>
                        <div className="mb-1 font-semibold">جولات التأكيد</div>
                        {myRounds.map((x) => (
                          <div key={x.id} className="flex flex-wrap gap-3 tabular-nums" data-testid={`confirm-round-${id}-${x.round}`}>
                            <span className="w-14">مرة {x.round}</span>
                            <span>المتوقع <b>{x.expected ?? "—"}</b></span>
                            <span>العدّ <b>{x.confirm_count ?? "—"}</b>{x.counted_by_name ? ` (${x.counted_by_name})` : ""}</span>
                            {x.as_of_first != null && x.moves ? <span>يساوي وقت العدّ الأول <b>{x.as_of_first}</b></span> : null}
                            <span className="font-semibold">{roundResultText(x)}</span>
                            {x.decided_note && <span className="text-muted-foreground">— {x.decided_note}</span>}
                          </div>))}
                      </div>)}
                  </div>)}
              </div>
            );
          })}
        </div>
      )}

      <FormShell open={asking} onOpenChange={(v) => !busy && setAsking(v)} testId="confirm-ask-dialog" busy={busy} tone="warning"
        icon={<ClipboardCheck className="h-5 w-5" />} title="اطلب تأكيد العدّ" subtitle={`${picked.size} صنف`}
        description="يعدّ هذه الأصناف من له صلاحية «يعدّ أصناف التأكيد» وهو لا يرى أي رقم. النظام يقارن عدّه بالعدّ الأول بعد حساب الحركات التي تمت بعده."
        primaryLabel="اطلب التأكيد" primaryTestId="confirm-ask-ok" onPrimary={ask} problem={picked.size ? null : "اختر صنفًا واحدًا على الأقل"}
        review={{ rows: [{ label: "الأصناف", value: [...picked].map(nameOf).join("، ") }, ...(reason.trim() ? [{ label: "السبب", value: reason.trim() }] : [])] }}>
        <div className="max-h-56 overflow-y-auto rounded-lg border divide-y text-sm" data-testid="confirm-ask-list">
          {[...picked].map((id) => (
            <div key={id} className="flex items-center justify-between gap-2 px-3 py-1.5">
              <span className="min-w-0 truncate">{nameOf(id)}</span>
              <Button size="sm" variant="ghost" className="h-7" onClick={() => toggle(id)}>إزالة</Button>
            </div>))}
        </div>
        <Field label="أضف صنفًا آخر" hint="أي صنف اتعدّ في هذا الجرد، حتى لو لم يتحرك بعد عدّه">
          <div className="relative">
            <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={extraQuery} onChange={(e) => setExtraQuery(e.target.value)} placeholder="ابحث بالكود أو الاسم" className="h-10 pr-9" data-testid="confirm-ask-search" />
          </div>
          {extraHits.length > 0 && (
            <div className="mt-1 divide-y rounded-lg border text-sm">
              {extraHits.map((l) => (
                <button key={l.id} type="button" className="block w-full px-3 py-1.5 text-right hover:bg-muted" onClick={() => { toggle(l.id); setExtraQuery(""); }}>
                  {l.product_code} — {l.product_name}</button>))}
            </div>)}
        </Field>
        <Field label="السبب" hint="اختياري — يظهر مع النتيجة">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} className="h-10" data-testid="confirm-ask-reason" />
        </Field>
        <EffectBox testId="confirm-ask-effect">
          <EffectLine label="أصناف للتأكيد" before={picked.size} />
          <EffectLine label="إرسال للاعتماد" before="متاح" after="مقفول حتى تتأكد" warn />
        </EffectBox>
      </FormShell>

      <FormShell open={!!decideFor} onOpenChange={(v) => !busy && !v && setDecideFor(null)} testId="confirm-decide-dialog" busy={busy} tone="warning"
        icon={<Gavel className="h-5 w-5" />} title="عدّ الصنف لم يتفق" subtitle={decideFor ? `${decideFor.product_code ?? ""} — ${decideFor.product_name}` : ""}
        description="اختر الرقم الذي يُعتمد للصنف، أو اطلب عدّه مرة أخرى (حتى 3 مرات). كل رقم محسوب على وقت العدّ الأول بعد طرح الحركات التي تمت بعده."
        primaryLabel={choice === "recount" ? "رجّعه للعدّ" : "اعتمد الرقم"} primaryTestId="confirm-decide-ok" onPrimary={decide}
        problem={choice ? null : "اختر رقمًا أو «عدّ مرة أخرى»"}
        review={{ rows: [{ label: "القرار", value: choice === "recount" ? "عدّ مرة أخرى" : `اعتماد ${choice}` }, ...(note.trim() ? [{ label: "ملاحظة", value: note.trim() }] : [])] }}>
        <div className="space-y-2" role="radiogroup" data-testid="confirm-decide-choices">
          {choices.map((c) => (
            <label key={c.qty} className={`flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-sm ${choice === String(c.qty) ? "border-primary bg-primary/5" : ""}`}>
              <input type="radio" name="confirm-choice" checked={choice === String(c.qty)} onChange={() => setChoice(String(c.qty))} />
              <span>{c.label}</span>
            </label>))}
          {decideFor && decideFor.round < 3 && (
            <label className={`flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-sm ${choice === "recount" ? "border-primary bg-primary/5" : ""}`}>
              <input type="radio" name="confirm-choice" checked={choice === "recount"} onChange={() => setChoice("recount")} data-testid="confirm-decide-recount" />
              <span>عدّ مرة أخرى (المرة {decideFor.round + 1})</span>
            </label>)}
        </div>
        <Field label="ملاحظة" hint="اختياري">
          <Input value={note} onChange={(e) => setNote(e.target.value)} className="h-10" />
        </Field>
        {decideFor && choice && choice !== "recount" && (
          <EffectBox>
            <EffectLine label="الفعلي في الجرد" before={decideFor.line_now ?? "—"} after={choice} />
          </EffectBox>)}
      </FormShell>
    </div>
  );
}
