/**
 * «إلغاء الجرد» and «مسح الجرد» from the row menu of «جرد الفرع» (0416, owner «نفذ» 2026-12-19).
 *  - CountCancelDialog: a count not approved yet; nothing in stock moves; the one who opened it is told in the bell.
 *  - CountDeleteDialog: an approved count, owner only, even when operations happened after it. Two warnings (owner
 *    «يحذر برسالتين»): this window first — the operations on its items after the approval and what a salary / distribution
 *    already paid — then «راجع قبل التنفيذ» with exactly what the delete writes (server dry run).
 */
import { useEffect, useState } from "react";
import { Ban, Eraser, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { FormShell, ShellField, EffectBox, EffectLine } from "@/components/forms/FormShell";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTime, formatEGP } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import type { ReviewSpec } from "@/lib/review";
import {
  cancelOpenCount, deleteCount, fetchDeletePreview, opsSummary, stockValueBack, type DeleteDry, type DeletePreview,
} from "@/lib/countDelete";

const money = (x: number) => formatEGP(x);
const signed = (x: number) => <span dir="ltr" className="tabular-nums">{x > 0 ? `+${x}` : x}</span>;

export interface CountRowInfo { id: string; session_number?: number | string | null; created_at?: string | null; branchName?: string | null; openedBy?: string | null }

export function CountCancelDialog({ row, isMine, onClose, onDone }: { row: CountRowInfo; isMine: boolean; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const review = (): ReviewSpec => ({
    title: `إلغاء الجرد ${row.session_number ?? ""}`.trim(),
    rows: [
      { label: "الجرد", value: `رقم ${row.session_number ?? "—"} — فُتح ${formatDateTime(row.created_at ?? null)}` },
      { label: "الكميات", value: "لا يتغير شيء: الجرد لم يُعتمد" },
      { label: "الإشعار", value: isMine ? "أنت من فتح الجرد — لا إشعار" : `يصل إشعار لمن فتح الجرد${row.openedBy ? ` (${row.openedBy})` : ""}` },
      { label: "السبب", value: reason.trim() || "بدون سبب" },
      { label: "مكانه بعد الإلغاء", value: "تبويب «الجرود الملغاة»، والتقرير يفتح للقراءة" },
    ],
    confirmLabel: "تأكيد الإلغاء",
  });
  const run = async () => {
    setBusy(true);
    try { await cancelOpenCount(row.id, reason); toast.success("تم إلغاء الجرد"); onDone(); }
    catch (e) { toast.error(rpcErrorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <FormShell open onOpenChange={(o) => { if (!o) onClose(); }} busy={busy} tone="warning" icon={<Ban className="h-5 w-5" />} testId="count-cancel"
      title="إلغاء الجرد" subtitle={`رقم ${row.session_number ?? "—"}`}
      description="الجرد لم يُعتمد، فلا تتغير أي كمية. ينتقل إلى «الجرود الملغاة» مع السبب ومن ألغاه ومتى."
      primaryLabel="التالي: راجع قبل التنفيذ" primaryTestId="count-cancel-ok" onPrimary={run} review={review}>
      {!isMine && (
        <div className="rounded-lg border border-info/40 bg-info/5 p-3 text-sm" data-testid="count-cancel-notify">
          سيصل إشعار لمن فتح الجرد{row.openedBy ? ` (${row.openedBy})` : ""} بأن الجرد أُلغي، مع السبب إن كتبته.
        </div>)}
      <ShellField label="سبب الإلغاء" hint="اختياري — يظهر في «الجرود الملغاة» وفي الإشعار">
        <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="count-cancel-reason" />
      </ShellField>
    </FormShell>
  );
}

export function CountDeleteDialog({ row, onClose, onDone }: { row: CountRowInfo; onClose: () => void; onDone: () => void }) {
  const [p, setP] = useState<DeletePreview | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let off = false;
    fetchDeletePreview(row.id).then((x) => { if (!off) setP(x); }).catch((e) => { toast.error(rpcErrorText(e)); onClose(); });
    return () => { off = true; };
  }, [row.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const dry = p?.dry ?? null;
  const warn = !!p && (p.ops.length > 0 || p.paid.length > 0);
  const back = dry ? stockValueBack(dry.entries) : 0;

  const review = (): ReviewSpec | null => {
    if (!p || !dry) return null;
    return {
      title: `مسح الجرد ${row.session_number ?? ""} — رجوع كل ما عمله الاعتماد`.trim(),
      rows: [
        { label: "الجرد", value: `رقم ${row.session_number ?? "—"} — اعتُمد ${formatDateTime(p.approved_at)}${p.provisional ? " (تسوية مؤقتة)" : ""}` },
        { label: "أصناف ترجع كميتها", value: `${dry.items.length} صنف — كل صنف يرجع بفرق الجرد فقط` },
        dry.negative.length ? { label: "أصناف ستصبح بالسالب", value: `${dry.negative.length} صنف — كما كانت قبل الاعتماد أو لأنها بيعت بعده` } : null,
        { label: "قيود الجرد التي تُعكس", value: dry.entries.length ? `${dry.entries.length} قيد — كل قيد في يومه` : "لا يوجد" },
        dry.people.length ? { label: "الموظفون والشركاء", value: `${dry.people.length} حركة تُلغى أو تُرد` } : null,
        p.ops.length ? { label: "عمليات بعد الاعتماد", value: `${p.ops.length} عملية — تبقى كما هي` } : null,
        { label: "السبب", value: reason.trim() || "بدون سبب" },
        { label: "الجرد", value: "يصبح «ممسوح» في تبويب «الجرود الملغاة»" },
      ],
      amountLabel: "قيمة المخزون التي ترجع", amount: <span dir="ltr">{money(back)}</span>,
      effects: [{ label: "تكلفة البضاعة المتاحة (أثر المسح)", before: money(0), after: money(back), warn: back < 0 }],
      effectsNode: <DeleteDetails dry={dry} />,
      confirmLabel: "تأكيد المسح",
      wide: true,
    };
  };

  const run = async () => {
    setBusy(true);
    try { await deleteCount(row.id, reason); toast.success("تم مسح الجرد ورجعت الكميات والقيود"); onDone(); }
    catch (e) { toast.error(rpcErrorText(e)); }
    finally { setBusy(false); }
  };

  return (
    <FormShell open onOpenChange={(o) => { if (!o) onClose(); }} busy={busy || !p} tone="warning" icon={<Eraser className="h-5 w-5" />} xwide testId="count-delete"
      title="مسح الجرد" subtitle={`رقم ${row.session_number ?? "—"} — للمالك فقط`}
      description="المسح يرجّع كل ما عمله اعتماد الجرد: الكميات بفرق الجرد، وقيود فروقات الجرد في يومها، والسلف والجزاءات والمكافآت وحركات الشركاء التي سجّلها. ما حصل بعد الاعتماد من بيع أو شراء يبقى كما هو."
      primaryLabel="التالي: راجع قبل التنفيذ" primaryTestId="count-delete-ok" onPrimary={run} review={review}
      problem={!p ? "جارٍ تجهيز ما سيحدث…" : !dry ? "تعذر تجهيز المراجعة" : null} showProblem={!!p && !dry}>
      {p && (warn ? (
        <div className="space-y-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm" data-testid="count-delete-warning">
          <div className="flex items-center gap-2 font-bold text-destructive"><TriangleAlert className="h-4 w-4" /> تنبيه: حصلت عمليات على هذا الجرد بعد اعتماده</div>
          {p.ops.length > 0 && (
            <>
              <div>{p.ops.length >= 200 ? "أكثر من 200" : p.ops.length} عملية على أصنافه بعد الاعتماد ({opsSummary(p.ops)}). تبقى كما هي، والمسح يرجّع فرق الجرد فقط، فقد يصبح بعض الأصناف بالسالب.</div>
              <div className="max-h-64 overflow-auto rounded-md border bg-background" data-wide>
                <table className="w-full min-w-[640px] text-xs" data-testid="count-delete-ops">
                  <thead className="bg-muted/50"><tr><th className="p-1.5 text-right">العملية</th><th className="p-1.5 text-right">المستند</th>
                    <th className="p-1.5 text-right">الصنف</th><th className="p-1.5 text-center">الكمية</th><th className="p-1.5 text-right">الوقت</th></tr></thead>
                  <tbody>
                    {p.ops.map((o, k) => (
                      <tr key={k} className="border-t">
                        <td className="p-1.5">{o.kind}</td><td className="p-1.5"><bdi>{o.doc ?? "—"}</bdi></td><td className="p-1.5">{o.item ?? "—"}</td>
                        <td className="p-1.5 text-center">{signed(Number(o.qty))}</td><td className="p-1.5 tabular-nums">{formatDateTime(o.at)}</td>
                      </tr>))}
                  </tbody>
                </table>
              </div>
            </>)}
          {p.paid.length > 0 && (
            <div data-testid="count-delete-paid">
              <div className="font-semibold">صُرف أو خُصم بالفعل:</div>
              <ul className="list-disc ps-5">{p.paid.map((x, k) => <li key={k}>{x.who ?? "—"}: {x.text}{x.doc ? <> (سند <bdi>{x.doc}</bdi>)</> : null}</li>)}</ul>
              <div className="text-muted-foreground">ما صُرف يُرد في الاتجاه العكسي مع مرتب أو أرباح هذا الشهر — التفاصيل في «راجع قبل التنفيذ».</div>
            </div>)}
        </div>
      ) : (
        <div className="rounded-lg border p-3 text-sm text-muted-foreground" data-testid="count-delete-clean">لم تحدث أي عملية على أصناف هذا الجرد بعد اعتماده، ولم يُصرف شيء مما سجّله على الموظفين أو الشركاء.</div>
      ))}
      {dry && (
        <EffectBox testId="count-delete-summary">
          <EffectLine label="أصناف ترجع كميتها" before={`${dry.items.length} صنف`} />
          <EffectLine label="أصناف ستصبح بالسالب" before={`${dry.negative.length} صنف`} warn={dry.negative.length > 0} />
          <EffectLine label="قيود تُعكس" before={`${dry.entries.length} قيد`} />
        </EffectBox>)}
      <ShellField label="سبب المسح" hint="اختياري — يظهر في «الجرود الملغاة»">
        <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="count-delete-reason" />
      </ShellField>
    </FormShell>
  );
}

/** «راجع قبل التنفيذ» of the delete: every item before → after, the entries reversed, the people, where it shows */
function DeleteDetails({ dry }: { dry: DeleteDry }) {
  return (
    <div className="mt-2 space-y-4 border-t pt-2 text-xs leading-6" data-testid="count-delete-review">
      <section>
        <div className="mb-1 font-semibold">الأصناف ({dry.items.length})</div>
        <div className="max-h-80 overflow-auto rounded-md border" data-wide>
          <table className="w-full min-w-[560px]">
            <thead className="bg-muted/50"><tr><th className="p-1.5 text-right">الصنف</th><th className="p-1.5 text-center">الحالية ← بعد المسح</th><th className="p-1.5 text-center">التغيير</th></tr></thead>
            <tbody>
              {dry.items.map((i, k) => (
                <tr key={k} className="border-t" data-testid={`delete-item-${i.code ?? k}`}>
                  <td className="p-1.5"><bdi className="font-medium">{i.code ?? "—"} — {i.name ?? ""}</bdi></td>
                  <td className={`p-1.5 text-center ${i.after < 0 ? "text-destructive" : ""}`}><span dir="ltr" className="tabular-nums">{i.before} → <b>{i.after}</b></span></td>
                  <td className="p-1.5 text-center">{signed(i.change)}</td>
                </tr>))}
            </tbody>
          </table>
        </div>
      </section>
      <section data-testid="count-delete-docs">
        <div className="mb-1 font-semibold">المستندات والقيود التي ستُسجَّل</div>
        <div>مستند تسوية مخزون «مسح جرد» — {dry.items.length} صنف (رقمه بوقت التنفيذ، مثل <bdi dir="ltr" className="whitespace-nowrap">{dry.number || "JRDR-…"}</bdi>).</div>
        {dry.entries.length === 0 && <div className="text-muted-foreground">لا يوجد قيد للعكس.</div>}
        {dry.entries.map((e, k) => (
          <div key={k} className="mt-1 overflow-x-auto rounded-md border" data-wide>
            <div className="bg-muted/40 px-2 py-1 font-medium">{e.description} — {e.date}</div>
            <table className="w-full min-w-[560px]">
              <thead><tr><th className="p-1.5 text-right">الحساب</th><th className="p-1.5 text-center">مدين</th><th className="p-1.5 text-center">دائن</th><th className="p-1.5 text-right">البيان</th></tr></thead>
              <tbody>
                {e.lines.map((l, j) => (
                  <tr key={j} className="border-t">
                    <td className="p-1.5">{l.account}</td>
                    <td className="p-1.5 text-center tabular-nums">{Number(l.debit) ? money(Number(l.debit)) : ""}</td>
                    <td className="p-1.5 text-center tabular-nums">{Number(l.credit) ? money(Number(l.credit)) : ""}</td>
                    <td className="p-1.5 text-muted-foreground">{l.description}</td>
                  </tr>))}
              </tbody>
            </table>
          </div>))}
      </section>
      {dry.people.length > 0 && (
        <section data-testid="count-delete-people">
          <div className="mb-1 font-semibold">على الموظفين والشركاء</div>
          <ul className="list-disc ps-5">{dry.people.map((x, k) => <li key={k}>{x.text}</li>)}</ul>
        </section>)}
      <section>
        <div className="mb-1 font-semibold">أين سيظهر ذلك</div>
        <ul className="list-disc ps-5">
          <li>رصيد كل صنف في «المخزون» وكارت الصنف وحركة الصنف، بسبب «مسح جرد».</li>
          <li>عكس قيد فروقات الجرد في «دفتر اليومية» في يوم القيد الأصلي، فيرجع «فروقات الجرد» في قائمة الدخل كما كان.</li>
          {dry.people.length > 0 && <li>السلف والجزاءات والمكافآت في صفحة الموظف وعند صرف المرتب، وما على الشريك في صفحة الشريك.</li>}
          <li>الجرد ينتقل إلى «الجرود الملغاة» مكتوبًا عليه «ممسوح» ومن مسحه ومتى والسبب.</li>
        </ul>
      </section>
    </div>
  );
}
