import { useCallback, useEffect, useState } from "react";
import { PermTable } from "@/components/PermTable";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Wallet, Pencil, Loader2, RefreshCw, Plus } from "lucide-react";
import { formatEGP, formatDate } from "@/lib/format";
import { MultiMethodPaymentDialog } from "./MultiMethodPaymentDialog";
import { toast } from "sonner";
import { useVesselNames } from "@/hooks/useVesselNames";

interface Props {
  shipmentId: string;
  canEdit: boolean;
  onChanged?: () => void;
  /** the summary column of the purchase edit screen: short rows (vessel · day · amount · ✎), the paid / left lines and one button */
  compact?: boolean;
}

/** تعديل طريقة الدفع من جوه صفحة فاتورة الشراء نفسها */
export function ShipmentPaymentsPanel({ shipmentId, canEdit, onChanged, compact }: Props) {
  const vesselOf = useVesselNames();
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [plan, setPlan] = useState<any>(null);
  const [txs, setTxs] = useState<any[]>([]);
  const [editRow, setEditRow] = useState<any>(null);
  const [payOpen, setPayOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: p } = await supabase
        .from("payment_plans")
        .select("*")
        .eq("reference_type", "shipment")
        .eq("reference_id", shipmentId)
        .maybeSingle();
      setPlan(p ?? null);
      if (p?.id) {
        const { data: t } = await supabase
          .from("payment_transactions")
          .select("*")
          .eq("payment_plan_id", p.id)
          .order("created_at");
        setTxs(t ?? []);
      } else {
        setTxs([]);
      }
    } finally {
      setLoading(false);
    }
  }, [shipmentId]);

  useEffect(() => {
    load();
  }, [load]);

  const createPlan = async () => {
    setCreating(true);
    try {
      const { data: sh, error: se } = await supabase
        .from("shipments")
        .select("id, total_cost")
        .eq("id", shipmentId)
        .single();
      if (se) throw se;
      // Header written on the server from the purchase invoice (SEC-004).
      const { error } = await (supabase.rpc as any)("create_payment_plan", {
        p_reference_type: "shipment",
        p_reference_id: shipmentId,
        p_total: Number((sh as any).total_cost || 0),
        p_plan_type: "open",
      });
      if (error) throw error;
      toast.success("تم إنشاء خطة الدفع ✅", { description: "الآن يمكنك أن تسجّل المدفوع وتعدّل طريقة الدفع" });
      await load();
      onChanged?.();
    } catch (e: any) {
      toast.error(e.message ?? "فشل إنشاء خطة الدفع");
    } finally {
      setCreating(false);
    }
  };

  const active = txs.filter((t) => !t.voided_at && !t.reverses_tx_id);

  const dialogs = (
    <>
      <MultiMethodPaymentDialog
        open={!!editRow}
        onOpenChange={(o) => !o && setEditRow(null)}
        edit={editRow ? { kind: "tx", row: editRow, invoiceTotal: Number(plan?.total_amount ?? 0) } : null}
        direction="out"
        defaultAmount={0}
        onSuccess={() => {
          setEditRow(null);
          load();
          onChanged?.();
        }}
      />
      {payOpen && plan && (
        <MultiMethodPaymentDialog
          open={payOpen}
          onOpenChange={setPayOpen}
          mode={{ kind: "plan", planId: plan.id }}
          defaultAmount={Number(plan.remaining_amount ?? 0)}
          direction="out"
          title="تسجيل مبلغ مدفوع لفاتورة الشراء"
          onSuccess={() => {
            setPayOpen(false);
            load();
            onChanged?.();
          }}
        />
      )}
    </>
  );

  // Owner 2026-12-12 «التعديل زي عمل الفاتورة»: in the summary column, like «الدفع» of a new purchase
  if (compact) {
    const day = (v: string | null | undefined) => (v ? new Date(v).toLocaleDateString("ar-EG", { day: "numeric", month: "numeric" }) : "");
    return (
      <div className="space-y-2" data-testid="ship-edit-payments">
        {loading ? (
          <div className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> جارٍ تحميل الدفعات...</div>
        ) : !plan ? (
          <div className="space-y-2 text-xs">
            <div className="font-bold text-destructive">لا توجد خطة دفع مرتبطة بفاتورة الشراء هذه</div>
            {canEdit && (
              <Button size="sm" variant="outline" onClick={createPlan} disabled={creating} className="w-full gap-1">
                {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} إنشاء خطة الدفع
              </Button>
            )}
          </div>
        ) : (
          <>
            {active.length === 0 ? (
              <div className="rounded-md border border-dashed border-border p-2 text-center text-xs text-muted-foreground">لا توجد دفعات على الفاتورة — المبلغ كله آجل</div>
            ) : (
              <div className="divide-y divide-border rounded-lg border border-border">
                {active.map((t) => (
                  <div key={t.id} className="flex items-center gap-1.5 px-2 py-1.5 text-sm" data-testid="ship-payment-row">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">{vesselOf(t.payment_method)}</div>
                      <div className="text-[11px] text-muted-foreground">{day(t.payment_date ?? t.created_at)}{Number(t.fee_amount ?? 0) > 0 ? ` · عمولة ${formatEGP(t.fee_amount)}` : ""}</div>
                    </div>
                    <span className="whitespace-nowrap font-bold tabular-nums">{formatEGP(t.amount)}</span>
                    {canEdit && (
                      <button type="button" onClick={() => setEditRow(t)} className="inline-flex h-7 w-7 items-center justify-center rounded-md text-primary hover:bg-muted"
                        aria-label="تعديل الدفعة" title="تعديل الدفعة"><Pencil className="h-3.5 w-3.5" /></button>
                    )}
                  </div>
                ))}
              </div>
            )}
            <div className="space-y-1 text-sm">
              <div className="flex items-center justify-between"><span>المدفوع</span><span className="font-bold tabular-nums text-success">{formatEGP(plan.paid_amount)}</span></div>
              <div className="flex items-center justify-between"><span>المتبقي</span><span className="font-bold tabular-nums text-destructive">{formatEGP(plan.remaining_amount)}</span></div>
            </div>
            {canEdit && Number(plan.remaining_amount ?? 0) > 0 && (
              <Button type="button" variant="outline" size="sm" onClick={() => setPayOpen(true)} className="w-full gap-1" data-testid="ship-add-payment">
                <Wallet className="h-3.5 w-3.5" /> تسجيل مبلغ مدفوع
              </Button>
            )}
          </>
        )}
        {dialogs}
      </div>
    );
  }


  return (
    <div className="card-elevated overflow-hidden mb-6 animate-fade-in">
      <div className="p-4 border-b border-border flex items-center justify-between">
        <div className="font-bold flex items-center gap-2">
          <Wallet className="w-4 h-4 text-primary" />
          طرق الدفع على فاتورة الشراء
        </div>
        <div className="flex items-center gap-2">
          {canEdit && plan && Number(plan.remaining_amount ?? 0) > 0 && (
            <Button size="sm" onClick={() => setPayOpen(true)} className="gap-1">
              <Wallet className="w-3.5 h-3.5" /> تسجيل مبلغ مدفوع
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={load} className="gap-1">
            <RefreshCw className="w-3.5 h-3.5" /> تحديث
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="p-6 flex items-center justify-center text-muted-foreground gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> جارٍ تحميل الدفعات...
        </div>
      ) : !plan ? (
        <div className="p-6 space-y-3">
          <div className="text-sm text-destructive font-bold">لا توجد خطة دفع مرتبطة بفاتورة الشراء هذه</div>
          <div className="text-xs text-muted-foreground">
سُجّلت فاتورة الشراء، لكن خطة الدفع لم تُنشأ. أنشئ خطة دفع الآن لتتمكن من تسجيل المدفوع للمورد وتعديل طريقة الدفع.
          </div>
          {canEdit && (
            <Button size="sm" onClick={createPlan} disabled={creating} className="gap-1">
              {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              إنشاء خطة الدفع
            </Button>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 text-sm">
            <div className="bg-surface-2 rounded-lg p-3 border border-border">
              <div className="text-xs text-muted-foreground">الإجمالي</div>
              <div className="font-bold">{formatEGP(plan.total_amount)}</div>
            </div>
            <div className="bg-surface-2 rounded-lg p-3 border border-border">
              <div className="text-xs text-muted-foreground">المدفوع</div>
              <div className="font-bold text-success">{formatEGP(plan.paid_amount)}</div>
            </div>
            <div className="bg-surface-2 rounded-lg p-3 border border-border">
              <div className="text-xs text-muted-foreground">المتبقي</div>
              <div className="font-bold text-destructive">{formatEGP(plan.remaining_amount)}</div>
            </div>
          </div>

          {active.length === 0 ? (
            <div className="px-4 pb-4 text-sm text-muted-foreground">
              فاتورة الشراء هذه آجلة ولا توجد دفعات مسجَّلة حتى الآن.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <PermTable className="w-full text-sm">
                <thead>
                  <tr className="bg-surface-2 border-b border-border">
                    <th className="px-4 py-3 text-right">التاريخ</th>
                    <th className="px-4 py-3 text-right">طريقة الدفع</th>
                    <th className="px-4 py-3 text-right">المبلغ</th>
                    <th className="px-4 py-3 text-right">الرسوم</th>
                    <th className="px-4 py-3 text-right">رقم مرجعي</th>
                    {canEdit && <th className="px-4 py-3 text-right">تعديل</th>}
                  </tr>
                </thead>
                <tbody>
                  {active.map((t) => (
                    <tr key={t.id} className="border-b border-border hover:bg-surface-2/50 transition-colors">
                      <td className="px-4 py-3">{formatDate(t.created_at)}</td>
                      <td className="px-4 py-3">
                        <span className="px-2 py-1 rounded-md bg-primary/10 text-primary font-bold text-xs">
                          {vesselOf(t.payment_method)}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-bold tabular-nums">{formatEGP(t.amount)}</td>
                      <td className="px-4 py-3 tabular-nums">{formatEGP(t.fee_amount ?? 0)}</td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">{t.reference_number || "—"}</td>
                      {canEdit && (
                        <td className="px-4 py-3">
                          <Button size="sm" variant="outline" className="gap-1" onClick={() => setEditRow(t)}>
                            <Pencil className="w-3.5 h-3.5" /> تعديل
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </PermTable>
            </div>
          )}
        </>
      )}

      {dialogs}
    </div>
  );
}
