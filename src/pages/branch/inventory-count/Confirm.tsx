/**
 * «تأكيد العدّ» (0411, owner 2026-12-18 answers 2أ + س4 أ): the items the reviewer asked to be counted again after they
 * moved. The counter sees the NAMES only — no system figure, no earlier count, no moves — types what is on the shelf and
 * gets «سُجّل» only; the server compares. An item that comes back here (round 2 / 3) has an empty box again.
 */
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { CheckCircle2, ClipboardCheck, Loader2, Save, Search } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { ConditionalLayout } from "@/components/layout/ConditionalLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PermTable } from "@/components/PermTable";
import { FormShell } from "@/components/forms/FormShell";
import { VariantLine } from "@/components/VariantChips";
import { searchMatch } from "@/lib/search";
import { rpcErrorText } from "@/lib/rpcError";
import { fetchConfirmPending, submitConfirm, type ConfirmPendingItem } from "@/lib/countConfirm";

export default function Confirm() {
  const { id: branchId, sessionId } = useParams<{ id: string; sessionId: string }>();
  const { isOwner, canInBranch } = useAuth();
  const navigate = useNavigate();
  const [items, setItems] = useState<ConfirmPendingItem[]>([]);
  const [blocked, setBlocked] = useState(0);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const [query, setQuery] = useState("");
  const allowed = isOwner || canInBranch("stock_count_confirm.create", branchId);

  const load = async () => {
    if (!sessionId) return;
    setLoading(true);
    try {
      const r = await fetchConfirmPending(sessionId);
      setItems(r.items); setBlocked(r.blocked);
    } catch (e) { toast.error(rpcErrorText(e)); }
    setLoading(false);
  };
  useEffect(() => { if (allowed) load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [sessionId, allowed]);

  const shown = useMemo(() => items.filter((it) => !query.trim() || searchMatch(query, it.product_code, it.product_name, it.color, it.product_type)), [items, query]);
  const filled = items.filter((it) => (vals[it.id] ?? "").trim() !== "");
  const bad = filled.find((it) => { const n = Number(vals[it.id]); return !Number.isInteger(n) || n < 0; });

  const save = async () => {
    setSaving(true);
    let ok = 0;
    for (const it of filled) {
      try { await submitConfirm(it.id, Number(vals[it.id])); ok++; }
      catch (e) { toast.error(`${it.product_name}: ${rpcErrorText(e)}`); }
    }
    setSaving(false); setAsking(false);
    if (ok) toast.success(`سُجّل عدّ ${ok} صنف`);
    setVals({});
    load();
  };

  if (!allowed) {
    return (
      <ConditionalLayout title="تأكيد العدّ">
        <div className="card-elevated p-8 text-center text-muted-foreground">تأكيد العدّ يحتاج صلاحية «جرد المخزن ← يعدّ أصناف التأكيد» في هذا الفرع (من الإعدادات ← الموظفين).</div>
      </ConditionalLayout>
    );
  }

  return (
    <ConditionalLayout title="تأكيد العدّ" subtitle="اعدّ الأصناف التالية على الرف واكتب ما وجدته — لا تظهر أي كمية من النظام"
      actions={
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => navigate(`/branch/${branchId}/inventory-count`)}>رجوع للجرود</Button>
          <Button onClick={() => setAsking(true)} disabled={saving || !filled.length} className="gap-2" data-testid="confirm-save">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} سجّل العدّ ({filled.length})
          </Button>
        </div>
      }>
      {blocked > 0 && (
        <div className="card-elevated mb-4 border-warning/40 bg-warning/5 p-4 text-sm" data-testid="confirm-blocked">
          {blocked} صنف عددتها أنت في المرة الأولى — تأكيدها يعدّه شخص آخر (من إعدادات الجرد).
        </div>)}
      <div className="card-elevated mb-4 flex flex-wrap items-center gap-3 p-4">
        <div className="text-sm"><b className="tabular-nums">{items.length}</b> صنف في انتظار العدّ</div>
        <div className="relative w-full sm:w-80 sm:mr-auto">
          <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="بحث بالكود أو الاسم" className="h-10 pr-9" />
        </div>
      </div>
      {loading ? (
        <div className="card-elevated flex justify-center p-12"><Loader2 className="h-6 w-6 animate-spin" /></div>
      ) : !items.length ? (
        <div className="card-elevated flex flex-col items-center gap-2 p-10 text-center text-muted-foreground" data-testid="confirm-empty">
          <CheckCircle2 className="h-8 w-8 text-success" /> لا توجد أصناف في انتظار التأكيد.
        </div>
      ) : (
        <div className="card-elevated overflow-hidden">
          <PermTable className="w-full text-sm">
            <thead className="bg-surface-2">
              <tr>
                <th className="w-28 px-4 py-3 text-right text-xs font-extrabold">الكود</th>
                <th className="px-4 py-3 text-right text-xs font-extrabold">الصنف</th>
                <th className="w-24 px-4 py-3 text-right text-xs font-extrabold">الوحدة</th>
                <th className="w-44 px-4 py-3 text-right text-xs font-extrabold">الكمية على الرف</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((it) => (
                <tr key={it.id} className="border-t border-border" data-testid={`confirm-item-${it.item_id}`}>
                  <td className="px-4 py-2.5 text-xs tabular-nums text-muted-foreground">{it.product_code}</td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium">{it.product_name}</div>
                    <VariantLine attrs={it as any} />
                    {it.round > 1 && <span className="mt-0.5 inline-block rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-warning">اعدّه من جديد</span>}
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">{it.unit ?? "—"}</td>
                  <td className="px-4 py-2.5">
                    <Input type="number" inputMode="numeric" min={0} step={1} value={vals[it.id] ?? ""} placeholder="لم يُعَدّ"
                      onChange={(e) => setVals((v) => ({ ...v, [it.id]: e.target.value }))}
                      className="h-10 text-center font-bold tabular-nums placeholder:text-xs placeholder:font-normal" data-testid={`confirm-qty-${it.item_id}`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </PermTable>
        </div>
      )}
      <FormShell open={asking} onOpenChange={(v) => !saving && setAsking(v)} testId="confirm-save-dialog" busy={saving}
        icon={<ClipboardCheck className="h-5 w-5" />} title="هل أنت متأكد من الكميات؟" subtitle={`${filled.length} صنف`}
        description="بعد التسجيل لا يمكنك تغيير الرقم. النظام يقارنه ويخبر المراجع بالنتيجة."
        primaryLabel="نعم، سجّل" primaryTestId="confirm-save-ok" onPrimary={save} problem={bad ? `«${bad.product_name}»: الكمية رقم صحيح من صفر فأكثر` : null}>
        <div className="max-h-80 divide-y overflow-y-auto rounded-lg border text-sm">
          {filled.map((it) => (
            <div key={it.id} className="flex items-center gap-3 px-3 py-1.5">
              <span className="w-14 shrink-0 text-xs tabular-nums text-muted-foreground">{it.product_code ?? "—"}</span>
              <span className="min-w-0 flex-1 truncate">{it.product_name}</span>
              <span className="font-bold tabular-nums">{vals[it.id]}</span>
            </div>))}
        </div>
      </FormShell>
    </ConditionalLayout>
  );
}
