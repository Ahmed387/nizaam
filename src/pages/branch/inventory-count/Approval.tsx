import { settleProvisional, useProvisionalAvailable } from "@/lib/countProvisional";
import { useEffect, useMemo, useState } from "react";
import { PermCard } from "@/contexts/PermCustomize";
import { PermTable } from "@/components/PermTable";
import { useNavigate, useParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { ConditionalLayout } from "@/components/layout/ConditionalLayout";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Loader2, Check, X } from "lucide-react";
import { VariantLine } from "@/components/VariantChips";
import { rpcErrorText } from "@/lib/rpcError";
import { UnlinkedDocsCard } from "@/components/inventory/UnlinkedDocsCard";
import { fetchUnlinkedDocs, type UnlinkedDoc } from "@/lib/countUnlinkedDocs";

export default function Approval() {
  const { id: branchId, sessionId } = useParams<{ id: string; sessionId: string }>();
  const { isOwner, canInBranch } = useAuth();
  const navigate = useNavigate();
  const [items, setItems] = useState<any[]>([]);
  const [sess, setSess] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const canProvisional = useProvisionalAvailable(isOwner);
  // 0404: the approval is refused while a document after the count start is not answered
  const [unlinked, setUnlinked] = useState<UnlinkedDoc[]>([]);

  // 0267: approving is the company owner's; 0411: or whoever has «جرد المخزن ← يعتمد الجرد» in this branch (the server checks too)
  const allowed = isOwner || canInBranch("stock_count_approve.update", branchId);

  const load = async () => {
    if (!sessionId) return;
    setLoading(true);
    const [s, it] = await Promise.all([
      supabase.from("inventory_sessions" as any).select("*").eq("id", sessionId).maybeSingle(),
      supabase.from("inventory_session_items" as any).select("*").eq("session_id", sessionId).order("product_name"),
    ]);
    setSess(s.data);
    setItems((it.data as any) ?? []);
    fetchUnlinkedDocs(sessionId).then(setUnlinked).catch(() => setUnlinked([]));
    setLoading(false);
  };
  useEffect(() => { load(); }, [sessionId]);

  const stats = useMemo(() => {
    let match = 0, shortage = 0, surplus = 0, shortQty = 0, surQty = 0, shortVal = 0, surVal = 0;
    items.forEach((i) => {
      const d = Number(i.difference);
      const cost = Number(i.unit_cost ?? 0);
      if (d === 0) match++;
      else if (d < 0) { shortage++; shortQty += Math.abs(d); shortVal += Math.abs(d) * cost; }
      else { surplus++; surQty += d; surVal += d * cost; }
    });
    return { total: items.length, match, shortage, surplus, shortQty, surQty, shortVal, surVal };
  }, [items]);

  const approve = async () => {
    setSaving(true);
    const { error } = await supabase.rpc("approve_inventory_session" as any, { p_session_id: sessionId });
    setSaving(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success("تم اعتماد الجرد وتطبيق الفروقات على المخزون");
    navigate(`/branch/${branchId}/inventory-count/${sessionId}/report`);
  };

  // 0376: the same approval, marked provisional — the owner comes back to it («تأكيد نهائي» / «تعديل الجرد»)
  const provisional = async () => {
    setSaving(true);
    try {
      await settleProvisional(sessionId!);
      toast.success("تمت التسوية المؤقتة — تجدها في اللسان الجانبي وصندوق الوارد");
      navigate(`/branch/${branchId}/inventory-count/${sessionId}/report`);
    } catch (e: any) { toast.error(e.message); } finally { setSaving(false); }
  };

  const reject = async () => {
    setSaving(true);
    const why = window.prompt("لماذا تُرجعه للمراجعة؟ (سيظهر في ملاحظات الجرد)") ?? "";
    const { error } = await (supabase.rpc as any)("return_inventory_session", { p_session: sessionId, p_reason: why });
    setSaving(false);
    if (error) return toast.error(rpcErrorText(error));
    toast.success("الجرد عاد للمدير للمراجعة");
    navigate(`/branch/${branchId}/inventory-count`);
  };

  if (!allowed) {
    return (
      <ConditionalLayout title="اعتماد الجرد">
        <div className="card-elevated p-8 text-center text-muted-foreground">اعتماد الجرد لصاحب الشركة أو لمن معه صلاحية «جرد المخزن ← يعتمد الجرد» في هذا الفرع.</div>
      </ConditionalLayout>
    );
  }

  return (
    <ConditionalLayout
      title="اعتماد الجرد"
      subtitle="مراجعة الفروقات قبل التطبيق النهائي على المخزون"
    >
      <UnlinkedDocsCard docs={unlinked} canEdit={["reviewing", "pending_approval"].includes(sess?.status)} onDone={load} />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <PermCard label="إجمالي المنتجات"><div className="card-elevated p-4"><div className="text-xs text-muted-foreground">إجمالي المنتجات</div><div className="text-2xl font-bold">{stats.total}</div></div></PermCard>
        <PermCard label="مطابق"><div className="card-elevated p-4"><div className="text-xs text-muted-foreground">مطابق</div><div className="text-2xl font-bold">{stats.match}</div></div></PermCard>
        <PermCard label="عجز"><div className="card-elevated p-4"><div className="text-xs text-muted-foreground">عجز</div><div className="text-2xl font-bold text-red-500">{stats.shortage} <span className="text-sm font-normal">({stats.shortQty})</span></div></div></PermCard>
        <PermCard label="زيادة"><div className="card-elevated p-4"><div className="text-xs text-muted-foreground">زيادة</div><div className="text-2xl font-bold text-emerald-500">{stats.surplus} <span className="text-sm font-normal">({stats.surQty})</span></div></div></PermCard>
        <PermCard label="قيمة العجز"><div className="card-elevated p-4"><div className="text-xs text-muted-foreground">قيمة العجز (بمتوسط التكلفة)</div><div className="text-2xl font-bold text-red-500 tabular-nums">{Math.round(stats.shortVal).toLocaleString("en-EG")}</div></div></PermCard>
        <PermCard label="قيمة الزيادة"><div className="card-elevated p-4"><div className="text-xs text-muted-foreground">قيمة الزيادة (بمتوسط التكلفة)</div><div className="text-2xl font-bold text-emerald-500 tabular-nums">{Math.round(stats.surVal).toLocaleString("en-EG")}</div></div></PermCard>
      </div>

      {loading ? (
        <div className="card-elevated p-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : (
        <>
          <div className="card-elevated mb-4">
            <PermTable className="w-full text-sm">
              <thead className="bg-surface-2">
                <tr>
                  <th className="px-3 py-2 text-right">الكود</th>
                  <th className="px-3 py-2 text-right">الاسم</th>
                  <th className="px-3 py-2 text-right">النظام</th>
                  <th className="px-3 py-2 text-right">الفعلي</th>
                  <th className="px-3 py-2 text-right">الفرق</th>
                  <th className="px-3 py-2 text-right">السبب</th>
                </tr>
              </thead>
              <tbody>
                {items.filter((i) => Number(i.difference) !== 0).map((it) => {
                  const d = Number(it.difference);
                  return (
                    <tr key={it.id} className={`border-t border-border ${d < 0 ? "bg-red-500/5" : "bg-emerald-500/5"}`}>
                      <td className="px-3 py-2">{it.product_code}</td>
                      <td className="px-3 py-2">{it.product_name}<VariantLine attrs={it as any} className="block mt-0.5" /></td>
                      <td className="px-3 py-2">{Number(it.system_quantity)}</td>
                      <td className="px-3 py-2">{Number(it.actual_quantity ?? 0)}
                        {it.not_counted && <span className="mt-1 block w-fit rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-warning whitespace-nowrap" title="تركه القائم بالعدّ فارغًا فحُسب صفرًا">لم يُعَدّ</span>}
                      </td>
                      <td className={`px-3 py-2 font-bold ${d < 0 ? "text-red-500" : "text-emerald-500"}`}>{d > 0 ? `+${d}` : d}</td>
                      <td className="px-3 py-2">{it.reason ?? "—"}</td>
                    </tr>
                  );
                })}
                {items.filter((i) => Number(i.difference) !== 0).length === 0 && (
                  <tr><td colSpan={6} className="text-center text-muted-foreground p-6">لا توجد فروقات — كل الأصناف مطابقة</td></tr>
                )}
              </tbody>
            </PermTable>
          </div>

          <div className="flex gap-2 justify-end">
            <Button variant="outline" onClick={reject} disabled={saving || sess?.status !== "pending_approval"} className="gap-2">
              <X className="w-4 h-4" /> رفض وإرجاع للمحاسب
            </Button>
{canProvisional && (
                        <Button variant="outline" onClick={provisional} disabled={saving || sess?.status !== "pending_approval"} className="gap-2 border-warning/60 text-warning hover:bg-warning/10"
              title="تسوية فعلية الآن — ترجع إليها: تأكيد نهائي أو تعديل الجرد" data-testid="count-provisional">
              تسوية مؤقتة
            </Button>
            )}
            <Button onClick={approve} disabled={saving || sess?.status !== "pending_approval" || unlinked.length > 0} className="gap-2">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              اعتماد وتطبيق على المخزون
            </Button>
          </div>
        </>
      )}
    </ConditionalLayout>
  );
}
