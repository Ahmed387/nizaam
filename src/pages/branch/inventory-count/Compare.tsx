import { BearerPicker } from "@/components/inventory/BearerPicker";
import { DEFAULT_BEARER, bearerProblem, bearerText, saveBearer, useBearerAvailable, type BearerChoice } from "@/lib/countBearer";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeftRight, ArrowRight, ChevronDown, ChevronLeft, Eye, EyeOff, Layers, Scale, Send, Shuffle, Truck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { ConditionalLayout } from "@/components/layout/ConditionalLayout";
import { PermTable } from "@/components/PermTable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormShell, EffectBox, EffectLine, ShellField } from "@/components/forms/FormShell";
import { toast } from "sonner";
import { rpcErrorText } from "@/lib/rpcError";
import { fetchAllRows } from "@/lib/fetchAll";
import { BulkSettleDialog } from "@/components/inventory/BulkSettleDialog";
import { RefreshSystemButton } from "@/components/inventory/RefreshSystemButton";
import type { StoryDoc } from "@/lib/itemStory";
import { compareCounts, inTab, isMatchedCell, type CompareRow, type CompareTab, type CountLine } from "@/lib/countCompare";
import { suggestItemMoves } from "@/lib/countItemMoves";
import { ItemMovesPanel } from "@/components/inventory/ItemMovesPanel";

/** «مقارنة الجرد» (owner 2026-12-10): the counts of the picked branches side by side, in three lists. */
interface Move { branch_id: string; branch_name: string; last_count_at: string | null; day: string; kind: string; doc: string | null; qty: number }
const KIND: Record<string, string> = { sale: "بيع", purchase: "شراء", transfer_in: "تحويل وارد", transfer_out: "تحويل صادر", return_in: "مرتجع بيع", return_out: "مرتجع شراء", adjustment: "تسوية" };
type Line = CountLine & { product_id?: string; branch_name: string; made_at: string; session_id: string; cmp_state: "settled" | "pending" | null; cmp_note: string | null };
const day = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "—");

type Act = { row: CompareRow; kind: "transfer"; from: string; to: string; qty: number } | { row: CompareRow; kind: "shortage" | "surplus"; branch: string; qty: number };

export default function CountCompare() {
  const { id: branchId, sessionId } = useParams<{ id: string; sessionId: string }>();
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const { isOwner } = useAuth();
  const withIds = (sp.get("with") ?? "").split(",").filter(Boolean);
  // owner «نفذ» 2026-12-11 «أزرار الفروع»: every other branch is a button on top — add it to the comparison or take it out
  const [cands, setCands] = useState<{ branch_id: string; branch_name: string; selectable: boolean; reason: string | null }[]>([]);
  useEffect(() => { (supabase.rpc as any)("count_compare_candidates", { p_session: sessionId }).then(({ data }: any) => setCands(data ?? [])); }, [sessionId]);
  const toggleBranch = (id: string) => {
    const next = withIds.includes(id) ? withIds.filter((x) => x !== id) : [...withIds, id];
    if (!next.length) return toast.info("اترك فرعًا واحدًا على الأقل للمقارنة");
    navigate(`/branch/${branchId}/inventory-count/${sessionId}/compare?with=${next.join(",")}`, { replace: true });
  };
  const [lines, setLines] = useState<Line[] | null>(null);
  const [busy, setBusy] = useState(false);
  // «نقل بين الأصناف» (owner 2026-12-13, 0388) is a tab of its own; `?tab=items` opens it (the review page's button)
  const [tabAll, setTabAll] = useState<CompareTab | "items">(sp.get("tab") === "items" ? "items" : "transfer");
  const tab: CompareTab = tabAll === "items" ? "transfer" : tabAll;
  const setTab = (t: CompareTab | "items") => setTabAll(t);
  const [open, setOpen] = useState<string | null>(null);
  const [moves, setMoves] = useState<Record<string, Move[]>>({});
  const [act, setAct] = useState<Act | null>(null);
  const [reason, setReason] = useState("");
  // 0379 «الفرق على مين؟» for ONE item settled alone (owner)
  const canBearer = useBearerAvailable(isOwner);
  const [itemBearer, setItemBearer] = useState<BearerChoice>(DEFAULT_BEARER);
  const [itemCost, setItemCost] = useState(0);
  useEffect(() => {
    setItemBearer(DEFAULT_BEARER); setItemCost(0);
    if (!act || act.kind === "transfer" || !canBearer) return;
    const pid = productOf(act.branch, act.row.code);
    if (pid) supabase.from("products").select("avg_cost, cost_price").eq("id", pid).maybeSingle()
      .then(({ data }) => setItemCost(Number((data as any)?.avg_cost) || Number((data as any)?.cost_price) || 0));
  }, [act, canBearer]); // eslint-disable-line react-hooks/exhaustive-deps

  // the server answers at most 1,000 rows per call and three branches are ≈ 2,800 lines: read them ALL, page by page,
  // in a stable order (owner 2026-12-10 video: شلبى vanished because only the first 1,000 came back)
  const load = () => fetchAllRows<Line>(() => (supabase.rpc as any)("count_compare_lines", { p_session: sessionId, p_with: withIds })
      .order("session_id").order("product_id"))
    .then((rows) => setLines(rows))
    .catch((error) => { toast.error(rpcErrorText(error)); setLines([]); });
  const [showAll, setShowAll] = useState(false);
  const [bulk, setBulk] = useState(false);
  const productOf = useMemo(() => {
    const m = new Map((lines ?? []).map((l) => [`${l.branch_id}:${l.code}`, l.product_id]));
    return (b: string, c: string) => m.get(`${b}:${c}`);
  }, [lines]);
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [sessionId, sp.get("with")]);
  /** a settlement already decided / waiting for the owner, per branch and code */
  const stateOf = (branch: string, code: string) => (lines ?? []).find((l) => l.branch_id === branch && l.code === code && !l.not_counted);

  const branches = useMemo(() => {
    const m = new Map<string, { name: string; at: string }>();
    for (const l of lines ?? []) if (!m.has(l.branch_id)) m.set(l.branch_id, { name: l.branch_name, at: l.made_at });
    const ids = [branchId!, ...withIds].filter((b) => m.has(b));
    return ids.map((id) => ({ id, ...m.get(id)! }));
  }, [lines, branchId, withIds.join(",")]);
  const nameOf = (id: string) => branches.find((b) => b.id === id)?.name ?? "";
  /** «معرض سكة تلة» → «سكة تلة», «مكتب ومخزن شلبى» → «شلبى» — short enough for a button */
  const shortOf = (id: string) => nameOf(id).replace(/^(معرض|مكتب ومخزن|مخزن|فرع)\s+/, "").split(/\s+/).slice(0, 2).join(" ");
  const rows = useMemo(() => compareCounts(lines ?? [], branches.map((b) => b.id), { keepMatched: true }), [lines, branches]);
  const shown = rows.filter((r) => inTab(r, tab));
  const itemPairs = useMemo(() => suggestItemMoves(lines ?? []), [lines]);
  const counts = { items: itemPairs.length, transfer: rows.filter((r) => inTab(r, "transfer")).length, shortage: rows.filter((r) => inTab(r, "shortage")).length,
    surplus: rows.filter((r) => inTab(r, "surplus")).length, matched: rows.filter((r) => inTab(r, "matched")).length };

  const loadMoves = async (code: string): Promise<Move[]> => {
    if (moves[code]) return moves[code];
    const { data } = await (supabase.rpc as any)("count_compare_moves", { p_code: code, p_branches: branches.map((b) => b.id) });
    const list = (data ?? []) as Move[];
    setMoves((m) => ({ ...m, [code]: list }));
    return list;
  };
  // owner «تمام» 2026-12-11 «سهم المستندات»: the arrow lists the DOCUMENTS of each branch since its last count — date, kind,
  // number, account, in / out and the balance after (product_document_movements, the item page's own list)
  const [docs, setDocs] = useState<Record<string, Record<string, StoryDoc[]>>>({});
  const loadDocs = async (code: string) => {
    if (docs[code]) return;
    const per: Record<string, StoryDoc[]> = {};
    await Promise.all(branches.map(async (b) => {
      const pid = productOf(b.id, code);
      if (!pid) return;
      const { data } = await (supabase.rpc as any)("product_document_movements", { p_product: pid });
      per[b.id] = ((data ?? []) as any[]).map((m) => ({ d: m.line_date, k: m.kind ?? "", no: m.doc_number, c: m.contact_name,
        i: Number(m.qty_in ?? 0), o: Number(m.qty_out ?? 0), b: Number(m.balance ?? 0), u: m.unit_price == null ? null : Number(m.unit_price) }));
    }));
    setDocs((m) => ({ ...m, [code]: per }));
  };
  const toggle = (code: string) => {
    if (open === code) return setOpen(null);
    setOpen(code);
    loadMoves(code); loadDocs(code);
  };
  /** «حركات من آخر جرد» as short lines for the owner's request */
  const movesText = (list: Move[]) => branches.map((b) => {
    const ms = list.filter((m) => m.branch_id === b.id && m.kind);
    return `${shortOf(b.id)}: ${ms.length ? ms.slice(-6).map((m) => `${day(m.day)} ${KIND[m.kind] ?? m.kind} ${m.doc ?? ""} ${m.qty > 0 ? "+" : ""}${m.qty}`).join(" · ") : "لا توجد حركات"}`;
  });
  const run = async () => {
    if (!act || !reason.trim()) return;
    if (act.kind !== "transfer" && canBearer) {
      const bp = bearerProblem(itemBearer);
      if (bp) return toast.error(bp);
    }
    setBusy(true);
    if (act.kind !== "transfer" && canBearer) {
      const sid = (lines ?? []).find((l) => l.branch_id === act.branch)?.session_id;
      if (!sid) { setBusy(false); return toast.error("تعذّر معرفة جرد الفرع — حدّث الصفحة وحاول مرة أخرى"); }
      try { await saveBearer(sid, act.row.code, itemBearer); }
      catch (e: any) { setBusy(false); return toast.error(e.message); }
    }
    const list = await loadMoves(act.row.code);
    const { data, error } = await (supabase.rpc as any)("count_compare_act", {
      p_session: sessionId, p_kind: act.kind === "transfer" ? "transfer" : "settle", p_code: act.row.code,
      p_from: act.kind === "transfer" ? act.from : null, p_to: act.kind === "transfer" ? act.to : null,
      p_branch: act.kind === "transfer" ? null : act.branch, p_qty: act.qty, p_reason: reason.trim(), p_moves: movesText(list),
    });
    setBusy(false);
    if (error) return toast.error(rpcErrorText(error));
    if (data?.status === "pending") toast.success("أُرسل إلى صاحب الشركة — يظهر لديه في «طلبات الموافقة»");
    else toast.success(act.kind === "transfer" ? "تم النقل — سُجّل التحويل واستُلم، وتطابق الفرعان" : "تقرّر: تُسوّى مع اعتماد جرد الفرع");
    setAct(null); setMoves({}); load();
  };

  const title = `مقارنة الجرد: ${branches.map((b) => b.name).join(" ↔ ")}`;
  const sub = `الأساس: جرد ${branches.find((b) => b.id === branchId)?.name ?? ""} — ` + branches.map((b) => `${b.name} ${day(b.at?.slice(0, 10))}`).join(" · ") + " — الأصناف التي «لم تُعد» خارج المقارنة";

  const actionCell = (r: CompareRow) => {
    if (tab === "matched") return null;
    if (tab === "transfer") return r.transfers.map((m) => (
      <Button key={`${m.from}-${m.to}`} size="sm" className="h-auto gap-1 whitespace-normal py-1.5 text-start leading-5" data-testid={`cc-move-${r.code}`}
        onClick={() => { setReason(""); setAct({ row: r, kind: "transfer", from: m.from, to: m.to, qty: m.qty }); }}>
        <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" />
        <span className="flex flex-col items-start leading-4"><span>نقل {m.qty}</span><span className="text-[11px] opacity-90">من {shortOf(m.from)} لـ{shortOf(m.to)}</span></span>
      </Button>));
    const list = tab === "shortage" ? r.shortages : r.surpluses;
    return list.map((s) => {
      const st = stateOf(s.branch, r.code);
      if (st?.cmp_state === "settled") return <span key={s.branch} className="rounded-md bg-success/10 px-2 py-1 text-xs text-success" title={st.cmp_note ?? ""}>تقرّر في {shortOf(s.branch)}: تُسوّى مع الاعتماد</span>;
      if (st?.cmp_state === "pending") return <span key={s.branch} className="rounded-md bg-warning/10 px-2 py-1 text-xs text-warning">بانتظار موافقة المالك</span>;
      return (
      <Button key={s.branch} size="sm" variant="outline" className="h-auto gap-1 whitespace-normal py-1.5 text-start leading-5" data-testid={`cc-settle-${r.code}`}
        onClick={() => { setReason(""); setAct({ row: r, kind: tab, branch: s.branch, qty: s.qty }); }}>
        <Scale className="h-3.5 w-3.5 shrink-0" />
        <span className="flex flex-col items-start leading-4"><span>تسوية {s.qty}</span><span className="text-[11px] text-muted-foreground">في {shortOf(s.branch)}</span></span>
      </Button>); });
  };

  return (
    <ConditionalLayout title={title} subtitle={sub}
      actions={<Button variant="outline" className="gap-2" onClick={() => navigate(`/branch/${branchId}/inventory-count/${sessionId}/review`)}><ArrowRight className="h-4 w-4" /> رجوع</Button>}>
      <div className="mb-3 flex flex-wrap items-center gap-2" data-testid="cc-branch-buttons">
        <span className="text-xs text-muted-foreground">الفروع:</span>
        <span className="rounded-full border-2 border-primary bg-primary/10 px-3 py-1 text-sm font-semibold" data-testid="cc-base">
          ✓ {(lines ?? []).find((l) => l.branch_id === branchId)?.branch_name ?? cands.find((c) => c.branch_id === branchId)?.branch_name ?? "هذا الفرع"} (الأساس)</span>
        {cands.filter((c) => c.branch_id !== branchId).map((c) => {
          const on = withIds.includes(c.branch_id);
          return (
            <button key={c.branch_id} disabled={!on && !c.selectable} title={!c.selectable ? c.reason ?? "" : on ? "اضغط لإزالته من المقارنة" : "اضغط لإضافته للمقارنة"}
              onClick={() => toggleBranch(c.branch_id)} data-testid={`cc-branch-${c.branch_id}`} aria-pressed={on}
              className={`rounded-full px-3 py-1 text-sm ${on ? "bg-primary text-primary-foreground" : c.selectable ? "border bg-card hover:border-primary" : "border border-dashed opacity-50"}`}>
              {on ? "✓" : "+"} {c.branch_name}
            </button>
          );
        })}
      </div>
      <div className="mb-3 flex flex-wrap gap-2" data-testid="cc-tabs">
        {([["transfer", "تنقل بين الفروع"], ["items", "نقل بين الأصناف"], ["shortage", "عجز"], ["surplus", "زيادة"], ...(showAll ? [["matched", "مطابق"]] : [])] as [CompareTab | "items", string][]).map(([k, l]) => (
          <button key={k} onClick={() => { setTab(k); setOpen(null); }} data-testid={`cc-tab-${k}`}
            title={k === "transfer" ? "نفس الصنف ناقص في فرع وزايد في فرع آخر — تحويل بين الفروع" : k === "items" ? "صنف ناقص وصنف آخر زايد في نفس الفرع — نقل الكمية للصنف الصحيح" : undefined}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm ${tabAll === k ? "bg-primary text-primary-foreground" : "border bg-card"}`}>
            {k === "transfer" && <Truck className="h-4 w-4" />}{k === "items" && <Shuffle className="h-4 w-4" />}
            {l} ({counts[k]})
          </button>
        ))}
        <Button size="sm" className="ms-auto gap-1.5" data-testid="cc-bulk-btn" disabled={!lines?.length} onClick={() => setBulk(true)}>
          <Layers className="h-4 w-4" /> تسوية جماعية
        </Button>
        <Button size="sm" variant={showAll ? "secondary" : "outline"} className="gap-1.5" data-testid="cc-show-all"
          onClick={() => { setShowAll((v) => { if (v && tabAll === "matched") setTab("transfer"); return !v; }); }}>
          {showAll ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          {showAll ? "إخفاء المطابق" : "إظهار الكل"}
        </Button>
      </div>
      {tabAll === "items" && (lines === null
        ? <div className="p-6 text-center text-muted-foreground">جارٍ التحميل…</div>
        : <ItemMovesPanel lines={lines as any} branches={branches.map((b) => ({ id: b.id, name: b.name }))} onDone={load} />)}
      {tabAll !== "items" && !showAll && lines !== null && <div className="mb-2 text-xs text-muted-foreground" data-testid="cc-hidden-note">
        يظهر هنا ما فيه فرق فقط — {counts.matched} صنف مطابق في كل الفروع وخانات «مطابق» مخفية. اضغط «إظهار الكل» لعرضها.</div>}
      {tabAll !== "items" && <div className="card-elevated overflow-x-auto">
        <PermTable permTable="count_compare" data-testid="cc-table" className="w-full min-w-[1150px]">
          <thead><tr>
            <th className="w-8"></th><th>الكود</th><th>الصنف</th>
            {branches.map((b) => { const sid = (lines ?? []).find((l) => l.branch_id === b.id)?.session_id; return <th key={b.id} className="whitespace-nowrap">{shortOf(b.id)}<span className="block text-[11px] font-normal text-muted-foreground">نظام ← فعلي</span>
              {sid && <div className="mt-1" data-no-xf><RefreshSystemButton small sessionId={sid} branchName={b.name} onDone={load} /></div>}</th>; })}
            <th className="min-w-[250px]">الإجراءات</th>
          </tr></thead>
          <tbody>
            {lines === null && <tr><td colSpan={4 + branches.length} className="p-6 text-center text-muted-foreground">جارٍ التحميل…</td></tr>}
            {lines !== null && !shown.length && <tr><td colSpan={4 + branches.length} className="p-6 text-center text-muted-foreground">
              {tab === "transfer" ? "لا يوجد صنف ناقص في فرع وزائد في الآخر" : "لا توجد أصناف في هذه القائمة"}</td></tr>}
            {shown.map((r) => (
              <Fragment key={r.code}>
                <tr className={open === r.code ? "bg-muted/40" : ""}>
                  <td><button onClick={() => toggle(r.code)} aria-label="حركاته من آخر جرد" data-testid={`cc-arrow-${r.code}`}>
                    {open === r.code ? <ChevronDown className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}</button></td>
                  <td className="tabular-nums">{r.code}</td>
                  <td className="min-w-[220px] max-w-[300px] truncate" title={r.name}>{r.name}</td>
                  {branches.map((b) => {
                    const c = r.cells[b.id];
                    if (c === "not_counted") return <td key={b.id} className="text-muted-foreground">لم يُعد</td>;
                    if (!c) return <td key={b.id} className="text-muted-foreground">—</td>;
                    if (!showAll && isMatchedCell(c)) return <td key={b.id} data-testid="cc-cell-hidden"></td>;
                    return <td key={b.id} className="tabular-nums whitespace-nowrap">{c.system} ← {c.actual}{" "}
                      <b className={c.diff < 0 ? "text-destructive" : c.diff > 0 ? "text-success" : "text-muted-foreground"}>{c.diff === 0 ? "مطابق" : c.diff > 0 ? `+${c.diff}` : c.diff}</b></td>;
                  })}
                  <td className="whitespace-nowrap"><div className="flex flex-wrap gap-1.5">{actionCell(r)}</div></td>
                </tr>
                {open === r.code && (
                  <tr className="bg-muted/30" data-testid={`cc-moves-${r.code}`}><td></td><td colSpan={3 + branches.length} className="py-2 text-sm text-start" dir="rtl">
                    <div className="mb-1 font-semibold">مستنداته من آخر جرد</div>
                    {(!moves[r.code] || !docs[r.code]) && <div className="text-muted-foreground">جارٍ التحميل…</div>}
                    {moves[r.code] && docs[r.code] && branches.map((b) => {
                      const last = (moves[r.code] ?? []).find((m) => m.branch_id === b.id)?.last_count_at ?? null;
                      const from = (last ?? "").slice(0, 10);
                      const list = (docs[r.code][b.id] ?? []).filter((x) => x.d && (!from || x.d > from) && !x.k.startsWith("رصيد أول المدة"));
                      return <div key={b.id} className="mb-2" data-testid={`cc-docs-${r.code}-${b.id}`}>
                        <div><b>{b.name}</b> <span className="text-muted-foreground">({last ? `آخر جرد ${day(last)}` : "لا يوجد جرد معتمد سابق — كل المستندات"})</span></div>
                        {list.length ? <PermTable className="mt-1 w-full text-xs" noFilter><thead className="text-muted-foreground"><tr>
                          <th className="p-1 text-start">التاريخ</th><th className="p-1 text-start">المستند</th><th className="p-1 text-start">رقمه</th><th className="p-1 text-start">الحساب</th>
                          <th className="p-1">داخل</th><th className="p-1">خارج</th><th className="p-1">الرصيد بعده</th></tr></thead>
                          <tbody>{list.map((x, i) => <tr key={i} className="border-t">
                            <td className="p-1 tabular-nums">{day(x.d)}</td><td className="p-1">{x.k}</td><td className="p-1 tabular-nums"><bdi>{x.no ?? ""}</bdi></td>
                            <td className="max-w-[200px] truncate p-1" title={x.c ?? ""}>{x.c ?? ""}</td>
                            <td className="p-1 text-center tabular-nums text-success">{x.i || ""}</td><td className="p-1 text-center tabular-nums text-destructive">{x.o || ""}</td>
                            <td className="p-1 text-center font-semibold tabular-nums">{x.b}</td></tr>)}</tbody></PermTable>
                          : <div className="text-muted-foreground">لا توجد مستندات</div>}
                      </div>;
                    })}
                  </td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </PermTable>
      </div>}

      {bulk && lines && (
        <BulkSettleDialog rows={rows} branches={branches.map((b) => ({ id: b.id, name: b.name }))} isOwner={isOwner} onClose={() => setBulk(false)}
          productOf={productOf} countDayOf={(b) => (branches.find((x) => x.id === b)?.at ?? "").slice(0, 10)}
          sessionId={sessionId!} onDone={load}
          sessionOf={(b) => (lines ?? []).find((l) => l.branch_id === b)?.session_id}
          stateOf={(b, c) => stateOf(b, c)?.cmp_state ?? null} />
      )}
      {act && (
        <FormShell open onOpenChange={(v) => !v && setAct(null)} testId="cc-act" icon={act.kind === "transfer" ? <ArrowLeftRight className="h-5 w-5" /> : <Scale className="h-5 w-5" />}
          tone={act.kind === "transfer" ? "primary" : act.kind === "shortage" ? "warning" : "success"}
          title={act.kind === "transfer" ? `نقل ${act.qty} — ${act.row.name}` : `تسوية ${act.kind === "shortage" ? "عجز" : "زيادة"} ${act.qty} — ${act.row.name}`}
          subtitle={`كود ${act.row.code}`}
          primaryLabel={isOwner ? (act.kind === "transfer" ? "نفّذ النقل" : "تأكيد التسوية") : "أرسل لصاحب الشركة للموافقة"}
          onPrimary={run} busy={busy} problem={!reason.trim() ? "اكتب السبب" : act.kind !== "transfer" && canBearer ? bearerProblem(itemBearer) : null}
          showProblem={act.kind !== "transfer" && canBearer && !!bearerProblem(itemBearer)} backLabel="رجوع"
          reviewBranchId={act.kind === "transfer" ? act.from : act.branch}
          review={() => {
            const sys = (b: string) => { const c = act.row.cells[b]; return c && c !== "not_counted" ? c.system : null; };
            const cnt = (b: string) => { const c = act.row.cells[b]; return c && c !== "not_counted" ? c.actual : null; };
            return act.kind === "transfer" ? {
              title: `نقل ${act.qty} ${act.row.unit} — ${act.row.name}`,
              rows: [
                { label: "الصنف", value: `${act.row.name} (كود ${act.row.code})` },
                { label: "من", value: nameOf(act.from) }, { label: "إلى", value: nameOf(act.to) },
                { label: "الكمية", value: `${act.qty} ${act.row.unit}` },
                { label: "التاريخ", value: "بتاريخ الجرد" },
                { label: "السبب", value: reason.trim() },
              ],
              effects: [
                { label: `${nameOf(act.from)} في النظام`, before: sys(act.from) ?? "—", after: sys(act.from) === null ? undefined : `${(sys(act.from) as number) - act.qty} (الفعلي ${cnt(act.from)})` },
                { label: `${nameOf(act.to)} في النظام`, before: sys(act.to) ?? "—", after: sys(act.to) === null ? undefined : `${(sys(act.to) as number) + act.qty} (الفعلي ${cnt(act.to)})` },
              ],
              note: isOwner ? undefined : "يُرسل لصاحب الشركة للموافقة — لا يتحرك شيء قبل موافقته.",
              confirmLabel: isOwner ? "تأكيد وتنفيذ" : "تأكيد وإرسال",
            } : {
              title: `تسوية ${act.kind === "shortage" ? "عجز" : "زيادة"} ${act.qty} ${act.row.unit} — ${act.row.name}`,
              rows: [
                { label: "الصنف", value: `${act.row.name} (كود ${act.row.code})` },
                { label: "الفرع", value: nameOf(act.branch) },
                { label: "النوع", value: act.kind === "shortage" ? "عجز (خسارة في «فروقات الجرد»)" : "زيادة (مكسب في «فروقات الجرد»)" },
                ...(canBearer ? [{ label: "يقع الفرق على", value: bearerText(itemBearer, act.kind === "shortage" ? act.qty * itemCost : 0, act.kind === "surplus" ? act.qty * itemCost : 0) }] : []),
                { label: "الكمية", value: `${act.qty} ${act.row.unit}` },
                { label: "السبب", value: reason.trim() },
              ],
              effects: [{ label: `${nameOf(act.branch)} في النظام`, before: sys(act.branch) ?? "—", after: cnt(act.branch) ?? undefined, warn: act.kind === "shortage" }],
              note: isOwner ? "يُعتمد جرد الفرع لهذا الصنف مع التسوية." : "يُرسل لصاحب الشركة للموافقة — لا يتحرك شيء قبل موافقته.",
              confirmLabel: isOwner ? "تأكيد وتنفيذ" : "تأكيد وإرسال",
            };
          }}>
          <div className="space-y-4">
            <section className="rounded-xl border p-4 space-y-2 text-sm">
              <div className="font-semibold text-xs text-muted-foreground">ما وجده الجرد</div>
              {branches.map((b) => {
                const c = act.row.cells[b.id];
                return c && c !== "not_counted" ? <EffectLine key={b.id} label={b.name} before={`نظام ${c.system}`} after={`فعلي ${c.actual} (${c.diff > 0 ? "+" : ""}${c.diff})`} warn={c.diff !== 0} /> : null;
              })}
            </section>
            <EffectBox>
              {act.kind === "transfer"
                ? <><EffectLine label={`تحويل بضاعة بتاريخ الجرد`} before={`من ${nameOf(act.from)}`} after={`إلى ${nameOf(act.to)} — ${act.qty} ${act.row.unit}`} />
                    <EffectLine label="بعدها" before="الفرعان مطابقان" after="بدون عجز ولا زيادة ولا خسارة" /></>
                : <EffectLine label={nameOf(act.branch)} before={`${act.kind === "shortage" ? "−" : "+"}${act.qty} ${act.row.unit}`}
                    after={act.kind === "shortage" ? "خسارة في «فروقات الجرد» مع اعتماد جرده" : "مكسب في «فروقات الجرد» مع اعتماد جرده"} warn />}
            </EffectBox>
            {canBearer && act.kind !== "transfer" && (
              <ShellField label="على مَن يقع الفرق؟">
                <BearerPicker value={itemBearer} onChange={setItemBearer} branchId={act.branch} testId="cc-item-bearer"
                  shortage={act.kind === "shortage" ? Math.round(act.qty * itemCost * 100) / 100 : 0} hasShortage={act.kind === "shortage"}
                  surplus={act.kind === "surplus" ? Math.round(act.qty * itemCost * 100) / 100 : 0} />
              </ShellField>
            )}
            <ShellField label="السبب" required>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثلًا: نُقلت يوم المعرض ولم يُعمل تحويل" data-testid="cc-reason" />
            </ShellField>
            {!isOwner && <div className="flex items-start gap-2 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground"><Send className="mt-0.5 h-4 w-4 shrink-0" />
              يُرسل لصاحب الشركة: ما وجده الجرد، وما تريد عمله، وحركات الصنف من آخر جرد. لا يحدث شيء حتى يوافق.</div>}
          </div>
        </FormShell>
      )}
    </ConditionalLayout>
  );
}
