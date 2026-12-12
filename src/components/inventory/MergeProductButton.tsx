import { FieldTitle } from "@/components/forms/Field";
import { useEffect, useState } from "react";
import { ArrowLeftRight, GitMerge } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { formatEGP } from "@/lib/format";
import { PermTable } from "@/components/PermTable";
import { rpcErrorText } from "@/lib/rpcError";
import { mergeNameOptions, mergeNameToSend } from "@/lib/mergeCandidates";
import {
  keepProductAdvice, levelToSend, monthLabel, movedLines, oldCodeNote,
  type ProductMergeCandidate, type ProductMergeCandidates, type ProductMergePreview,
} from "@/lib/productMerge";

/**
 * «دمج صنف تاني» — owner only (migration 0298, `merge_products`). Two codes of the same item become one code in every
 * branch. The owner picks the other code, which one stays, the name and the min level (one value for all branches),
 * sees the PREVIEW (the server runs the real merge and rolls it back: stock / average / value per branch, the rows moved,
 * the profit change of every month after re-costing the sales on their dates), then confirms. The old code is archived,
 * never deleted; its documents keep their numbers, amounts and line names.
 */
export function MergeProductButton({ sku, name, me, icon = false, onDone }: {
  sku: string; name: string; me?: { documents: number; quantity: number };
  /** row use: an icon button with a title (the row «⋮» lists it by that title) */
  icon?: boolean;
  onDone?: (keptSku: string) => void;
}) {
  const { isOwner } = useAuth();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<ProductMergeCandidate[]>([]);
  const [mode, setMode] = useState<"search" | "similar">("similar");
  const [searching, setSearching] = useState(false);
  const [other, setOther] = useState<ProductMergeCandidate | null>(null);
  const [keepThis, setKeepThis] = useState(true);
  const [note, setNote] = useState("");
  const [nameChoice, setNameChoice] = useState("");
  const [customName, setCustomName] = useState("");
  const [minText, setMinText] = useState("");
  const [lowText, setLowText] = useState("");
  const [preview, setPreview] = useState<ProductMergePreview | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || other) return;
    const term = q.trim();
    if (term.length === 1) return;
    const timer = setTimeout(async () => {
      setSearching(true);
      const { data, error } = await (supabase.rpc as any)("merge_product_candidates", { p_sku: sku, p_query: term || null });
      setSearching(false);
      if (error) { toast.error(rpcErrorText(error)); setHits([]); return; }
      const res = data as ProductMergeCandidates;
      setMode(res?.mode ?? "search");
      setHits(res?.results ?? []);
    }, term ? 300 : 0);
    return () => clearTimeout(timer);
  }, [q, open, other, sku]);

  if (!isOwner) return null;

  const fromSku = keepThis ? other?.sku : sku;
  const intoSku = keepThis ? sku : other?.sku;
  const keptName = keepThis ? name : other?.name ?? "";
  const goneName = keepThis ? other?.name ?? "" : name;
  const nameOptions = other ? mergeNameOptions(keptName, goneName) : [];
  const finalName = mergeNameToSend(nameChoice || keptName, customName);
  const minLevel = levelToSend(minText), lowAlert = levelToSend(lowText);
  const levelsBad = minLevel === "bad" || lowAlert === "bad";
  const resetChoices = () => { setNameChoice(""); setCustomName(""); setPreview(null); };

  const run = async (apply: boolean) => {
    if (!fromSku || !intoSku || levelsBad) return;
    setBusy(true);
    try {
      const { data, error } = await (supabase.rpc as any)("merge_products", {
        p_from_sku: fromSku, p_into_sku: intoSku, p_apply: apply, p_name: finalName || null,
        p_min_level: minLevel, p_low_alert: lowAlert,
      });
      if (error) throw error;
      const res = data as ProductMergePreview;
      if (apply) {
        toast.success(`تم دمج الكود ${res.from.sku} في ${res.into.sku}: «${res.after.name}»`);
        setOpen(false); onDone?.(res.into.sku);
      } else setPreview(res);
    } catch (e: any) {
      toast.error(rpcErrorText(e) || "تعذر الدمج");
    } finally {
      setBusy(false);
    }
  };

  const start = () => { setQ(""); setHits([]); setMode("similar"); setOther(null); setKeepThis(true); setNote(""); setMinText(""); setLowText(""); resetChoices(); setOpen(true); };
  const pick = (h: ProductMergeCandidate) => {
    setOther(h);
    const a = me ? keepProductAdvice(me, h) : { keepThis: true, note: "" };
    setKeepThis(a.keepThis); setNote(a.note); resetChoices();
  };
  const moved = movedLines(preview?.moved);

  return (
    <>
      {icon
        ? <Button size="icon" variant="ghost" className="h-8 w-8" title="دمج صنف آخر" onClick={start}><GitMerge className="w-4 h-4" /></Button>
        : <Button variant="outline" onClick={start}><GitMerge className="w-4 h-4 ml-1" /> دمج صنف آخر</Button>}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto" dir="rtl">
          <DialogHeader>
            <DialogTitle>دمج صنفين في كود واحد</DialogTitle>
            <DialogDescription>
              كل فواتير وحركات الكود الذي سيتم إزالته يتم نقله للكود الباقي في كل فرع، والكمية يتم جمعه، والكود القديم يتم أرشفته (لا يتم حذفه).
              بعدها تكلفة المبيعات يتم احتسابه مرة أخرى على تاريخها.
            </DialogDescription>
          </DialogHeader>

          {!other ? (
            <div className="space-y-2">
              <FieldTitle>اختر الصنف الآخر</FieldTitle>
              <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="اكتب أي جزء من الاسم أو الكود — بأي ترتيب" />
              <div className="max-h-80 overflow-y-auto rounded border divide-y">
                {mode === "similar" && hits.length > 0 && <div className="px-3 py-1.5 text-xs font-semibold bg-muted/50">أصناف اسمها قريب من «{name}»</div>}
                {searching && <div className="px-3 py-4 text-sm text-muted-foreground">بدوّر…</div>}
                {!searching && hits.map((h) => (
                  <button key={h.sku} type="button" onClick={() => pick(h)}
                    className="w-full text-right px-3 py-2 text-sm grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 hover:bg-muted">
                    <span className="font-medium">{h.name}</span>
                    <span className="text-xs tabular-nums">كود {h.sku}</span>
                    <span className="text-xs text-muted-foreground">
                      رصيد {h.quantity} · {h.documents} سطر فاتورة · {h.branches} فرع{h.legacy_code ? ` · قديم ${h.legacy_code}` : ""}
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums">{h.selling_price != null ? formatEGP(h.selling_price) : ""}</span>
                  </button>
                ))}
                {!searching && hits.length === 0 && (
                  <div className="px-3 py-4 text-sm text-muted-foreground">
                    {q.trim().length === 0 ? "لا توجد أصناف اسمها قريب — اكتب جزء من اسم الصنف الآخر أو كوده" : q.trim().length === 1 ? "اكتب حرف أيضاً" : "لا يوجد صنف بالكلام هذا"}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid gap-2 sm:grid-cols-2 text-sm">
                <div className="rounded border border-destructive/40 p-3">
                  <div className="text-xs text-destructive font-semibold">سيتم إزالة (يُؤرشف)</div>
                  <div className="font-bold">{goneName}</div>
                  <div className="text-xs text-muted-foreground">كود {fromSku}</div>
                </div>
                <div className="rounded border border-success/50 p-3">
                  <div className="text-xs text-success font-semibold">سيبقى</div>
                  <div className="font-bold">{keptName}</div>
                  <div className="text-xs text-muted-foreground">كود {intoSku}</div>
                </div>
              </div>
              {note && <p className="text-xs text-muted-foreground">{note}</p>}
              <div className="grid gap-3 sm:grid-cols-2 text-sm">
                <div className="space-y-1.5">
                  <Label>الاسم بعد الدمج</Label>
                  {[...nameOptions, "__custom"].map((n) => (
                    <label key={n} className="flex items-center gap-2 cursor-pointer">
                      <input type="radio" name="merge-product-name" checked={(nameChoice || keptName) === n}
                        onChange={() => { setNameChoice(n); setPreview(null); }} />
                      <span>{n === "__custom" ? "اسم آخر" : n}</span>
                    </label>
                  ))}
                  {nameChoice === "__custom" && (
                    <Input value={customName} onChange={(e) => { setCustomName(e.target.value); setPreview(null); }} placeholder="اكتب الاسم" aria-label="اسم الصنف الجديد" />
                  )}
                </div>
                <div className="space-y-1.5">
                  <FieldTitle>الحد الأدنى (قيمة واحدة لكل الفروع)</FieldTitle>
                  <Input inputMode="decimal" value={minText} onChange={(e) => { setMinText(e.target.value); setPreview(null); }}
                    placeholder="فارغ = مثل الكود الباقي" aria-label="الحد الأدنى" />
                  <FieldTitle>تنبيه النقص</FieldTitle>
                  <Input inputMode="decimal" value={lowText} onChange={(e) => { setLowText(e.target.value); setPreview(null); }}
                    placeholder="فارغ = مثل الكود الباقي" aria-label="تنبيه النقص" />
                  {levelsBad && <p className="text-xs text-destructive">اكتب رقم صفر أو أكبر.</p>}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" disabled={busy} onClick={() => { setKeepThis((v) => !v); setNote(""); resetChoices(); }}>
                  <ArrowLeftRight className="w-4 h-4 ml-1" /> اعكس (من يبقى)
                </Button>
                <Button variant="outline" size="sm" disabled={busy} onClick={() => { setOther(null); setPreview(null); }}>اختر صنف آخر</Button>
                {!preview && <Button size="sm" className="btn-gradient" disabled={busy || !finalName || levelsBad} onClick={() => run(false)}>{busy ? "بحسب…" : "معاينة قبل الدمج"}</Button>}
              </div>

              {preview && (
                // small fixed tables: no column tools here (data-no-resize)
                <div className="space-y-3" data-no-resize="">
                  <div className="rounded border">
                    <div className="px-3 py-2 text-sm font-semibold bg-muted/50">المخزون في كل فرع قبل وبعد</div>
                    <PermTable noFilter className="w-full text-sm">
                      <thead><tr className="text-xs text-muted-foreground">
                        <th className="px-3 py-1 text-right">الفرع</th>
                        <th className="px-3 py-1 text-right">الكمية قبل ({preview.from.sku} + {preview.into.sku})</th>
                        <th className="px-3 py-1 text-right">الكمية بعد</th>
                        <th className="px-3 py-1 text-right">متوسط التكلفة بعد</th>
                        <th className="px-3 py-1 text-right">القيمة قبل ← بعد</th>
                      </tr></thead>
                      <tbody>
                        {preview.branches.map((b) => (
                          <tr key={b.branch_id} className="border-t">
                            <td className="px-3 py-1.5">{b.branch_name}</td>
                            <td className="px-3 py-1.5 tabular-nums">{b.from_qty} + {b.into_qty}</td>
                            <td className="px-3 py-1.5 tabular-nums font-semibold">{b.qty_after}</td>
                            <td className="px-3 py-1.5 tabular-nums">{formatEGP(b.avg_after)}</td>
                            <td className="px-3 py-1.5 tabular-nums">{formatEGP(b.value_before)} ← {formatEGP(b.value_after)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </PermTable>
                  </div>
                  <div className="rounded border">
                    <div className="px-3 py-2 text-sm font-semibold bg-muted/50">ما سيتم نقله للكود الباقي</div>
                    {moved.length === 0 ? <div className="px-3 py-2 text-sm text-muted-foreground">لا توجد حركات على الكود الذي سيتم إزالته.</div> : (
                      <PermTable noFilter className="w-full text-sm">
                        <tbody>
                          {moved.map((d) => (
                            <tr key={d.key} className="border-t"><td className="px-3 py-1.5">{d.label}</td><td className="px-3 py-1.5 tabular-nums">{d.count}</td></tr>
                          ))}
                        </tbody>
                      </PermTable>
                    )}
                  </div>
                  <div className="rounded border">
                    <div className="px-3 py-2 text-sm font-semibold bg-muted/50">الربح بعد إعادة حساب التكلفة على التاريخ</div>
                    {preview.months.length === 0 ? <div className="px-3 py-2 text-sm text-muted-foreground">لن يتغيّر الربح في أي شهر.</div> : (
                      <PermTable noFilter className="w-full text-sm">
                        <thead><tr className="text-xs text-muted-foreground"><th className="px-3 py-1 text-right">الشهر</th><th className="px-3 py-1 text-right">سطور تم تغييرها تكلفتها</th><th className="px-3 py-1 text-right">تغيير الربح</th></tr></thead>
                        <tbody>
                          {preview.months.map((m) => (
                            <tr key={m.month} className="border-t">
                              <td className="px-3 py-1.5">{monthLabel(m.month)}{m.distributed && <span className="mr-2 text-xs text-destructive font-semibold">أرباحه تم توزيعها</span>}</td>
                              <td className="px-3 py-1.5 tabular-nums">{m.lines}</td>
                              <td className={`px-3 py-1.5 tabular-nums ${m.profit_change < 0 ? "text-destructive" : "text-success"}`}>{m.profit_change > 0 ? "+" : ""}{formatEGP(m.profit_change)}</td>
                            </tr>
                          ))}
                          <tr className="border-t font-bold"><td className="px-3 py-1.5" colSpan={2}>الإجمالي</td><td className="px-3 py-1.5 tabular-nums">{preview.profit_change > 0 ? "+" : ""}{formatEGP(preview.profit_change)}</td></tr>
                        </tbody>
                      </PermTable>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">{oldCodeNote(preview)}</p>
                  {preview.ok
                    ? <p className="text-xs text-success">الكمية وسجل المخزون في كل فرع بعد الدمج = الكودين قبله. لا يوجد فرق.</p>
                    : (
                      <div className="rounded border border-destructive/50 p-3 text-sm text-destructive space-y-1">
                        <div className="font-semibold">الدمج سيتم رفضه:</div>
                        {preview.problems.map((p, i) => <div key={i}>• {p.text}</div>)}
                      </div>
                    )}
                </div>
              )}
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>إلغاء</Button>
            {preview && preview.ok && (
              <Button variant="destructive" disabled={busy} onClick={() => run(true)}>{busy ? "بدمج…" : "تأكيد الدمج"}</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
