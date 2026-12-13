/**
 * «صفحة الفرع» (owner 2026-12-13 «عاوز ادخل جواه الفروع زيه زى صفحة العميل/المورد مفيش فرق»): one other branch seen from
 * this branch. Top card = the transfers account's ONE balance (مدين / دائن) + its figures (goods / money / hawala, a click
 * opens that tab). Two tabs: «حساب التحويلات» (`IbMovements`) and «حسابه كعميل/مورد» — the customer / supplier account
 * tagged as that branch (`contacts.internal_branch_id`, e.g. «المخزن الرئيسي» = شلبى) in THIS branch, its own balance and
 * movements (`ContactMovements`). Display only (answer «أ»): the two balances stay apart, nothing is posted or merged.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowRight, ExternalLink } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { BranchLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MetricHint } from "@/components/ui/MetricHint";
import { PermCard } from "@/contexts/PermCustomize";
import { useAuth } from "@/contexts/AuthContext";
import { featureInPlan } from "@/lib/planFeatures";
import { formatDate, formatEGP } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { balanceText, fetchIbAccounts, type IbAccounts, type IbSummary, type IbTab } from "@/lib/internalBranches";
import { IbMovements } from "@/components/internalBranches/IbMovements";
import { ContactMovements } from "@/components/contact/ContactMovements";
import { fetchSideBalances } from "@/lib/ledger";
import { netOf, netText, netTone } from "@/lib/netBalance";

const FIGS: { tab: IbTab; label: string; gave: "gave_stock" | "gave_money" | "gave_hawala"; took: "took_stock" | "took_money" | "took_hawala"; meaning: string }[] = [
  { tab: "stock_out", label: "البضاعة", gave: "gave_stock", took: "took_stock", meaning: "تحويلات البضاعة بين الفرعين بمتوسط التكلفة وقت التحويل." },
  { tab: "money", label: "الفلوس", gave: "gave_money", took: "took_money", meaning: "تحويلات الفلوس بين خزائن الفرعين (وجزء الفرع من تسوية المحفظة المشتركة)." },
  { tab: "hawala", label: "الحوالات", gave: "gave_hawala", took: "took_hawala", meaning: "حوالات من حساب في فرع إلى حساب في الفرع الآخر." },
];

type Linked = { id: string; name: string; net: number };

export default function InternalBranchFile() {
  const { id: branchId, otherId } = useParams<{ id: string; otherId: string }>();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const { planState } = useAuth();
  const [acc, setAcc] = useState<IbAccounts | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sum, setSum] = useState<IbSummary | null>(null);
  const [linked, setLinked] = useState<Linked[] | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const view = sp.get("v") === "contact" ? "contact" : "transfers";
  const setView = (v: string) => setSp((cur) => { const n = new URLSearchParams(cur); if (v === "transfers") n.delete("v"); else n.set("v", v); n.delete("mt"); n.delete("it"); return n; }, { replace: true });
  const openTab = (t: IbTab) => setSp((cur) => { const n = new URLSearchParams(cur); n.delete("v"); if (t === "all") n.delete("it"); else n.set("it", t); return n; }, { replace: true });

  const load = useCallback(() => {
    if (!branchId) return;
    fetchIbAccounts(branchId).then((a) => { setAcc(a); setErr(null); }).catch((e) => setErr(rpcErrorText(e)));
  }, [branchId]);
  useEffect(() => { load(); }, [load]);
  useRealtimeRefresh(["stock_transfers", "treasury_transfers", "contact_transfers"], load);

  // the customer / supplier accounts that ARE that branch, with their balance in THIS branch
  useEffect(() => {
    if (!otherId || !branchId) return;
    let off = false;
    (async () => {
      const { data } = await supabase.from("contacts" as any).select("id, name").eq("internal_branch_id", otherId).eq("is_archived", false).order("name");
      const list = ((data as any[]) ?? []).map((r) => ({ id: r.id as string, name: r.name as string, net: 0 }));
      const bal = list.length ? await fetchSideBalances(list.map((r) => r.id), branchId).catch(() => new Map()) : new Map();
      list.forEach((r) => { const b = bal.get(r.id); r.net = netOf(b?.customer_balance, b?.supplier_balance); });
      if (!off) { setLinked(list); setPick((p) => p ?? list[0]?.id ?? null); }
    })();
    return () => { off = true; };
  }, [otherId, branchId]);

  const row = useMemo(() => acc?.rows.find((r) => r.other_branch_id === otherId) ?? null, [acc, otherId]);
  const back = () => nav(`/branch/${branchId}/contacts?tab=internal`);
  const header = <PageHeader title={row?.name ?? "صفحة الفرع"} subtitle="فرع داخلي — حساب هذا الفرع عنده"
    actions={<Button variant="outline" onClick={back}><ArrowRight className="w-4 h-4 ml-1" /> رجوع</Button>} />;

  if (!featureInPlan(planState, "internal_branches")) return <BranchLayout>{header}<div className="rounded-lg border p-4 text-sm text-muted-foreground">الفروع الداخلية غير مشمولة في اشتراك الشركة.</div></BranchLayout>;
  if (err) return <BranchLayout>{header}<div className="rounded-lg border p-4 text-sm text-destructive" data-testid="ibf-error">{err}</div></BranchLayout>;
  if (!acc) return <BranchLayout>{header}<div className="p-8 text-center text-muted-foreground">جاري التحميل…</div></BranchLayout>;
  if (!row) return <BranchLayout>{header}<div className="rounded-lg border p-4 text-sm text-muted-foreground">لا يوجد حساب لهذا الفرع هنا.</div></BranchLayout>;

  const bal = Math.round(row.balance * 100) / 100;
  const t = balanceText(bal, acc.mode);
  const tone = bal > 0 ? "border-success" : bal < 0 ? "border-destructive" : "border-muted-foreground/40";
  const linkedSum = linked?.reduce((s, l) => s + l.net, 0) ?? 0;
  const current = linked?.find((l) => l.id === pick) ?? null;

  return (
    <BranchLayout>
      {header}
      <div className={`card-elevated mb-4 border-r-4 p-4 ${tone}`} data-testid="ibf-summary">
        <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
          <div className="min-w-[17rem]" data-testid="ibf-balance">
            <div className="text-sm font-semibold text-muted-foreground">رصيد التحويلات</div>
            <div className="mt-1 text-3xl font-extrabold tabular-nums" dir="ltr">{formatEGP(Math.abs(bal))}</div>
            <span className={`mt-1 inline-block rounded-full px-3 py-0.5 text-sm font-bold ${bal > 0 ? "bg-success/10 text-success" : bal < 0 ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground"}`}>
              {t.side} — {t.note}
            </span>
            <div className="mt-2 text-xs text-muted-foreground">{row.lines} حركة{row.last_date ? ` — آخرها ${formatDate(row.last_date)}` : ""}</div>
          </div>
          <div className="grid min-w-[18rem] flex-1 grid-cols-1 gap-2 sm:grid-cols-3" data-testid="ibf-stats">
            {FIGS.map((f) => (
              <PermCard key={f.tab} label={f.label}>
                <button type="button" onClick={() => openTab(f.tab)} data-testid={`ibf-${f.tab}`}
                  className="w-full rounded-xl border bg-muted/30 px-3 py-2.5 text-right transition-colors hover:border-primary/50 hover:bg-primary/5">
                  <div className="flex items-center justify-between gap-1 text-xs font-semibold text-muted-foreground">
                    <span>{f.label}</span>
                    <span onClick={(e) => e.stopPropagation()}><MetricHint meaning={f.meaning} source="حساب الفروع الداخلية (ib_accounts)" formula="أعطيناها / أخذناها في كل الفترة" /></span>
                  </div>
                  <div className="mt-1 flex items-baseline justify-between gap-2 text-sm">
                    <span className="text-[11px] text-muted-foreground">أعطينا</span><b className="tabular-nums text-success">{formatEGP(Number(row[f.gave]) || 0)}</b>
                  </div>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="text-[11px] text-muted-foreground">أخذنا</span><b className="tabular-nums text-destructive">{formatEGP(Number(row[f.took]) || 0)}</b>
                  </div>
                </button>
              </PermCard>
            ))}
          </div>
        </div>
        {linked && linked.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-dashed pt-2.5 text-xs text-muted-foreground" data-testid="ibf-linked">
            <span>حسابه كعميل/مورد هنا (منفصل — للعرض):</span>
            {linked.map((l) => (
              <button key={l.id} type="button" className="font-semibold text-foreground hover:underline" onClick={() => { setPick(l.id); setView("contact"); }}>
                «{l.name}» <b className={`tabular-nums ${netTone(l.net)}`}>{netText(l.net)}</b>
              </button>
            ))}
            {sum && <span>🕑 {sum.all.count.toLocaleString("en-US")} حركة تحويل في الفترة المعروضة</span>}
          </div>
        )}
      </div>

      <Tabs value={view} onValueChange={setView} dir="rtl">
        <TabsList className="mb-3" data-testid="ibf-views">
          <TabsTrigger value="transfers" data-testid="ibf-view-transfers">حساب التحويلات</TabsTrigger>
          <TabsTrigger value="contact" data-testid="ibf-view-contact">حسابه كعميل/مورد{linked?.length ? ` (${linked.length})` : ""}</TabsTrigger>
        </TabsList>
        <TabsContent value="transfers">
          {branchId && otherId && <IbMovements branchId={branchId} otherId={otherId} otherName={row.name} mode={acc.mode} onSummary={setSum} />}
        </TabsContent>
        <TabsContent value="contact">
          {linked === null ? <div className="p-6 text-center text-muted-foreground">جاري التحميل…</div>
            : !linked.length ? (
              <div className="card-elevated p-6 text-center text-sm text-muted-foreground" data-testid="ibf-no-contact">
                لا يوجد حساب عميل/مورد مربوط بـ«{row.name}». الحساب يتربط من بيانات الحساب (علامة «فرع داخلي»).
              </div>
            ) : (
              <div className="space-y-3" data-testid="ibf-contact">
                <div className="card-elevated flex flex-wrap items-center gap-x-6 gap-y-2 p-3">
                  {linked.length > 1 && linked.map((l) => (
                    <Button key={l.id} size="sm" variant={pick === l.id ? "default" : "outline"} className="h-7 rounded-full px-3" onClick={() => setPick(l.id)}>{l.name}</Button>
                  ))}
                  {current && <>
                    <span className="text-sm">رصيد «{current.name}» في هذا الفرع: <b className={`tabular-nums ${netTone(current.net)}`}>{netText(current.net)}</b></span>
                    {linked.length > 1 && <span className="text-xs text-muted-foreground">مجموع الحسابات: {netText(linkedSum)}</span>}
                    <span className="text-xs text-muted-foreground">منفصل عن رصيد التحويلات ({formatEGP(Math.abs(bal))} {t.side}) — لا يُجمع معه.</span>
                    <Button size="sm" variant="outline" className="ms-auto gap-1" onClick={() => nav(`/branch/${branchId}/contacts/${current.id}`)}>
                      <ExternalLink className="h-3.5 w-3.5" /> فتح صفحة الحساب</Button>
                  </>}
                </div>
                {current && branchId && <ContactMovements key={current.id} contactId={current.id} contactName={current.name} branchId={branchId} scopeName="هذا الفرع" />}
              </div>
            )}
        </TabsContent>
      </Tabs>
    </BranchLayout>
  );
}
