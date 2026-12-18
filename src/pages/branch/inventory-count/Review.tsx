import { useEffect, useMemo, useState } from "react";
import { PermCard } from "@/contexts/PermCustomize";
import { PermTable } from "@/components/PermTable";
import { useNavigate, useParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { ConditionalLayout } from "@/components/layout/ConditionalLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { Loader2, Send } from "lucide-react";
import { VariantLine } from "@/components/VariantChips";
import { rpcErrorText } from "@/lib/rpcError";
import { Undo2 } from "lucide-react";
import { uncountedSummary } from "@/lib/countSend";
import { countActions, DOC_KIND_LABEL, type DocKind } from "@/lib/countDocLink";
import { LinkCountDocDialog } from "@/components/inventory/LinkCountDocDialog";
import { FileText, Link2, Scale, Truck } from "lucide-react";
import { useRef } from "react";
import { ArrowLeftRight, CheckCircle2, FileBarChart, ListChecks, Shuffle, TrendingDown, TrendingUp } from "lucide-react";
import { CountCompareDialog } from "@/components/inventory/CountCompareDialog";
import { RefreshSystemButton } from "@/components/inventory/RefreshSystemButton";
import { UnlinkedDocsCard } from "@/components/inventory/UnlinkedDocsCard";
import { fetchUnlinkedDocs, type UnlinkedDoc } from "@/lib/countUnlinkedDocs";
import { CountLineTransferDialog } from "@/components/inventory/CountLineTransferDialog";
import { lineTransferLabel } from "@/lib/countLineTransfer";
import { ConfirmAfterMovesCard } from "@/components/inventory/ConfirmAfterMovesCard";

export default function Review() {
  const { id: branchId, sessionId } = useParams<{ id: string; sessionId: string }>();
  const { isOwner, canInBranch } = useAuth();
  const navigate = useNavigate();
  const [items, setItems] = useState<any[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sess, setSess] = useState<any>(null);
  // 0349: items the counter left empty (sent as zero) — filter, and keep them on the system quantity or zero
  const [onlyUncounted, setOnlyUncounted] = useState(false);
  // the cards above the table also filter it (owner «شكل قوائم الجرد الجديد»): الكل / مطابق / عجز / زيادة
  const [kind, setKind] = useState<"all" | "match" | "shortage" | "surplus">("all");
  // 0353: «⋮ إجراءات» — the documents linked to each line, and the «اربط مستند» window
  const [links, setLinks] = useState<Record<string, { kind: DocKind; doc_number: string | null }[]>>({});
  const [linkFor, setLinkFor] = useState<{ item: any; only?: DocKind } | null>(null);
  const reasonRefs = useRef<Record<string, HTMLInputElement | null>>({});
  // «قارن مع جرد فرع آخر» (owner 2026-12-10)
  const [compareOpen, setCompareOpen] = useState(false);
  // 0404: documents made after the count started that nobody marked as «تصليح» (linked) or «حركة عادية»
  const [unlinked, setUnlinked] = useState<UnlinkedDoc[]>([]);
  const [branchName, setBranchName] = useState("");
  // 0405: «تحويل من فرع / لفرع» from the line (owner only)
  const [transferFor, setTransferFor] = useState<any | null>(null);
  // 0411: items waiting for «تأكيد بعد الحركة» — sending for approval waits for them
  const [confirmOpen, setConfirmOpen] = useState(0);
  useEffect(() => {
    if (!branchId) return;
    supabase.from("branches").select("name").eq("id", branchId).maybeSingle().then(({ data }) => setBranchName((data as any)?.name ?? ""));
  }, [branchId]);

  // 0267: «جرد المخزن ← يعدل» (the branch manager by default) or the owner
  const allowed = isOwner || canInBranch("stock_count.update", branchId);

  const load = async () => {
    if (!sessionId) return;
    setLoading(true);
    const [s, it] = await Promise.all([
      supabase.from("inventory_sessions" as any).select("*").eq("id", sessionId).maybeSingle(),
      supabase.from("inventory_session_items" as any).select("*").eq("session_id", sessionId).order("product_name"),
    ]);
    setSess(s.data);
    setItems((it.data as any) ?? []);
    const m: Record<string, string> = {};
    (it.data as any[] | null)?.forEach((r) => { m[r.id] = r.reason ?? ""; });
    setReasons(m);
    const { data: lk } = await (supabase.from("inventory_item_doc_links" as any) as any).select("item_id, kind, doc_number").eq("session_id", sessionId);
    const lm: Record<string, { kind: DocKind; doc_number: string | null }[]> = {};
    for (const r of (lk ?? []) as any[]) (lm[r.item_id] ??= []).push({ kind: r.kind, doc_number: r.doc_number });
    setLinks(lm);
    fetchUnlinkedDocs(sessionId).then(setUnlinked).catch(() => setUnlinked([]));
    setLoading(false);
  };
  useEffect(() => { load(); }, [sessionId]);
  // back from the document tab → the line shows its new system quantity
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === "visible") load(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  const summary = useMemo(() => {
    let match = 0, shortage = 0, surplus = 0;
    items.forEach((i) => {
      const d = Number(i.difference);
      if (d === 0) match++;
      else if (d < 0) shortage++;
      else surplus++;
    });
    return { match, shortage, surplus };
  }, [items]);

  const un = uncountedSummary(items);
  const shown = items.filter((i) => {
    const d = Number(i.difference);
    return (!onlyUncounted || i.not_counted) && (kind === "all" || (kind === "match" ? d === 0 : kind === "shortage" ? d < 0 : d > 0));
  });
  const canEdit = sess?.status === "reviewing" || sess?.status === "pending_approval";
  const setUncounted = async (mode: "keep" | "zero", ids: string[] | null) => {
    setSaving(true);
    const { data, error } = await (supabase.rpc as any)("inventory_set_uncounted", { p_session: sessionId, p_mode: mode, p_ids: ids });
    setSaving(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success(mode === "keep" ? `${data ?? 0} صنف أُبقي على كمية النظام — لن يُسجَّل فيه فرق` : `${data ?? 0} صنف حُسب صفرًا`);
    load();
  };

  const send = async () => {
    setSaving(true);
    const changed = items.filter((it) => (reasons[it.id] ?? "") !== (it.reason ?? "")).map((it) => ({ id: it.id, reason: reasons[it.id] ?? "" }));
    const { error } = await (supabase.rpc as any)("review_inventory_session", { p_session: sessionId, p_reasons: changed, p_note: null });
    setSaving(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success("تم إرسال الجرد لصاحب الشركة للاعتماد");
    navigate(`/branch/${branchId}/inventory-count`);
  };

  const backToCount = async () => {
    const why = window.prompt("لماذا تُرجعه للعدّ؟ (سيظهر في ملاحظات الجرد)") ?? "";
    setSaving(true);
    const { error } = await (supabase.rpc as any)("return_inventory_session", { p_session: sessionId, p_reason: why });
    setSaving(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success("الجرد عاد للعد");
    navigate(`/branch/${branchId}/inventory-count`);
  };

  if (!allowed) {
    return (
      <ConditionalLayout title="جرد الفرع">
        <div className="card-elevated p-8 text-center text-muted-foreground">المراجعة محتاجة صلاحية «جرد المخزن ← يعدل» في هذا الفرع (من الإعدادات ← الموظفين).</div>
      </ConditionalLayout>
    );
  }

  const diffColor = (d: number) => d === 0 ? "text-muted-foreground" : d < 0 ? "text-red-500 font-bold" : "text-emerald-500 font-bold";

  return (
    <ConditionalLayout
      title="مراجعة الفروقات"
      subtitle="أضف سبب الفرق ثم أرسل للاعتماد"
      actions={
        <div className="flex gap-2 flex-wrap">
          {sessionId && sess && !["approved", "cancelled"].includes(sess.status) && <RefreshSystemButton sessionId={sessionId} branchName={branchName} onDone={load} />}
          <Button variant="outline" onClick={() => setCompareOpen(true)} disabled={loading} className="gap-2 border-primary text-primary" data-testid="count-compare-btn">
            <ArrowLeftRight className="w-4 h-4" /> قارن مع جرد فرع آخر
          </Button>
          {sessionId && sess && ["counting", "reviewing", "pending_approval"].includes(sess.status) && (
            <Button variant="outline" onClick={() => navigate(`/branch/${branchId}/inventory-count/${sessionId}/compare?tab=items`)} disabled={loading}
              className="gap-2" data-testid="count-item-moves-btn">
              <Shuffle className="w-4 h-4" /> نقل بين الأصناف
            </Button>)}
          <Button variant="outline" onClick={() => navigate(`/branch/${branchId}/inventory-count/${sessionId}/variance`)} disabled={loading}
            className="gap-2" data-testid="count-variance-btn">
            <FileBarChart className="w-4 h-4" /> تقرير الفروقات
          </Button>
          <Button variant="outline" onClick={backToCount} disabled={saving || loading || sess?.status !== "reviewing"} className="gap-2">
            <Undo2 className="w-4 h-4" /> أعده للعد
          </Button>
          <Button onClick={send} disabled={saving || loading || sess?.status !== "reviewing" || unlinked.length > 0 || confirmOpen > 0} className="gap-2"
            title={unlinked.length ? "حدّد أولًا المستندات الصادرة بعد بداية الجرد" : confirmOpen ? "فيه أصناف في انتظار تأكيد العدّ" : undefined}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            إرسال للاعتماد
          </Button>
        </div>
      }
    >
      {branchId && sessionId && <CountCompareDialog open={compareOpen} onOpenChange={setCompareOpen} branchId={branchId} sessionId={sessionId} branchName={branchName} />}
      <UnlinkedDocsCard docs={unlinked} canEdit={canEdit} onDone={load} />
      {sessionId && (
        <ConfirmAfterMovesCard sessionId={sessionId} lines={items} isOwner={isOwner} canEdit={canEdit}
          canRequest={isOwner || canInBranch("stock_count_confirm.request", branchId)}
          canView={isOwner || canInBranch("stock_count_confirm.view", branchId)}
          onChanged={(n) => { if (n !== confirmOpen) { setConfirmOpen(n); load(); } }} />
      )}
      {un.total > 0 && (
        <div className="card-elevated mb-4 border-warning/40 bg-warning/5 p-4 space-y-2" data-testid="uncounted-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-bold">أصناف لم تُعَدّ: {un.total}</div>
              <div className="text-sm text-muted-foreground">
                تركها القائم بالعدّ فارغة فحُسبت «صفرًا». منها <b>{un.withStock}</b> لها كمية في النظام — سيظهر فيها عجز إن بقيت صفرًا
                {un.kept ? <> — و<b>{un.kept}</b> أُبقيت على كمية النظام</> : null}.
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant={onlyUncounted ? "default" : "outline"} size="sm" onClick={() => setOnlyUncounted((v) => !v)} data-testid="uncounted-filter">
                {onlyUncounted ? "اعرض كل الأصناف" : "اعرض غير المعدودة فقط"}
              </Button>
              {canEdit && <Button size="sm" variant="outline" disabled={saving} onClick={() => setUncounted("keep", null)} data-testid="uncounted-keep-all">أبقِها على كمية النظام</Button>}
              {canEdit && un.kept > 0 && <Button size="sm" variant="outline" disabled={saving} onClick={() => setUncounted("zero", null)} data-testid="uncounted-zero-all">احسبها صفرًا</Button>}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 mb-4 md:grid-cols-4" data-testid="review-tiles">
        {([["all", "كل الأصناف", items.length, ListChecks, "text-foreground"], ["match", "مطابق", summary.match, CheckCircle2, "text-success"],
          ["shortage", "عجز", summary.shortage, TrendingDown, "text-destructive"], ["surplus", "زيادة", summary.surplus, TrendingUp, "text-success"]] as const).map(([k, label, n, Icon, tone]) => (
          <PermCard key={k} label={label}>
            <button type="button" onClick={() => setKind(k)} aria-pressed={kind === k} data-testid={`review-tile-${k}`}
              className={`card-elevated flex w-full items-center gap-3 p-4 text-right transition ${kind === k ? "ring-2 ring-primary" : "hover:border-primary/40"}`}>
              <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-muted ${tone}`}><Icon className="h-5 w-5" /></span>
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-muted-foreground">{label}</span>
                <span className={`block text-2xl font-extrabold tabular-nums ${tone}`}>{n}</span>
              </span>
            </button>
          </PermCard>
        ))}
      </div>

      {loading ? (
        <div className="card-elevated p-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : (
        <div className="card-elevated">
          <PermTable className="w-full text-sm">
            <thead className="bg-surface-2">
              <tr>
                <th className="px-3 py-2 text-right w-20">الكود</th>
                <th className="px-3 py-2 text-right">الصنف</th>
                <th className="px-3 py-2 text-right w-20">النظام</th>
                <th className="px-3 py-2 text-right w-32">الفعلي</th>
                <th className="px-3 py-2 text-right w-20">الفرق</th>
                <th className="px-3 py-2 text-right w-44">السبب</th>
                {Object.keys(links).length > 0 && <th className="px-3 py-2 text-right w-32">رُبط بـ</th>}
                {canEdit && <th className="px-3 py-2 text-right w-24">إجراءات</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((it) => {
                const d = Number(it.difference);
                const rowBg = d === 0 ? "" : d < 0 ? "bg-red-500/5" : "bg-emerald-500/5";
                return (
                  <tr key={it.id} className={`border-t border-border ${rowBg}`}>
                    <td className="px-3 py-2 text-xs tabular-nums text-muted-foreground">{it.product_code}</td>
                    <td className="px-3 py-2"><span className="font-medium">{it.product_name}</span>{it.unit ? <span className="text-xs text-muted-foreground"> · {it.unit}</span> : null}<VariantLine attrs={it as any} className="block mt-0.5" />
                    </td>
                    <td className="px-3 py-2 tabular-nums">{Number(it.system_quantity)}</td>
                    <td className="px-3 py-2 tabular-nums" data-testid={it.not_counted ? `uncounted-${it.id}` : undefined}>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="font-semibold">{it.actual_quantity == null ? "—" : Number(it.actual_quantity)}</span>
                        {it.not_counted ? (() => {
                          const kept = Number(it.actual_quantity) === Number(it.system_quantity) && Number(it.system_quantity) > 0;
                          const label = kept ? "كمية النظام" : "حُسب صفرًا";
                          return canEdit && Number(it.system_quantity) > 0
                            ? <button type="button" disabled={saving} onClick={() => setUncounted(kept ? "zero" : "keep", [it.id])}
                                title={kept ? "أُبقي على كمية النظام — اضغط ليُحسب صفرًا" : "تركه القائم بالعدّ فارغًا فحُسب صفرًا — اضغط ليبقى على كمية النظام"}
                                className="whitespace-nowrap rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-warning hover:bg-warning/25">
                                {label} ⇄
                              </button>
                            : <span className="whitespace-nowrap rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-warning">{label}</span>;
                        })() : null}
                      </span>
                    </td>
                    <td className={`px-3 py-2 font-bold tabular-nums ${diffColor(d)}`}><span dir="ltr">{d > 0 ? `+${d}` : d}</span></td>
                    <td className="px-3 py-2">
                      <Input
                        ref={(el) => { reasonRefs.current[it.id] = el; }}
                        value={reasons[it.id] ?? ""}
                        onChange={(e) => setReasons((r) => ({ ...r, [it.id]: e.target.value }))}
                        placeholder={d === 0 ? "لا يحتاج سببًا" : "سبب الفرق..."}
                        className="h-8 w-full"
                        disabled={d === 0 || sess?.status !== "reviewing"}
                      />
                    </td>
                    {Object.keys(links).length > 0 && (
                      <td className="px-3 py-2 text-xs" data-testid={`links-${it.id}`}>
                        {(links[it.id] ?? []).map((l) => l.doc_number ?? DOC_KIND_LABEL[l.kind]).join("، ") || "—"}
                      </td>
                    )}
                    {canEdit && (
                      <td className="px-3 py-2" data-testid={`actions-${it.id}`}>
                        {d !== 0 ? (
                          <div className="flex items-center justify-center gap-1">
                            {countActions(branchId!, { id: it.id, product_id: it.product_id, difference: d }).map((a) => a.href
                              ? <a key={a.kind} href={a.href} target="_blank" rel="noreferrer" title={a.label} data-label={a.label}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-muted"><FileText className="h-4 w-4" /></a>
                              : <Button key={a.kind} type="button" size="icon" variant="ghost" className="h-8 w-8" title={a.label} data-label={a.label}
                                  onClick={() => setLinkFor({ item: it, only: a.kind })}><Truck className="h-4 w-4" /></Button>)}
                            <Button type="button" size="icon" variant="ghost" className="h-8 w-8" title="اربط مستندًا سُجِّل بالفعل" data-label="اربط مستندًا سُجِّل بالفعل"
                              onClick={() => setLinkFor({ item: it })}><Link2 className="h-4 w-4" /></Button>
                            {isOwner && !it.not_counted && (
                              <Button type="button" size="icon" variant="ghost" className="h-8 w-8" title={lineTransferLabel(d)} data-label={lineTransferLabel(d)}
                                data-testid={`line-transfer-${it.id}`} onClick={() => setTransferFor(it)}><ArrowLeftRight className="h-4 w-4" /></Button>
                            )}
                            <Button type="button" size="icon" variant="ghost" className="h-8 w-8" title="تسوية (يُسجَّل فرق جرد)" data-label="تسوية (يُسجَّل فرق جرد)"
                              onClick={() => { reasonRefs.current[it.id]?.focus(); toast.info("اكتب سبب الفرق — يُسجَّل فرق جرد عند اعتماد الجرد"); }}><Scale className="h-4 w-4" /></Button>
                          </div>
                        ) : <span className="text-muted-foreground">—</span>}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </PermTable>
        </div>
      )}
      <LinkCountDocDialog item={linkFor?.item ?? null} only={linkFor?.only} onClose={() => setLinkFor(null)} onLinked={load} />
      <CountLineTransferDialog item={transferFor ? { id: transferFor.id, product_name: transferFor.product_name, product_code: transferFor.product_code, system_quantity: Number(transferFor.system_quantity), actual_quantity: transferFor.actual_quantity == null ? null : Number(transferFor.actual_quantity), difference: Number(transferFor.difference) } : null}
        branchId={branchId!} branchName={branchName} onClose={() => setTransferFor(null)} onDone={load} />
    </ConditionalLayout>
  );
}
