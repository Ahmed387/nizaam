import { FieldTitle } from "@/components/forms/Field";
import { Fragment, useEffect, useState } from "react";
import { useFormGuard } from "@/hooks/useUnsavedChanges";
import { AdminLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { Calculator, PieChart, TrendingUp, Wallet, Loader2 } from "lucide-react";
import { confirmAlert } from "@/components/ConfirmDialog";
import { FinancialAmount } from "@/components/FinancialAmount";
import { cairoTodayDay } from "@/lib/cairoDate";

const fmt = (n: number) =>
  Number(n || 0).toLocaleString("en-EG", { maximumFractionDigits: 2, minimumFractionDigits: 2 });

type PartnerRow = {
  partner_id: string;
  name: string;
  share_pct: number;
  gross: number;
  advance_offset: number;
  net_payable: number;
  outstanding_advances: number;
  /** 0067: the month-by-month split (share in force in that month — capital increases count from the next month). */
  months?: { month: string; profit: number; weight: number; share_pct: number; amount: number }[];
};

type Preview = {
  net_profit: { revenue: number; expense: number; net_profit: number; from: string; to: string };
  distributable: number;
  partners: PartnerRow[];
};

const today = () => cairoTodayDay();
const monthAgo = () => {
  const d = new Date();
  d.setMonth(d.getMonth() - 1);
  return d.toISOString().slice(0, 10);
};

/** `embedded`: step 2 of the partners page «توزيع الأرباح» tab (owner 2026-11-25) — no layout, no header. */
export default function FlexibleDistribution({ embedded, onDone }: { embedded?: boolean; onDone?: () => void } = {}) {
  const Shell = embedded ? Fragment : AdminLayout;
  const { tenantId, isOwner } = useAuth();
  const [fromDate, setFromDate] = useState(monthAgo());
  const [toDate, setToDate] = useState(today());
  const [customAmount, setCustomAmount] = useState<string>("");
  const [notes, setNotes] = useState("");
  // owner 2026-12-05: leaving with an amount / notes typed and not distributed asks first
  const distGuard = useFormGuard({ customAmount, notes }, true);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [distributing, setDistributing] = useState(false);
  const [partnersBalances, setPartnersBalances] = useState<{ id: string; name: string; current_balance: number }[]>([]);

  const loadBalances = async () => {
    if (!tenantId) return;
    const [{ data: partners }, { data: bals }] = await Promise.all([
      supabase
        .from("equity_partners")
        .select("id,name")
        .eq("tenant_id", tenantId)
        .eq("is_active", true)
        .order("name"),
      supabase
        .from("v_partner_balances" as any)
        .select("partner_id,current_balance")
        .eq("tenant_id", tenantId),
    ]);
    const map = new Map<string, number>(
      ((bals as any[]) ?? []).map((b: any) => [b.partner_id, Number(b.current_balance || 0)]),
    );
    setPartnersBalances(
      ((partners as any[]) ?? []).map((p: any) => ({
        id: p.id,
        name: p.name,
        current_balance: map.get(p.id) ?? 0,
      })),
    );
  };
  useEffect(() => {
    loadBalances();
  }, [tenantId]);

  const computePreview = async () => {
    if (!tenantId) return;
    setLoading(true);
    const amt = customAmount ? Number(customAmount) : null;
    const { data, error } = await supabase.rpc("preview_flexible_distribution" as any, {
      p_tenant_id: tenantId,
      p_from: fromDate,
      p_to: toDate,
      p_amount: amt,
    });
    setLoading(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    setPreview(data as Preview);
  };

  const doDistribute = async () => {
    if (!tenantId || !preview) return;
    if (preview.distributable <= 0) {
      toast.error("لا يوجد ربح للتوزيع");
      return;
    }
    if (
      !(await confirmAlert({
        title: `هنوزّع ${fmt(preview.distributable)} ج.م على الشركاء`,
        description: "السلف المستحقة سيتم خصمه تلقائي من نصيب كل شريك. متأكد؟",
        confirmLabel: "نعم، وزّع",
        cancelLabel: "لا، انتظر",
        tone: "warning",
      }))
    )
      return;
    setDistributing(true);
    const { error } = await supabase.rpc("distribute_profits" as any, {
      p_tenant_id: tenantId,
      p_fiscal_period_id: null,
      p_total_amount: preview.distributable,
      p_distribution_date: toDate,
      p_notes: notes || `توزيع مرن للفترة ${fromDate} → ${toDate}`,
      p_period_from: fromDate,
      p_period_to: toDate,
    });
    setDistributing(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("تم التوزيع — وسُجّلت القيود في دفتر الأستاذ");
    distGuard.markSaved();
    // owner 2026-11-14 «ب»: after the distribution the system ASKS to lock those days (0218 — a lock, no closing entry)
    if (isOwner && toDate < cairoTodayDay()) {
      const lock = await confirmAlert({
        title: "تغلق هذه الفترة؟",
        description: `من ${fromDate} حتى ${toDate}: بعد القفل لا أحد يقدر يضيف أو يعدّل أو يلغي أي مستند أو سند في هذه الأيام. الأرقام والتقارير كما هي.`,
        confirmLabel: "نعم، أغلقها",
        cancelLabel: "لا، اتركها مفتوحة",
        tone: "warning",
      });
      if (lock) {
        const { error: lErr } = await (supabase.rpc as any)("lock_distributed_period", { p_from: fromDate, p_to: toDate, p_reason: notes || null });
        if (lErr) toast.error(lErr.message); else toast.success(`الفترة ${fromDate} ← ${toDate} تم إغلاق`);
      }
    }
    setPreview(null);
    setNotes("");
    setCustomAmount("");
    loadBalances();
    onDone?.();
  };

  return (
    <Shell>
      <div dir="rtl" className="text-right space-y-6">
        {!embedded && <PageHeader
          title="توزيع أرباح مرن"
          subtitle="اختر أي فترة، النظام يحسب صافي الربح من دفتر الأستاذ ويوزع حسب النسب"
        />}

        {/* Current Balances */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Wallet className="w-5 h-5 text-primary" />
              الأرصدة الحالية للشركاء (مستحقات التوزيع)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {partnersBalances.map((p) => (
                <div
                  key={p.id}
                  className="border rounded-lg p-4 flex items-center justify-between bg-gradient-to-l from-primary/5 to-transparent"
                >
                  <div>
                    <div className="text-sm text-muted-foreground">{p.name}</div>
                    <FinancialAmount value={fmt(p.current_balance)} size="md" className="justify-start" />
                  </div>
                  <Badge variant={Number(p.current_balance) > 0 ? "default" : "outline"}>
                    {Number(p.current_balance) > 0 ? "قابل للسحب" : "بدون رصيد"}
                  </Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Period Selector */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Calculator className="w-5 h-5 text-primary" />
              1. اختر الفترة واحسب صافي الربح
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <FieldTitle>من تاريخ</FieldTitle>
                <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
              </div>
              <div>
                <FieldTitle>إلى تاريخ</FieldTitle>
                <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
              </div>
              <div>
                <FieldTitle>مبلغ مخصص (اختياري)</FieldTitle>
                <Input
                  type="number"
                  placeholder="اتركه فارغاً = صافي الربح كاملاً"
                  value={customAmount}
                  onChange={(e) => setCustomAmount(e.target.value)}
                />
              </div>
              <div className="flex items-end">
                <Button onClick={computePreview} disabled={loading} className="w-full">
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : "احسب المعاينة"}
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-4">
              {[
                { label: "الشهر الحالي", from: new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10), to: today() },
                { label: "آخر 30 يوم", from: monthAgo(), to: today() },
                { label: "الربع الحالي", from: new Date(new Date().getFullYear(), Math.floor(new Date().getMonth() / 3) * 3, 1).toISOString().slice(0, 10), to: today() },
                { label: "السنة الحالية", from: `${new Date().getFullYear()}-01-01`, to: today() },
              ].map((preset) => (
                <Button
                  key={preset.label}
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setFromDate(preset.from);
                    setToDate(preset.to);
                  }}
                >
                  {preset.label}
                </Button>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Preview */}
        {preview && (
          <Card className="border-primary/40">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <PieChart className="w-5 h-5 text-primary" />
                2. معاينة التوزيع
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="border rounded-lg p-4 bg-success/5">
                  <div className="text-xs text-muted-foreground">إيرادات الفترة</div>
                  <div className="text-xl font-bold text-success">
                    {fmt(preview.net_profit.revenue)} ج.م
                  </div>
                </div>
                <div className="border rounded-lg p-4 bg-destructive/5">
                  <div className="text-xs text-muted-foreground">مصروفات الفترة</div>
                  <div className="text-xl font-bold text-destructive">
                    {fmt(preview.net_profit.expense)} ج.م
                  </div>
                </div>
                <div className="border rounded-lg p-4 bg-primary/10">
                  <div className="text-xs text-muted-foreground flex items-center gap-1">
                    <TrendingUp className="w-3 h-3" /> صافي الربح
                  </div>
                  <div className="text-2xl font-bold text-primary">
                    {fmt(preview.net_profit.net_profit)} ج.م
                  </div>
                </div>
              </div>

              <div className="border rounded-lg p-3 bg-muted/30">
                <div className="font-semibold mb-1">توزيع {fmt(preview.distributable)} ج.م على الشركاء</div>
                <div className="text-xs text-muted-foreground mb-2">
                  كل شهر يتم تقسيمه بنسب الشركاء الذي كانت سارية فيه: أي زيادة في رأس المال خلال الشهر تغيّر النسب من أول الشهر الذي بعده.
                  المبلغ يتم توزيعه على الشهور حسب ربح كل شهر (الشهر الخسران ليس له وزن).
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-right">الشريك</TableHead>
                      <TableHead className="text-right">النسبة</TableHead>
                      <TableHead className="text-right">النصيب (إجمالي)</TableHead>
                      <TableHead className="text-right">تفاصيل الشهور (النسبة ← المبلغ)</TableHead>
                      <TableHead className="text-right">يُضاف لرصيده</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {preview.partners.map((p) => (
                      <TableRow key={p.partner_id}>
                        <TableCell className="font-medium">{p.name}</TableCell>
                        <TableCell>{Number(p.share_pct).toFixed(2)}%</TableCell>
                        <TableCell>{fmt(p.gross)}</TableCell>
                        <TableCell className="text-xs leading-relaxed">
                          {(p.months ?? []).filter((m) => Number(m.amount) !== 0).map((m) => (
                            <div key={m.month} className="tabular-nums">{m.month}: {Number(m.share_pct).toFixed(2)}% ← {fmt(m.amount)}</div>
                          ))}
                        </TableCell>
                        <TableCell className="font-bold text-success">{fmt(p.net_payable)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <div>
                <FieldTitle>ملاحظات على التوزيع</FieldTitle>
                <Textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={`توزيع مرن للفترة ${fromDate} → ${toDate}`}
                />
              </div>

              <div className="flex gap-2 justify-end">
                <Button variant="outline" onClick={() => setPreview(null)}>
                  إلغاء
                </Button>
                <Button
                  onClick={doDistribute}
                  disabled={distributing || preview.distributable <= 0}
                  className="bg-primary"
                >
                  {distributing ? (
                    <Loader2 className="w-4 h-4 animate-spin ml-1" />
                  ) : null}
                  تنفيذ التوزيع
                </Button>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </Shell>
  );
}
