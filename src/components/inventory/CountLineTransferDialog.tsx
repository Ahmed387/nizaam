import { useEffect, useMemo, useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { FormShell, ShellField, EffectBox, EffectLine } from "@/components/forms/FormShell";
import { CheckField } from "@/components/forms/Field";
import { DateTimeBoxes } from "@/components/forms/DateTimeBoxes";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cairoTodayDay } from "@/lib/cairoDate";
import { formatEGP } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import {
  crossCandidates, crossMax, lineTransferEffects, lineTransferLabel, lineTransferProblem, otherCountNote, previewCrossMove, previewLineTransfer,
  runCrossMove, runLineTransfer, type CrossLine, type CrossMovePreview, type LineTransferPreview,
} from "@/lib/countLineTransfer";
import {
  COST_MODES, DEFAULT_COST_MODE, batchShortText, diffText, fetchPurchaseLines, invoiceReason, purchaseLineText, serverCostMode, type PurchaseLine, type UiCostMode,
} from "@/lib/countItemMoves";

const OPEN = ["counting", "reviewing", "pending_approval"];
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
const Ltr = ({ children }: { children: React.ReactNode }) => <span dir="ltr" className="inline-block">{children}</span>;

/**
 * «تحويل من فرع / لفرع» on a count line (owner only, migrations 0405 / 0406) — the window look of FormShell: branch,
 * quantity, the day the pieces really moved, reason; and «صنف غلط وفرع غلط»: the pieces were counted in the other branch under
 * another item → pick that item and the cost, one save = transfer + «نقل بين الأصناف». «راجع قبل التنفيذ» before saving.
 */
export function CountLineTransferDialog({ item, branchId, branchName, onClose, onDone }: {
  item: { id: string; product_name: string; product_code?: string | null; system_quantity: number; actual_quantity: number | null; difference: number } | null;
  branchId: string; branchName: string; onClose: () => void; onDone: () => void;
}) {
  const today = cairoTodayDay();
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [other, setOther] = useState("");
  const [qty, setQty] = useState("");
  const [date, setDate] = useState(today);
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<LineTransferPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // «صنف غلط وفرع غلط» (0406)
  const [cross, setCross] = useState(false);
  const [otherLines, setOtherLines] = useState<CrossLine[] | null>(null);
  const [pair, setPair] = useState("");
  const [mode, setMode] = useState<UiCostMode>(DEFAULT_COST_MODE);
  const [unit, setUnit] = useState("");
  const [buys, setBuys] = useState<PurchaseLine[] | null>(null);
  const [buy, setBuy] = useState("");
  const [xp, setXp] = useState<CrossMovePreview | null>(null);
  const [xpError, setXpError] = useState<string | null>(null);

  useEffect(() => {
    if (!item) return;
    setOther(""); setQty(String(Math.abs(item.difference))); setDate(today); setReason(""); setPreview(null); setPreviewError(null);
    setCross(false); setOtherLines(null); setPair(""); setMode(DEFAULT_COST_MODE); setUnit(""); setBuys(null); setBuy(""); setXp(null);
    supabase.from("branches").select("id,name").eq("is_system", false).neq("id", branchId).order("name")
      .then(({ data }) => setBranches((data ?? []) as any));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id, branchId]);

  // the sender's stock depends on the branch and the day
  useEffect(() => {
    if (!item || !other || !date) { setPreview(null); return; }
    let live = true;
    setPreview(null); setPreviewError(null);
    previewLineTransfer({ item: item.id, otherBranch: other, qty: 1, date, reason: "" })
      .then((p) => live && setPreview(p))
      .catch((e) => live && setPreviewError(rpcErrorText(e)));
    return () => { live = false; };
  }, [item?.id, other, date]);

  // the other branch's open count lines, for «صنف غلط وفرع غلط»
  useEffect(() => {
    setOtherLines(null); setPair("");
    if (!other || !cross) return;
    let live = true;
    (async () => {
      const { data: s } = await (supabase.from("inventory_sessions" as any) as any).select("id").eq("branch_id", other).in("status", OPEN)
        .order("created_at", { ascending: false }).limit(1);
      const sid = (s as any[] | null)?.[0]?.id;
      if (!sid) { if (live) setOtherLines([]); return; }
      const { data } = await (supabase.from("inventory_session_items" as any) as any)
        .select("id, session_id, product_code, product_id, product_name, system_quantity, actual_quantity, difference, not_counted")
        .eq("session_id", sid).neq("difference", 0).limit(2000);
      if (!live) return;
      setOtherLines(((data ?? []) as any[]).filter((r) => !r.not_counted).map((r) => ({
        id: r.id, session_id: r.session_id, code: r.product_code || r.product_id, name: r.product_name,
        system: Number(r.system_quantity), actual: Number(r.actual_quantity ?? 0), difference: Number(r.difference),
      })));
    })();
    return () => { live = false; };
  }, [other, cross]);

  const code = item?.product_code ?? "";
  const candidates = useMemo(() => (item && otherLines ? crossCandidates(otherLines, item.difference, code) : []), [otherLines, item, code]);
  const pairLine = candidates.find((l) => l.id === pair) ?? null;
  const surplus = (item?.difference ?? 0) > 0;
  // the «نقل بين الأصناف» happens in the branch where the pieces are: the other one for a shortage here, this one for a surplus
  const moveBranch = surplus ? branchId : other;
  const shortItem = surplus ? pairLine?.id ?? "" : item?.id ?? "";
  const overItem = surplus ? item?.id ?? "" : pairLine?.id ?? "";
  const shortCode = surplus ? pairLine?.code ?? "" : code;
  const overCode = surplus ? code : pairLine?.code ?? "";
  const n = Number(qty);

  useEffect(() => {
    if (!cross || mode !== "invoice" || !moveBranch || !shortCode || !overCode) return;
    let live = true;
    setBuys(null);
    fetchPurchaseLines(moveBranch, [shortCode, overCode]).then((ls) => live && setBuys(ls)).catch(() => live && setBuys([]));
    return () => { live = false; };
  }, [cross, mode, moveBranch, shortCode, overCode]);
  const buyLine = buys?.find((b) => b.id === buy) ?? null;

  useEffect(() => {
    setXp(null); setXpError(null);
    if (!cross || !shortItem || !overItem || !date || !(n > 0)) return;
    let live = true;
    const t = setTimeout(() => {
      previewCrossMove({ shortItem, overItem, qty: n, date, mode: serverCostMode(mode), unit: Number(unit) || null, reason: "" })
        .then((p) => live && setXp(p))
        .catch((e) => live && setXpError(rpcErrorText(e)));
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [cross, shortItem, overItem, n, date, mode, unit]);

  if (!item) return null;
  const label = cross ? "تحويل ونقل للصنف الصحيح" : lineTransferLabel(item.difference);
  const otherName = branches.find((b) => b.id === other)?.name ?? "";
  const crossLimit = xp && pairLine ? crossMax(xp, surplus ? pairLine.difference : item.difference, surplus ? item.difference : pairLine.difference) : null;
  const crossProblem = !cross ? null
    : otherLines !== null && !candidates.length ? `لا يوجد في جرد «${otherName || "الفرع الآخر"}» المفتوح صنف ${surplus ? "فيه عجز" : "فيه زيادة"}`
    : !pairLine ? "اختر الصنف في الفرع الآخر"
    : mode === "invoice" && !(Number(unit) > 0) ? "اختر فاتورة الشراء"
    : mode === "custom" && !(Number(unit) > 0) ? "اكتب تكلفة القطعة"
    : !xp ? "جارٍ حساب الأثر…"
    : crossLimit !== null && n > crossLimit ? `أقصى كمية ${crossLimit}`
    : null;
  // with «صنف غلط وفرع غلط» the transfer is of the OTHER item, so the plain preview of this line does not apply: the combined one does
  const problem = cross
    ? (!other ? "اختر الفرع" : !date ? "اختر التاريخ" : date > today ? "لا يمكن اختيار تاريخ في المستقبل"
      : !Number.isInteger(n) || n <= 0 ? "اكتب الكمية" : null) ?? xpError ?? crossProblem ?? (!reason.trim() ? "اكتب السبب" : null)
    : previewError ?? lineTransferProblem({ otherBranch: other, qty: n, date, reason, today }, preview);
  const shortBy = surplus ? pairLine?.difference ?? 0 : item.difference;
  const overBy = surplus ? item.difference : pairLine?.difference ?? 0;
  const effects = cross
    ? (xp && pairLine && n > 0 ? [
        { label: `رصيد «${surplus ? otherName : branchName}» في المخزن`, before: String(xp.transfer.sender_now), after: String(xp.transfer.sender_now - n) },
        { label: `فرق جرد «${surplus ? otherName : branchName}» (${surplus ? pairLine.name : item.product_name})`, before: signed(shortBy), after: signed(shortBy + n) },
        { label: `فرق جرد «${surplus ? branchName : otherName}» (${surplus ? item.product_name : pairLine.name})`, before: signed(overBy), after: signed(overBy - n) },
      ] as { label: string; before: string; after: string; warn?: boolean }[] : [])
    : preview && n > 0 ? lineTransferEffects(preview, n, branchName, formatEGP) : [];
  const fromBranch = surplus ? otherName : branchName;
  const toBranch = surplus ? branchName : otherName;
  const moveFrom = surplus ? pairLine?.name ?? "" : item.product_name;
  const moveTo = surplus ? item.product_name : pairLine?.name ?? "";
  const reasonSent = () => (cross && mode === "invoice" && buyLine ? invoiceReason(reason, buyLine) : reason.trim());

  const save = async () => {
    setBusy(true);
    try {
      if (cross) {
        const r = await runCrossMove({ shortItem, overItem, qty: n, date, mode: serverCostMode(mode), unit: mode === "custom" || mode === "invoice" ? Number(unit) : null, reason: reasonSent() });
        toast.success(`تم التحويل والنقل (${r.move.number}) — ${diffText(Number(r.move.diff ?? 0), formatEGP)}`);
      } else {
        await runLineTransfer({ item: item.id, otherBranch: other, qty: n, date, reason: reason.trim() });
        toast.success(`تم التحويل — ${n} قطعة`);
      }
      onDone(); onClose();
    } catch (e) {
      toast.error(rpcErrorText(e));
    } finally { setBusy(false); }
  };

  return (
    <FormShell open={!!item} onOpenChange={(v) => !v && onClose()} testId="count-line-transfer" icon={<ArrowLeftRight className="h-5 w-5" />}
      tone="info" wide title={label}
      subtitle={surplus
        ? "القطع الزائدة جاءت من فرع آخر ولم يُسجَّل التحويل — يُسجَّل الآن بالتاريخ الذي تختاره"
        : "القطع الناقصة ذهبت لفرع آخر ولم يُسجَّل التحويل — يُسجَّل الآن بالتاريخ الذي تختاره"}
      chips={[
        { label: "الصنف", value: item.product_code ? `${item.product_name} (كود ${item.product_code})` : item.product_name },
        { label: "الفرع", value: branchName },
        { label: surplus ? "الزيادة" : "العجز", value: String(Math.abs(item.difference)) },
      ]}
      primaryLabel={label} onPrimary={save} busy={busy} problem={problem} primaryTestId="clt-save" reviewBranchId={branchId}
      review={() => (cross ? xp : preview) ? {
        title: cross ? `${label}: ${n} من «${moveFrom}» في «${fromBranch}» إلى «${moveTo}» في «${toBranch}»` : `${label}: ${n} من «${item.product_name}»`,
        rows: [
          { label: "من", value: fromBranch },
          { label: "إلى", value: toBranch },
          { label: "الصنف", value: cross ? `«${moveFrom}» ← «${moveTo}»` : item.product_code ? `${item.product_name} (كود ${item.product_code})` : item.product_name },
          { label: "الكمية", value: String(n) },
          { label: "تاريخ التحويل", value: date },
          ...(cross ? [{ label: "التكلفة", value: mode === "invoice" && buyLine ? `بسعر فاتورة ${buyLine.number} — ${formatEGP(buyLine.unit)} للقطعة` : COST_MODES.find((c) => c.key === mode)!.label }] : []),
          ...(cross && xp ? [{ label: "الأثر", value: diffText(xp.move.diff, formatEGP) }] : []),
          { label: "السبب", value: reasonSent() },
        ],
        effects: effects.map((e) => ({ label: e.label, before: e.before, after: e.after })),
        day: date,
        confirmLabel: "تأكيد وتنفيذ",
      } : null}>
      <div className="space-y-4">
        <section className="rounded-xl border p-4 space-y-2 text-sm" data-testid="clt-found">
          <div className="font-semibold text-xs text-muted-foreground">ما وجده الجرد</div>
          <EffectLine label={`«${branchName}»`} before={`نظام ${Number(item.system_quantity)}`}
            after={<>فعلي {item.actual_quantity ?? 0} (<Ltr>{signed(item.difference)}</Ltr>)</>} warn />
          {preview?.other_line && (
            <EffectLine label={`«${preview.other_name}»`} before={`نظام ${Number(preview.other_line.system)}`}
              after={`فعلي ${preview.other_line.actual ?? 0}`} />
          )}
        </section>
        <div className="grid gap-4 sm:grid-cols-2">
          <ShellField label={surplus ? "الفرع المُرسِل" : "الفرع المستلم"} required>
            <Select value={other} onValueChange={setOther}>
              <SelectTrigger className="h-10" data-testid="clt-branch"><SelectValue placeholder="— اختر —" /></SelectTrigger>
              <SelectContent>{branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
            </Select>
          </ShellField>
          <ShellField label="الكمية" htmlFor="clt-qty" required
            hint={cross && xp ? `أقصى كمية ${crossLimit} — رصيد المُرسِل الآن ${xp.transfer.sender_now}، وبتاريخ التحويل ${xp.transfer.sender_on_day}` : !cross && preview ? `أقصى كمية ${preview.max_qty} — رصيد المُرسِل الآن ${preview.sender_now}، وبتاريخ التحويل ${preview.sender_on_day}` : "بحد أقصى الفرق"}>
            <Input id="clt-qty" data-testid="clt-qty" type="number" min={1} step={1} value={qty} onChange={(e) => setQty(e.target.value)}
              className="h-10 tabular-nums" />
          </ShellField>
        </div>
        <DateTimeBoxes date={date} onDate={setDate} max={today} timeDisabled dateLabel="تاريخ التحويل" required testId="clt-date"
          note="اليوم الذي انتقلت فيه القطع فعلًا — يُراجَع عليه رصيد الفرع المُرسِل" />
        <CheckField id="clt-cross" testId="clt-cross" checked={cross} onChange={setCross} disabled={!other}
          hint={surplus
            ? "القطع مسجّلة في الفرع الآخر تحت صنف آخر (فيه عجز هناك) — يُسجَّل التحويل ونقلها لهذا الصنف في عملية واحدة"
            : "القطع عُدّت في الفرع الآخر تحت صنف آخر (فيه زيادة هناك) — يُسجَّل التحويل ونقلها للصنف الصحيح في عملية واحدة"}>
          {surplus ? "كانت مسجّلة هناك تحت صنف آخر" : "عُدّت هناك تحت صنف آخر"}
        </CheckField>
        {cross && (
          <>
            <ShellField label={surplus ? `الصنف الناقص في «${otherName}»` : `الصنف الزائد في «${otherName}»`} required
              hint={otherLines === null ? "جارٍ تحميل جرد الفرع الآخر…" : `من جرد «${otherName}» المفتوح — ${candidates.length} صنف`}>
              <Select value={pair} onValueChange={setPair} disabled={!candidates.length}>
                <SelectTrigger className="h-10" data-testid="clt-pair"><SelectValue placeholder="— اختر الصنف —" /></SelectTrigger>
                <SelectContent>{candidates.map((l) => (
                  <SelectItem key={l.id} value={l.id}>{l.name} (كود {l.code}) — {l.difference > 0 ? `زيادة +${l.difference}` : `عجز ${Math.abs(l.difference)}`}</SelectItem>
                ))}</SelectContent>
              </Select>
            </ShellField>
            <ShellField label="تكلفة القطع الداخلة إلى الصنف الصحيح" required>
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" data-testid="clt-mode">
                {COST_MODES.map((c) => {
                  const on = mode === c.key;
                  const v = c.key === "batch" ? xp?.move.batch_unit : c.key === "carry" ? xp?.move.out_unit : c.key === "own" ? xp?.move.own_unit : on ? Number(unit) || null : null;
                  return (
                    <button key={c.key} type="button" role="radio" aria-checked={on} data-testid={`clt-mode-${c.key}`}
                      onClick={() => { if (c.key !== mode) { setUnit(""); setBuy(""); } setMode(c.key); }}
                      className={`flex items-start gap-2 rounded-lg border p-2.5 text-right transition-colors ${on ? "border-primary bg-primary/5" : "bg-card hover:bg-muted/40"}`}>
                      <span className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${on ? "border-primary" : "border-muted-foreground/60"}`}>
                        {on && <span className="h-2 w-2 rounded-full bg-primary" />}</span>
                      <span className="min-w-0"><span className="block text-sm font-bold leading-6">{c.label}</span>
                        {v != null && v > 0 && <span className="block text-xs font-semibold tabular-nums">{formatEGP(v)} للقطعة</span>}
                        <span className="block text-[11px] leading-5 text-muted-foreground">{c.hint}</span></span>
                    </button>
                  );
                })}
              </div>
            </ShellField>
            {mode === "invoice" && (
              <ShellField label="فاتورة الشراء" required
                hint={buys === null ? "جارٍ تحميل فواتير شراء الصنفين…" : buys.length ? "فواتير شراء الصنفين في الفرع الذي فيه القطع، الأحدث أولًا" : "لا توجد فواتير شراء لهذين الصنفين في هذا الفرع"}>
                <Select value={buy} onValueChange={(id) => { setBuy(id); const l = buys?.find((b) => b.id === id); setUnit(l ? String(l.unit) : ""); }} disabled={!buys?.length}>
                  <SelectTrigger className="h-10" data-testid="clt-buy"><SelectValue placeholder="— اختر الفاتورة —" /></SelectTrigger>
                  <SelectContent>{(buys ?? []).map((l) => <SelectItem key={l.id} value={l.id}>{purchaseLineText(l, formatEGP)}</SelectItem>)}</SelectContent>
                </Select>
              </ShellField>
            )}
            {mode === "custom" && (
              <ShellField label="تكلفة القطعة" htmlFor="clt-unit" required>
                <Input id="clt-unit" type="number" min={0} value={unit} onChange={(e) => setUnit(e.target.value)} className="h-10 w-48 tabular-nums" data-testid="clt-unit" />
              </ShellField>
            )}
          </>
        )}
        {(cross ? xpError : previewError) && <div className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive" data-testid="clt-error">{cross ? xpError : previewError}</div>}
        {effects.length > 0 && (
          <EffectBox testId="clt-effects" note={cross ? "يُسجَّل تحويلًا مخزنيًا عاديًا ونقلًا بين الأصناف (TNQ) في جرد الفرع الذي فيه القطع — كلٌّ منهما يُتراجع عنه من صفحته." : preview ? otherCountNote(preview) : undefined}>
            {effects.map((e) => <EffectLine key={e.label} label={e.label} before={<Ltr>{e.before}</Ltr>} after={<Ltr>{e.after}</Ltr>} warn={e.warn} />)}
            {cross && xp && pairLine && (
              <>
                <EffectLine label={`«${moveFrom}» يخرج من «${toBranch}»`} before={`${xp.move.qty} × ${formatEGP(xp.move.out_unit)}`} after={formatEGP(xp.move.out_value)} />
                <EffectLine label={`«${moveTo}» يدخل «${toBranch}»`} before={`${xp.move.qty} × ${formatEGP(xp.move.in_unit)}`} after={formatEGP(xp.move.in_value)} />
                {mode === "batch" && batchShortText(xp.move) && <EffectLine label="الدفعات" before={batchShortText(xp.move)!} after="بتكلفة الصنف الخارج" warn />}
                <EffectLine label="الأرباح" before={mode === "carry" ? "نفس التكلفة" : mode === "batch" ? "سعر الدفعات" : "فرق التكلفة"} after={diffText(xp.move.diff, formatEGP)} warn={Math.abs(xp.move.diff) >= 0.005} />
              </>
            )}
          </EffectBox>
        )}
        <ShellField label="السبب" htmlFor="clt-reason" required>
          <Input id="clt-reason" data-testid="clt-reason" value={reason} onChange={(e) => setReason(e.target.value)} className="h-10"
            placeholder="مثلًا: أُخذت من الفرع ولم يُسجَّل التحويل" />
        </ShellField>
      </div>
    </FormShell>
  );
}
