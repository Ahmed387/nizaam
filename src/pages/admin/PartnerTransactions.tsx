import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { PermTable } from "@/components/PermTable";
import { ConditionalLayout } from "@/components/layout/ConditionalLayout";
import { PageHeader } from "@/components/layout/AppShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { formatEGP } from "@/lib/format";
import { loadAllPaymentMethods } from "@/lib/paymentMethods";
import {
  cancelPartnerTransaction, fetchMoneyBranches, fetchPartnerCards, moveLabel, splitMoves, TX_LABEL, txSign,
  type PartnerCards, type PartnerMovement, type PartnerTxType,
} from "@/lib/partners";
import { PartnerMoveActions, PartnerMoveStatus } from "@/components/partners/PartnerMoveActions";
import { ReasonDialog } from "@/components/partners/ReasonDialog";

type Row = PartnerMovement & { partnerId: string; partnerName: string };

/**
 * «الحركات» — every partner movement of the company, newest first. Owner 2026-11-30 («نفذ» 1 + 2):
 * a «الإجراءات» column (⋮) with the SAME actions as the partner's own page — تعديل / إلغاء for capital movements,
 * إلغاء for a profit withdrawal, «افتح التوزيع» only for shares (they are cancelled with their distribution),
 * طباعة إيصال, افتح صفحة الشريك, 📎 proof — and the cancelled ones in their own tab «الملغاة».
 * Rows come from `partner_cards` per partner (same data as the partner page), so actions behave the same.
 */
export default function PartnerTransactions({ embedded }: { embedded?: boolean } = {}) {
  const { isOwner, isAdmin } = useAuth();
  const canWrite = isOwner || isAdmin;
  const [cards, setCards] = useState<PartnerCards[]>([]);
  const [type, setType] = useState<string>("all");
  const [tab, setTab] = useState<"live" | "cancelled">("live");
  const [loading, setLoading] = useState(true);
  const [branches, setBranches] = useState<Record<string, string>>({});
  const [methods, setMethods] = useState<Record<string, string>>({});
  const [cancelling, setCancelling] = useState<Row | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase.from("equity_partners" as any).select("id").order("created_at");
      if (error) throw error;
      const all = await Promise.all(((data ?? []) as any[]).map((p) => fetchPartnerCards(p.id).catch(() => null)));
      setCards(all.filter(Boolean) as PartnerCards[]);
    } catch (e: any) { toast.error(e.message); }
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    fetchMoneyBranches().then((b) => setBranches(Object.fromEntries(b.map((x) => [x.id, x.name])))).catch(() => {});
    loadAllPaymentMethods().then((m) => setMethods(Object.fromEntries(m.map((x) => [x.value, x.label])))).catch(() => {});
  }, []);

  const rows: Row[] = useMemo(() => cards.flatMap((c) => (c.movements ?? [])
    .filter((m) => Number(m.amount) !== 0)
    .map((m) => ({ ...m, partnerId: c.partner.id, partnerName: c.partner.name })))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : a.id < b.id ? -1 : 1)), [cards]);
  const shown = useMemo(() => (type === "all" ? rows : rows.filter((r) => r.type === type)), [rows, type]);
  const split = splitMoves(shown);
  const active = useMemo(() => cards.filter((c) => c.partner.is_active), [cards]);
  const cardsOf = (id: string) => cards.find((c) => c.partner.id === id) ?? null;
  const place = (m: PartnerMovement) => (m.branch_id ? `${branches[m.branch_id] ?? "—"} • ${m.method ? methods[m.method] ?? m.method : "—"}` : "—");

  const table = (list: Row[], cancelled: boolean) => (
    <PermTable className="w-full text-sm" permTable={cancelled ? "partner_all_moves_cancelled" : "partner_all_moves"}>
      <thead className="bg-muted/40">
        <tr className="text-right">
          <th className="p-2">التاريخ</th><th className="p-2">الشريك</th><th className="p-2">الحركة</th><th className="p-2">المبلغ</th>
          <th className="p-2">البيان</th><th className="p-2">الحالة</th><th className="p-2">الإجراءات</th>
        </tr>
      </thead>
      <tbody>
        {loading && <tr><td colSpan={7} className="p-4 text-center text-muted-foreground">جاري التحميل…</td></tr>}
        {!loading && list.length === 0 && <tr><td colSpan={7} className="p-4 text-center text-muted-foreground">{cancelled ? "لا توجد حركات ملغاة" : "لا توجد حركات"}</td></tr>}
        {!loading && list.map((r) => (
          <tr key={r.id} className={`border-t ${cancelled ? "text-muted-foreground" : ""}`} data-testid={`partner-move-${r.id}`}>
            <td className="p-2 whitespace-nowrap">{r.date}</td>
            <td className="p-2"><Link className="hover:underline" to={`/admin/financial-position/partner/${r.partnerId}`}>{r.partnerName}</Link></td>
            <td className="p-2">{moveLabel(r)}</td>
            <td className={`p-2 font-semibold whitespace-nowrap ${cancelled ? "line-through" : txSign(r.type) < 0 ? "text-destructive" : "text-success"}`}>
              {txSign(r.type) < 0 ? "−" : "+"}{formatEGP(r.amount)}
            </td>
            <td className="p-2 text-xs max-w-[320px]">{r.description}</td>
            <td className="p-2"><PartnerMoveStatus m={r} /></td>
            <td className="p-2">
              <PartnerMoveActions m={r} cards={cardsOf(r.partnerId)} active={active} canWrite={canWrite}
                onCancel={(m) => setCancelling(m as Row)} onChanged={load}
                menu={{ partnerId: r.partnerId, partnerName: r.partnerName, place: place(r) }} />
            </td>
          </tr>
        ))}
      </tbody>
    </PermTable>
  );

  return (
    <ConditionalLayout variant="admin" embedded={embedded}>
      <div dir="rtl" className="text-right space-y-4">
        {!embedded && <PageHeader title="حركات الشركاء" subtitle="كل مساهمة وسحب ونصيب — يتم تسجيل من صفحة كل شريك" />}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 flex-wrap">
            <CardTitle>حركات الشركاء</CardTitle>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">كل الحركات</SelectItem>
                {(Object.keys(TX_LABEL) as PartnerTxType[]).map((k) => <SelectItem key={k} value={k}>{TX_LABEL[k]}</SelectItem>)}
              </SelectContent>
            </Select>
          </CardHeader>
          <CardContent className="p-0">
            <Tabs value={tab} onValueChange={(v) => setTab(v as "live" | "cancelled")}>
              <div className="px-4"><TabsList>
                <TabsTrigger value="live">النشطة ({split.live.length})</TabsTrigger>
                <TabsTrigger value="cancelled">الملغاة ({split.cancelled.length})</TabsTrigger>
              </TabsList></div>
              <TabsContent value="live" className="overflow-x-auto">{table(split.live, false)}</TabsContent>
              <TabsContent value="cancelled" className="overflow-x-auto">{table(split.cancelled, true)}</TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </div>

      {cancelling && (
        <ReasonDialog
          title={`إلغاء ${moveLabel(cancelling)} ${formatEGP(cancelling.amount)} — ${cancelling.partnerName}`}
          description={cancelling.existing ? "الحركة يتم إزالتها من حسابه — لا توجد خزينة ولا قيد يُعكس. ستجدها في «الملغاة»."
            : "الأموال تعود للخزينة في نفس يوم الحركة، والقيد يتم عكسه. لو السحب عمل سلفة، السلفة يتم إلغاؤها معه."}
          confirm="الغي الحركة"
          onClose={() => setCancelling(null)}
          onConfirm={async (reason) => {
            try { await cancelPartnerTransaction(cancelling.id, reason); toast.success("أُلغيت الحركة"); setCancelling(null); void load(); }
            catch (e: any) { toast.error(e.message); }
          }}
        />
      )}
    </ConditionalLayout>
  );
}
