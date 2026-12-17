/**
 * «نقل بين الأصناف» tab of «مقارنة الجرد» (owner 2026-12-13, migration 0388): suggestions (similar names, one item
 * short and one over in the same branch), a manual «+ نقل بين صنفين», the move window (quantity, «التكلفة» — تنقل
 * تكلفتها / تبقى زي ما هي / أحددها أنا — with the server's preview of the values) and the list of moves with «تراجع».
 */
import { useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, Plus, Undo2, Shuffle } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FormShell, EffectBox, EffectLine, ShellField } from "@/components/forms/FormShell";
import { formatEGP } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import { COST_MODES, diffText, invoiceReason, moveProblem, purchaseLinesOf, purchaseLineText, serverCostMode, shortOf as lacks, suggestItemMoves, type CostMode, type ItemLine, type MovePreview, type PurchaseLine, type UiCostMode } from "@/lib/countItemMoves";

interface MoveRow {
  id: string; session_id: string; branch_id: string; from_code: string; to_code: string; from_name: string; to_name: string; qty: number;
  cost_mode: CostMode; out_value: number; in_value: number; reason: string; status: "done" | "undone"; created_at: string;
  created_by_name: string | null; undone_by_name: string | null; undo_reason: string | null; number: string | null;
}
type Draft = { branch: string; session: string; from: string; to: string; qty: number; suggested: boolean };

const hm = (d: string) => new Date(d).toLocaleString("ar-EG", { day: "2-digit", month: "2-digit", hour: "numeric", minute: "2-digit" });

export function ItemMovesPanel({ lines, branches, onDone }: {
  lines: (ItemLine & { unit?: string | null })[]; branches: { id: string; name: string }[]; onDone: () => void;
}) {
  const nameOf = (b: string) => branches.find((x) => x.id === b)?.name ?? "";
  const pairs = useMemo(() => suggestItemMoves(lines), [lines]);
  const sessions = useMemo(() => [...new Set(lines.map((l) => l.session_id))], [lines]);
  const [moves, setMoves] = useState<MoveRow[]>([]);
  const loadMoves = () => (supabase.rpc as any)("count_item_moves_of", { p_sessions: sessions })
    .then(({ data }: any) => setMoves((data ?? []) as MoveRow[]));
  useEffect(() => { if (sessions.length) loadMoves(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [sessions.join(",")]);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [mode, setMode] = useState<UiCostMode>("carry");
  // «بسعر فاتورة شراء»: the purchase lines of the two items in the branch, and the one picked
  const [buys, setBuys] = useState<PurchaseLine[] | null>(null);
  const [buy, setBuy] = useState("");
  const [unit, setUnit] = useState("");
  const [reason, setReason] = useState("");
  const [prev, setPrev] = useState<MovePreview | null>(null);
  const [prevErr, setPrevErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [undo, setUndo] = useState<MoveRow | null>(null);
  const [undoReason, setUndoReason] = useState("");

  const open = (d: Draft) => { setDraft(d); setMode("carry"); setUnit(""); setBuy(""); setBuys(null); setReason(d.suggested ? "سُجّلت أثناء العدّ تحت صنف خطأ" : ""); setPrev(null); setPrevErr(null); };
  const branchLines = (b: string) => lines.filter((l) => l.branch_id === b);
  const shortOf = (b: string) => branchLines(b).filter((l) => lacks(l) > 0);
  const overOf = (b: string) => branchLines(b).filter((l) => !l.not_counted && Number(l.actual) > Number(l.system));

  // the server's numbers for this choice (max quantity now, both costs, the values and the loss / gain)
  useEffect(() => {
    if (!draft?.from || !draft.to || draft.from === draft.to) { setPrev(null); return; }
    let on = true;
    const t = setTimeout(() => {
      (supabase.rpc as any)("count_item_move", { p_session: draft.session, p_from_code: draft.from, p_to_code: draft.to, p_qty: draft.qty || null,
        p_cost_mode: serverCostMode(mode), p_unit_cost: Number(unit) || null, p_reason: null, p_preview: true })
        .then(({ data, error }: any) => { if (!on) return; if (error) { setPrev(null); setPrevErr(rpcErrorText(error)); } else { setPrev(data as MovePreview); setPrevErr(null); } });
    }, 250);
    return () => { on = false; clearTimeout(t); };
  }, [draft?.session, draft?.from, draft?.to, draft?.qty, mode, unit]);
  // the purchase lines are read once the window asks for them
  useEffect(() => {
    if (mode !== "invoice" || !draft?.from || !draft.to) return;
    let on = true;
    setBuys(null);
    (async () => {
      const { data: ps } = await supabase.from("products").select("id").eq("branch_id", draft.branch).in("sku", [draft.from, draft.to]);
      const ids = ((ps ?? []) as any[]).map((p) => p.id);
      if (!ids.length) { if (on) setBuys([]); return; }
      const { data } = await (supabase.from("shipment_items") as any)
        .select("id, quantity, cost_price, product:products(sku, name), shipment:shipments(shipment_number, invoice_date, status)")
        .in("product_id", ids).limit(200);
      if (on) setBuys(purchaseLinesOf((data ?? []) as any[]).slice(0, 30));
    })();
    return () => { on = false; };
  }, [mode, draft?.branch, draft?.from, draft?.to]);
  const pickBuy = (id: string) => { setBuy(id); const l = buys?.find((b) => b.id === id); setUnit(l ? String(l.unit) : ""); };
  const buyLine = buys?.find((b) => b.id === buy) ?? null;
  // the first preview caps the suggested quantity at what can move now
  useEffect(() => { if (draft && prev && draft.qty > prev.max_qty) setDraft({ ...draft, qty: prev.max_qty }); }, [prev?.max_qty]); // eslint-disable-line react-hooks/exhaustive-deps

  const problem = prevErr ?? (draft ? moveProblem({ from: draft.from, to: draft.to, qty: draft.qty, max: prev?.max_qty ?? null, mode, unit: Number(unit) || 0, reason, ownUnit: prev?.own_unit }) : null);
  const run = async () => {
    if (!draft || problem) return problem && toast.error(problem);
    setBusy(true);
    const { data, error } = await (supabase.rpc as any)("count_item_move", { p_session: draft.session, p_from_code: draft.from, p_to_code: draft.to,
      p_qty: draft.qty, p_cost_mode: serverCostMode(mode), p_unit_cost: mode === "custom" || mode === "invoice" ? Number(unit) : null,
      p_reason: mode === "invoice" && buyLine ? invoiceReason(reason, buyLine) : reason.trim(), p_preview: false });
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success(`تم النقل (${data?.number ?? ""}) — ${diffText(Number(data?.diff ?? 0), formatEGP)}`);
    setDraft(null); loadMoves(); onDone();
  };
  const runUndo = async () => {
    if (!undo || !undoReason.trim()) return;
    setBusy(true);
    const { error } = await (supabase.rpc as any)("count_item_move_undo", { p_move: undo.id, p_reason: undoReason.trim() });
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success("تم التراجع — عادت الكمية إلى الصنف الأول");
    setUndo(null); loadMoves(); onDone();
  };

  const line = (code: string) => draft ? branchLines(draft.branch).find((l) => l.code === code) : undefined;
  const fromL = draft ? line(draft.from) : undefined, toL = draft ? line(draft.to) : undefined;
  const firstBranch = branches.find((b) => shortOf(b.id).length && overOf(b.id).length)?.id ?? branches[0]?.id;

  return (
    <div className="space-y-4" data-testid="im-panel">
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-sm text-muted-foreground">إذا عُدّت البضاعة صحيحة لكن سُجّلت تحت صنف آخر: انقل الكمية إلى الصنف الصحيح بدلًا من عجز في صنف وزيادة في آخر.</div>
        <Button size="sm" variant="outline" className="ms-auto gap-1.5" data-testid="im-manual" disabled={!firstBranch}
          onClick={() => firstBranch && open({ branch: firstBranch, session: lines.find((l) => l.branch_id === firstBranch)?.session_id ?? "", from: "", to: "", qty: 1, suggested: false })}>
          <Plus className="h-4 w-4" /> نقل بين صنفين
        </Button>
      </div>

      <div className="space-y-2" data-testid="im-suggestions">
        {!pairs.length && <div className="card-elevated p-6 text-center text-muted-foreground" data-testid="im-empty">لا يوجد صنف ناقص وصنف زائد اسمهما متشابه في نفس الفرع</div>}
        {pairs.map((p) => (
          <div key={`${p.branch_id}-${p.from.code}-${p.to.code}`} data-testid={`im-pair-${p.from.code}-${p.to.code}`}
            className="card-elevated grid items-center gap-3 p-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto]">
            <div className="min-w-0 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2">
              <div className="text-[11px] text-muted-foreground">من الصنف الناقص — {nameOf(p.branch_id)}</div>
              <div className="font-semibold leading-6" title={p.from.name}>{p.from.name}</div>
              <div className="text-xs text-muted-foreground">كود <bdi className="tabular-nums">{p.from.code}</bdi> — <b className="text-destructive">{p.from.notCounted ? `لم يُعد — في النظام ${p.from.short}` : `عجز ${p.from.short}`}</b></div>
            </div>
            <ArrowLeftRight className="mx-auto h-5 w-5 text-muted-foreground rtl:rotate-0" />
            <div className="min-w-0 rounded-lg border border-success/30 bg-success/5 px-3 py-2">
              <div className="text-[11px] text-muted-foreground">إلى الصنف الزائد</div>
              <div className="font-semibold leading-6" title={p.to.name}>{p.to.name}</div>
              <div className="text-xs text-muted-foreground">كود <bdi className="tabular-nums">{p.to.code}</bdi> — <b className="text-success">زيادة +{p.to.over}</b></div>
            </div>
            <Button className="h-auto gap-1.5 whitespace-nowrap py-2" data-testid={`im-move-${p.from.code}`}
              onClick={() => open({ branch: p.branch_id, session: p.session_id, from: p.from.code, to: p.to.code, qty: p.qty, suggested: true })}>
              <ArrowLeftRight className="h-4 w-4" /> نقل {p.qty} للصنف الصحيح</Button>
          </div>
        ))}
      </div>

      {moves.length > 0 && (
        <div className="card-elevated divide-y" data-testid="im-moves">
          <div className="px-4 py-2.5 text-sm font-semibold">عمليات النقل في هذا الجرد ({moves.length})</div>
          {moves.map((m) => (
            <div key={m.id} data-testid={`im-row-${m.id}`}
              className={`grid items-center gap-3 px-4 py-3 text-sm md:grid-cols-[12rem_minmax(0,1fr)_12rem_auto] ${m.status === "undone" ? "opacity-60" : ""}`}>
              <div className="leading-5">
                <div className="whitespace-nowrap font-semibold tabular-nums"><bdi>{m.number ?? ""}</bdi></div>
                <div className="text-xs text-muted-foreground">{nameOf(m.branch_id)}</div>
                <div className="text-xs text-muted-foreground">{m.created_by_name} — {hm(m.created_at)}</div>
              </div>
              <div className="min-w-0 leading-6">
                <div><b className="tabular-nums">{m.qty}</b> من «{m.from_name}» <span className="text-muted-foreground">({m.from_code})</span></div>
                <div>إلى «{m.to_name}» <span className="text-muted-foreground">({m.to_code})</span></div>
                <div className="text-xs text-muted-foreground">السبب: {m.reason}</div>
              </div>
              <div className="leading-5 text-xs">
                <div className="font-semibold">{COST_MODES.find((c) => c.key === m.cost_mode)?.label}</div>
                <div className={Number(m.in_value) < Number(m.out_value) ? "text-destructive" : Number(m.in_value) > Number(m.out_value) ? "text-success" : "text-muted-foreground"}>
                  {diffText(Number(m.in_value) - Number(m.out_value), formatEGP)}</div>
              </div>
              <div className="justify-self-end">{m.status === "undone"
                ? <span className="text-xs text-muted-foreground" title={m.undo_reason ?? ""}>تم التراجع — {m.undone_by_name}</span>
                : <Button size="sm" variant="outline" className="h-8 gap-1" data-testid={`im-undo-${m.id}`} onClick={() => { setUndo(m); setUndoReason(""); }}>
                    <Undo2 className="h-3.5 w-3.5" /> تراجع</Button>}</div>
            </div>))}
        </div>
      )}

      {draft && (
        <FormShell open onOpenChange={(v) => !v && setDraft(null)} testId="im-act" icon={<Shuffle className="h-5 w-5" />} wide
          title={fromL && toL ? `نقل ${draft.qty || ""} للصنف الصحيح` : "نقل بين صنفين"} subtitle={nameOf(draft.branch)}
          primaryLabel="نفّذ النقل" onPrimary={run} busy={busy} problem={problem} reviewBranchId={draft.branch}
          review={() => prev && fromL && toL ? {
            title: `نقل ${draft.qty} من «${fromL.name}» إلى «${toL.name}»`,
            rows: [{ label: "الفرع", value: nameOf(draft.branch) }, { label: "من", value: `${fromL.name} (كود ${fromL.code})` },
              { label: "إلى", value: `${toL.name} (كود ${toL.code})` }, { label: "الكمية", value: String(draft.qty) },
              { label: "التكلفة", value: mode === "invoice" && buyLine ? `بسعر فاتورة ${buyLine.number} — ${formatEGP(buyLine.unit)} للقطعة` : COST_MODES.find((c) => c.key === mode)!.label }, { label: "الأثر", value: diffText(prev.diff, formatEGP) },
              { label: "السبب", value: reason.trim() }],
            effects: [
              { label: `«${fromL.name}» في المخزن`, before: prev.from_now, after: prev.from_now - draft.qty },
              { label: `«${toL.name}» في الجرد`, before: `نظام ${prev.to_system}`, after: `نظام ${Number(prev.to_system) + draft.qty} (الفعلي ${prev.to_actual})` },
            ],
            confirmLabel: "تأكيد وتنفيذ",
          } : null}>
          <div className="space-y-4">
            {!draft.suggested && (
              <div className="grid gap-3 sm:grid-cols-3">
                {branches.length > 1 && <ShellField label="الفرع" required>
                  <Select value={draft.branch} onValueChange={(b) => setDraft({ ...draft, branch: b, session: lines.find((l) => l.branch_id === b)?.session_id ?? "", from: "", to: "" })}>
                    <SelectTrigger className="h-10" data-testid="im-branch"><SelectValue /></SelectTrigger>
                    <SelectContent>{branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
                  </Select></ShellField>}
                <ShellField label="من الصنف الناقص" required>
                  <Select value={draft.from} onValueChange={(c) => setDraft({ ...draft, from: c })}>
                    <SelectTrigger className="h-10" data-testid="im-from"><SelectValue placeholder="— اختر —" /></SelectTrigger>
                    <SelectContent>{shortOf(draft.branch).map((l) => <SelectItem key={l.code} value={l.code}>{l.name} — {l.not_counted ? `لم يُعد (${lacks(l)})` : `عجز ${lacks(l)}`}</SelectItem>)}</SelectContent>
                  </Select></ShellField>
                <ShellField label="إلى الصنف الزائد" required>
                  <Select value={draft.to} onValueChange={(c) => setDraft({ ...draft, to: c })}>
                    <SelectTrigger className="h-10" data-testid="im-to"><SelectValue placeholder="— اختر —" /></SelectTrigger>
                    <SelectContent>{overOf(draft.branch).map((l) => <SelectItem key={l.code} value={l.code}>{l.name} — زيادة +{Number(l.actual) - Number(l.system)}</SelectItem>)}</SelectContent>
                  </Select></ShellField>
              </div>
            )}
            {fromL && toL && (
              <section className="rounded-xl border p-4 space-y-2 text-sm" data-testid="im-found">
                <div className="font-semibold text-xs text-muted-foreground">ما وجده الجرد</div>
                <EffectLine label={`${fromL.name} (كود ${fromL.code})`} before={`نظام ${fromL.system}`} after={fromL.not_counted ? "لم يُعد" : `فعلي ${fromL.actual} (${Number(fromL.actual) - Number(fromL.system)})`} warn />
                <EffectLine label={`${toL.name} (كود ${toL.code})`} before={`نظام ${toL.system}`} after={`فعلي ${toL.actual} (+${Number(toL.actual) - Number(toL.system)})`} warn />
              </section>
            )}
            <ShellField label="الكمية" required hint={prev ? `أقصى كمية الآن ${prev.max_qty}${prev.sold_since > 0 ? ` — ${prev.sold_since} منها بيعت أو تحركت بعد بداية الجرد فلا تُنقل` : ""}` : undefined}>
              <Input type="number" min={1} step={1} value={draft.qty || ""} className="h-10 w-40 tabular-nums" data-testid="im-qty"
                onChange={(e) => setDraft({ ...draft, qty: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
            </ShellField>
            <ShellField label="تكلفة القطع الداخلة إلى الصنف الصحيح" required>
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" data-testid="im-mode">
                {COST_MODES.map((c) => {
                  const on = mode === c.key;
                  const v = c.key === "carry" ? prev?.out_unit : c.key === "own" ? prev?.own_unit : c.key === mode ? Number(unit) || null : null;
                  return (
                    <button key={c.key} type="button" role="radio" aria-checked={on} data-testid={`im-mode-${c.key}`}
                      onClick={() => { if (c.key !== mode) { setUnit(""); setBuy(""); } setMode(c.key); }}
                      className={`flex items-start gap-2 rounded-lg border p-2.5 text-right transition-colors ${on ? "border-primary bg-primary/5" : "bg-card hover:bg-muted/40"}`}>
                      <span className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${on ? "border-primary" : "border-muted-foreground/60"}`}>
                        {on && <span className="h-2 w-2 rounded-full bg-primary" />}</span>
                      <span className="min-w-0"><span className="block text-sm font-bold leading-6">{c.label}</span>
                        {v != null && v > 0 && <span className="block text-xs font-semibold tabular-nums">{formatEGP(v)} للقطعة</span>}
                        {c.key === "own" && prev && !(prev.own_unit > 0) && <span className="block text-xs text-destructive">الصنف ليس له تكلفة</span>}
                        <span className="block text-[11px] leading-5 text-muted-foreground">{c.hint}</span></span>
                    </button>
                  );
                })}
              </div>
            </ShellField>
            {mode === "invoice" && (
              <ShellField label="فاتورة الشراء" required
                hint={buys === null ? "جارٍ تحميل فواتير شراء الصنفين…" : buys.length ? "فواتير شراء الصنفين في هذا الفرع، الأحدث أولًا" : "لا توجد فواتير شراء لهذين الصنفين في هذا الفرع"}>
                <Select value={buy} onValueChange={pickBuy} disabled={!buys?.length}>
                  <SelectTrigger className="h-10" data-testid="im-buy"><SelectValue placeholder="— اختر الفاتورة —" /></SelectTrigger>
                  <SelectContent>{(buys ?? []).map((l) => <SelectItem key={l.id} value={l.id}>{purchaseLineText(l, formatEGP)}</SelectItem>)}</SelectContent>
                </Select>
              </ShellField>
            )}
            {mode === "custom" && (
              <ShellField label="تكلفة القطعة" required>
                <Input type="number" min={0} value={unit} onChange={(e) => setUnit(e.target.value)} className="h-10 w-48 tabular-nums" data-testid="im-unit" />
              </ShellField>
            )}
            {prev && fromL && toL && (
              <EffectBox testId="im-effect">
                <EffectLine label={`«${fromL.name}» يخرج من المخزن`} before={`${prev.qty} × ${formatEGP(prev.out_unit)}`} after={formatEGP(prev.out_value)} />
                <EffectLine label={`«${toL.name}» يدخل المخزن`} before={`${prev.qty} × ${formatEGP(prev.in_unit)}`} after={formatEGP(prev.in_value)} />
                <EffectLine label="الأرباح" before={mode === "carry" ? "نفس التكلفة" : "فرق التكلفة"} after={diffText(prev.diff, formatEGP)} warn={Math.abs(prev.diff) >= 0.005} />
                <EffectLine label="الجرد بعدها" before={`عجز ${prev.short} / زيادة ${prev.over}`} after={`عجز ${prev.short - prev.qty} / زيادة ${prev.over - prev.qty}`} />
              </EffectBox>
            )}
            {prevErr && <div className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive" data-testid="im-error">{prevErr}</div>}
            <ShellField label="السبب" required>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثلًا: سُجّلت أثناء العدّ تحت صنف خطأ" data-testid="im-reason" />
            </ShellField>
          </div>
        </FormShell>
      )}

      {undo && (
        <FormShell open onOpenChange={(v) => !v && setUndo(null)} testId="im-undo" icon={<Undo2 className="h-5 w-5" />} tone="warning"
          title={`تراجع عن نقل ${undo.qty}`} subtitle={`${undo.to_name} ← ${undo.from_name}`}
          primaryLabel="تأكيد التراجع" onPrimary={runUndo} busy={busy} problem={!undoReason.trim() ? "اكتب السبب" : null}>
          <EffectBox>
            <EffectLine label={undo.to_name} before={`−${undo.qty}`} after="تعود إلى الصنف الأول" />
            <EffectLine label="الأرباح" before={diffText(Number(undo.in_value) - Number(undo.out_value), formatEGP)} after="يُلغى بقيد عكسي" />
          </EffectBox>
          <ShellField label="السبب" required>
            <Input value={undoReason} onChange={(e) => setUndoReason(e.target.value)} data-testid="im-undo-reason" />
          </ShellField>
        </FormShell>
      )}
    </div>
  );
}
