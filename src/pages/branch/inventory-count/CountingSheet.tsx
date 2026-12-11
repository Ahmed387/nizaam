import { useEffect, useMemo, useRef, useState } from "react";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { useNavigate, useParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { ConditionalLayout } from "@/components/layout/ConditionalLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { BarcodeCameraScanner } from "@/components/BarcodeCameraScanner";
import { searchMatch } from "@/lib/search";
import { toast } from "sonner";
import { Loader2, Send, Search, ScanLine, Save, ChevronLeft, ChevronRight, Sparkles } from "lucide-react";
import { VariantLine } from "@/components/VariantChips";
import { rpcErrorText } from "@/lib/rpcError";
import { FormShell } from "@/components/forms/FormShell";
import { countSendSummary, emptyNotice } from "@/lib/countSend";
import { ClipboardCheck, AlertTriangle, CheckCircle2 } from "lucide-react";

const PAGE_SIZE = 50;

export default function CountingSheet() {
  const { id: branchId, sessionId } = useParams<{ id: string; sessionId: string }>();
  const { isOwner, canInBranch } = useAuth();
  const navigate = useNavigate();
  const [items, setItems] = useState<any[]>([]);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [savedVals, setSavedVals] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sess, setSess] = useState<any>(null);
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<"all" | "left" | "done">("all");
  // the rows of «باقي» / «تم عدّها» are fixed when the tab is pressed, so a row does not vanish while its count is typed
  const [showIds, setShowIds] = useState<Set<string> | null>(null);
  const pick = (k: "all" | "left" | "done") => {
    setShow(k);
    setShowIds(k === "all" ? null : new Set(items.filter((it) => ((vals[it.id] ?? "") !== "") === (k === "done")).map((it) => it.id)));
  };
  const [page, setPage] = useState(0);
  const [scannerOpen, setScannerOpen] = useState(false);
  // 0349: «إرسال للمراجعة» in two confirmations — the empty ones count as zero, then «متأكد من الكميات اللي دخلتها؟»
  const [sendStep, setSendStep] = useState<0 | 1 | 2>(0);
  const [flashRow, setFlashRow] = useState<string | null>(null);
  // «هل تريد مغادرة الصفحة؟» (owner 2026-12-05): counts typed and not saved yet
  const unsavedCounts = Object.keys({ ...vals, ...savedVals }).some((k) => (vals[k] ?? "") !== (savedVals[k] ?? ""));
  const { markClean } = useUnsavedChanges(unsavedCounts, "لديك كميات جرد لم تُحفظ. هل تريد المغادرة وفقدان ما أدخلته؟");
  const rowRefs = useRef<Record<string, HTMLInputElement | null>>({});

  // 0267: whoever has «جرد المخزن ← يفتح ويعدّ» in this branch (warehouse / manager by default) or the owner
  const allowed = isOwner || canInBranch("stock_count.create", branchId);

  const load = async () => {
    if (!sessionId) return;
    setLoading(true);
    const [s, it] = await Promise.all([
      supabase.from("inventory_sessions" as any).select("*").eq("id", sessionId).maybeSingle(),
      supabase
        .from("inventory_session_items" as any)
        // never select system_quantity — keep keeper blind
        .select("id, product_code, product_name, unit, actual_quantity, brand, model, color, product_type, capacity, size")
        .eq("session_id", sessionId)
        .order("product_name"),
    ]);
    setSess(s.data);
    setItems((it.data as any) ?? []);
    const m: Record<string, string> = {};
    (it.data as any[] | null)?.forEach((r) => {
      if (r.actual_quantity != null) m[r.id] = String(r.actual_quantity);
    });
    setVals(m);
    setSavedVals(m);
    setLoading(false);
  };
  useEffect(() => { load(); }, [sessionId]);

  const filtered = useMemo(() => {
    return items.filter((it) =>
      (!showIds || showIds.has(it.id))
      && (!query.trim() || searchMatch(query, it.product_code, it.product_name, it.color, it.product_type, it.capacity, it.size, it.unit))
    );
  }, [items, query, showIds]);

  useEffect(() => { setPage(0); }, [query, show]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageItems = filtered.slice(currentPage * PAGE_SIZE, currentPage * PAGE_SIZE + PAGE_SIZE);

  const counted = useMemo(() => Object.values(vals).filter((v) => v !== "" && v != null).length, [vals]);
  const progress = items.length ? Math.round((counted / items.length) * 100) : 0;

  const pendingChanges = useMemo(() => {
    let changed = 0;
    for (const it of items) {
      const cur = vals[it.id] ?? "";
      const prev = savedVals[it.id] ?? "";
      if (cur !== prev) changed += 1;
    }
    return changed;
  }, [items, vals, savedVals]);

  const focusRow = (rowId: string) => {
    const idx = filtered.findIndex((r) => r.id === rowId);
    if (idx < 0) return;
    const targetPage = Math.floor(idx / PAGE_SIZE);
    setPage(targetPage);
    setFlashRow(rowId);
    setTimeout(() => {
      const el = rowRefs.current[rowId];
      if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); el.focus(); el.select(); }
      setTimeout(() => setFlashRow(null), 1200);
    }, 60);
  };

  const handleScan = (code: string) => {
    const norm = code.trim();
    // exact code match first, then name/attrs contains
    const exact = items.find((it) => String(it.product_code ?? "").trim() === norm);
    const found = exact ?? items.find((it) => searchMatch(norm, it.product_code, it.product_name));
    if (!found) { toast.error(`لم يتم العثور على منتج بالكود: ${norm}`); return; }
    // auto-increment quantity by 1 on scan (fast counting mode)
    setVals((v) => {
      const prev = Number(v[found.id] ?? 0) || 0;
      return { ...v, [found.id]: String(prev + 1) };
    });
    toast.success(`${found.product_name} — الكمية: ${(Number(vals[found.id] ?? 0) || 0) + 1}`);
    focusRow(found.id);
  };

  const save = async (final: boolean) => {
    if (!sessionId) return;
    setSaving(true);
    try {
      // Batch upsert via single RPC
      const payload = items
        .filter((it) => {
          const cur = vals[it.id] ?? "";
          const prev = savedVals[it.id] ?? "";
          return cur !== prev; // only send changed rows
        })
        .map((it) => ({ id: it.id, actual_quantity: vals[it.id] === "" || vals[it.id] == null ? null : Number(vals[it.id]) }));

      if (payload.length > 0) {
        const { error } = await supabase.rpc("upsert_inventory_counts" as any, {
          _session_id: sessionId,
          _items: payload,
        });
        if (error) throw error;
        setSavedVals({ ...vals });
      }

      if (final) {
        const { error } = await (supabase.rpc as any)("submit_inventory_count", { p_session: sessionId });
        if (error) throw error;
        markClean();
        toast.success("تم إرسال الجرد للمراجعة");
        navigate(`/branch/${branchId}/inventory-count`);
      } else {
        toast.success(`تم حفظ ${payload.length} تعديل`);
      }
    } catch (e: any) {
      toast.error(rpcErrorText(e) || "فشل الحفظ");
    } finally {
      setSaving(false);
    }
  };

  const sendInfo = countSendSummary(items, vals);
  const startSend = () => {
    if (!sendInfo.counted.length) return toast.error("اكتب كمية صنف واحد على الأقل قبل الإرسال");
    setSendStep(emptyNotice(sendInfo.empty) ? 1 : 2);
  };

  if (!allowed) {
    return (
      <ConditionalLayout title="جرد الفرع">
        <div className="card-elevated p-8 text-center text-muted-foreground">إدخال العد محتاج صلاحية «جرد المخزن ← يضيف» في هذا الفرع (من الإعدادات ← الموظفين).</div>
      </ConditionalLayout>
    );
  }
  if (sess && sess.status !== "counting") {
    return (
      <ConditionalLayout title="جرد الفرع">
        <div className="card-elevated p-8 text-center text-muted-foreground">هذا الجرد تم تسليمه بالفعل — لا يمكن تغيير العدّ. وإن احتجت إلى التعديل فيعيده المدير إليك من «المراجعة».</div>
      </ConditionalLayout>
    );
  }

  return (
    <ConditionalLayout
      title="إدخال كميات الجرد"
      subtitle="أدخل الكمية الفعلية لكل منتج — كميات النظام مخفية"
      actions={
        <div className="flex gap-2 flex-wrap">
          <Button
            variant="outline"
            onClick={() => setScannerOpen(true)}
            disabled={loading || sess?.status !== "counting"}
            className="gap-2"
          >
            <ScanLine className="w-4 h-4" /> مسح باركود
          </Button>
          <Button variant="outline" onClick={() => save(false)} disabled={saving || loading || sess?.status !== "counting" || pendingChanges === 0} className="gap-2">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            حفظ ({pendingChanges})
          </Button>
          <Button onClick={startSend} disabled={saving || loading || sess?.status !== "counting"} className="gap-2" data-testid="count-send">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            إرسال للمراجعة
          </Button>
        </div>
      }
    >
      {sess && sess.status !== "counting" && (
        <div className="card-elevated p-4 mb-4 text-amber-600 bg-amber-500/10 border-amber-500/30">
          هذه الجلسة لم تعد في طور العد — لا يمكن التعديل.
        </div>
      )}

      <div className="card-elevated mb-4 overflow-hidden" data-testid="count-progress">
        <div className="grid grid-cols-3 divide-x divide-x-reverse divide-border border-b border-border">
          {([["all", "كل الأصناف", items.length, "text-foreground"], ["done", "تم عدّها", counted, "text-success"], ["left", "باقي", items.length - counted, "text-warning"]] as const).map(([k, label, n, tone]) => (
            <button key={k} type="button" onClick={() => pick(k)} aria-pressed={show === k} data-testid={`count-show-${k}`}
              className={`px-4 py-3 text-right transition-colors ${show === k ? "bg-primary/5 shadow-[inset_0_-2px_0_hsl(var(--primary))]" : "hover:bg-muted/50"}`}>
              <div className="text-xs font-semibold text-muted-foreground">{label}</div>
              <div className={`text-2xl font-extrabold tabular-nums ${tone}`}>{n.toLocaleString("en-US")}</div>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3 p-4">
          <div className="flex min-w-[12rem] flex-1 items-center gap-3">
            <Progress value={progress} className="h-2.5" />
            <span className="shrink-0 text-sm font-bold tabular-nums text-primary">{progress}%</span>
          </div>
          {pendingChanges > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-xs font-bold text-warning">
              <Sparkles className="w-3 h-3" /> {pendingChanges} تعديل بانتظار الحفظ
            </span>
          )}
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="بحث بالكود، الاسم، اللون، النوع…" className="pr-9" />
          </div>
        </div>
      </div>

      {loading ? (
        <div className="card-elevated p-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : (
        <div className="card-elevated overflow-hidden">
          <table className="w-full text-sm table-fixed">
            <thead className="bg-surface-2">
              <tr>
                <th className="px-4 py-3 text-right text-xs font-extrabold w-28">الكود</th>
                <th className="px-4 py-3 text-right text-xs font-extrabold">الصنف</th>
                <th className="px-4 py-3 text-right text-xs font-extrabold w-24">الوحدة</th>
                <th className="px-4 py-3 text-right text-xs font-extrabold w-44">الكمية على الرف</th>
              </tr>
            </thead>
            <tbody>
              {pageItems.map((it) => {
                const cur = vals[it.id] ?? "";
                const prev = savedVals[it.id] ?? "";
                const isDirty = cur !== prev;
                const isFlash = flashRow === it.id;
                return (
                  <tr
                    key={it.id}
                    className={`border-t border-border transition-colors ${isFlash ? "bg-primary/10" : isDirty ? "bg-warning/5" : ""}`}
                  >
                    <td className="px-4 py-2.5 text-right text-xs tabular-nums text-muted-foreground">{it.product_code}</td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="font-medium">{it.product_name}</div>
                      <VariantLine attrs={it as any} />
                      {(it.color || it.product_type || it.capacity || it.size) && (
                        <div className="text-[11px] text-muted-foreground">
                          {[it.product_type, it.color, it.capacity, it.size].filter(Boolean).join(" • ")}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right text-muted-foreground">{it.unit ?? "—"}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                      <Input
                        ref={(el) => { rowRefs.current[it.id] = el; }}
                        type="number"
                        inputMode="decimal"
                        step="any"
                        value={cur}
                        onChange={(e) => setVals((v) => ({ ...v, [it.id]: e.target.value }))}
                        disabled={sess?.status !== "counting"}
                        placeholder="لم يُعَدّ"
                        className={`h-9 text-center font-bold tabular-nums placeholder:font-normal placeholder:text-xs ${isDirty ? "border-warning focus-visible:ring-warning/40" : cur !== "" ? "border-success/50 bg-success/5" : ""}`}
                      />
                      {cur !== "" ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-label="تم عدّه" /> : <span className="w-4 shrink-0" />}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {pageItems.length === 0 && (
                <tr><td colSpan={4} className="p-8 text-center text-muted-foreground">{show === "left" && !query.trim() ? "كل الأصناف تم عدّها" : show === "done" && !query.trim() ? "لم يُعَدّ أي صنف بعد" : "لا نتائج مطابقة للبحث"}</td></tr>
              )}
            </tbody>
          </table>

          {pageCount > 1 && (
            <div className="flex items-center justify-between p-3 border-t border-border bg-surface-2/40">
              <div className="text-xs text-muted-foreground">
                عرض {currentPage * PAGE_SIZE + 1}–{Math.min((currentPage + 1) * PAGE_SIZE, filtered.length)} من {filtered.length}
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={currentPage === 0}>
                  <ChevronRight className="w-4 h-4" />
                </Button>
                <div className="text-xs font-bold tabular-nums">{currentPage + 1} / {pageCount}</div>
                <Button size="sm" variant="outline" onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))} disabled={currentPage >= pageCount - 1}>
                  <ChevronLeft className="w-4 h-4" />
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      <BarcodeCameraScanner
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        onScan={handleScan}
        continuous
      />
      <FormShell open={sendStep === 1} onOpenChange={(o) => !o && setSendStep(0)} testId="count-empty-dialog" tone="warning"
        icon={<AlertTriangle className="h-5 w-5" />} title="أصناف بلا كمية"
        description={emptyNotice(sendInfo.empty) ?? ""}
        primaryLabel="نعم، أكمل واحسبها صفرًا" primaryTestId="count-empty-ok" onPrimary={() => setSendStep(2)}
        footerExtra={<Button variant="outline" onClick={() => setSendStep(0)} data-testid="count-empty-back">عُد لإكمال العدّ</Button>}>
        <p className="text-sm text-muted-foreground">إذا كان الصنف موجودًا ولم تعدّه بعد، فعُد واكتب كميته. ما يبقى فارغًا سيظهر للمراجع «لم يُعَدّ — حُسب صفرًا».</p>
      </FormShell>
      <FormShell open={sendStep === 2} onOpenChange={(o) => !o && setSendStep(0)} testId="count-confirm-dialog" busy={saving}
        icon={<ClipboardCheck className="h-5 w-5" />} title="هل أنت متأكد من الكميات التي أدخلتها؟"
        subtitle={`${sendInfo.counted.length} صنف${sendInfo.empty ? ` — و${sendInfo.empty} صنفًا ستُحسب صفرًا` : ""}`}
        description="راجع هذه الأرقام قبل الإرسال. بعد الإرسال لا يمكنك تغييرها إلا إذا أعاد المراجع الجرد إليك."
        primaryLabel="نعم، متأكد — أرسل للمراجعة" primaryTestId="count-confirm-ok"
        onPrimary={async () => { await save(true); setSendStep(0); }}
        footerExtra={<Button variant="outline" disabled={saving} onClick={() => setSendStep(0)} data-testid="count-confirm-back">عُد للتعديل</Button>}>
        <div className="max-h-80 overflow-y-auto rounded-lg border divide-y text-sm" data-testid="count-confirm-list">
          {sendInfo.counted.map((x) => (
            <div key={x.id} className="flex items-center gap-3 px-3 py-1.5">
              <span className="w-14 shrink-0 text-xs text-muted-foreground tabular-nums">{x.product_code ?? "—"}</span>
              <span className="min-w-0 flex-1 truncate">{x.product_name}</span>
              <span className="font-bold tabular-nums">{x.qty}</span>
              <span className="w-10 text-xs text-muted-foreground">{x.unit ?? ""}</span>
            </div>
          ))}
        </div>
      </FormShell>
    </ConditionalLayout>
  );
}
