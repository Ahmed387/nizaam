import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { PermTable } from "@/components/PermTable";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { fetchAllRows } from "@/lib/fetchAll";
import { formatEGP } from "@/lib/format";
import { searchMatch } from "@/lib/search";
import { canSeeCost } from "@/lib/costVisibility";

/** cost shown = moving average when known, else the product's cost price */
export const costOf = (r: { avg_cost?: number | null; cost_price?: number | null }) =>
  Number(r.avg_cost) > 0 ? Number(r.avg_cost) : Number(r.cost_price ?? 0);

/**
 * «قائمة اسعار الشركات» (owner 2026-11-30, PDF item 1): a READ-ONLY price list of the stock — pick «المخزن»
 * (one branch) or «كل الفروع». Nothing is edited here. The purchase price column follows `canSeeCost`
 * (owner / admin, branch manager, accountant). Example: محمد (كاشير) sees code, name, quantity, selling and market price.
 */
export function CompanyPriceList({ branchId }: { branchId: string }) {
  const { branches, isAdmin, hasRole } = useAuth();
  const seeCost = canSeeCost({ isAdmin, hasRole });
  const [store, setStore] = useState<string>(branchId);
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const all = store === "all";
  const ids = useMemo(() => (all ? branches.map((b) => b.id) : [store]), [all, store, branches]);
  const nameOf = (id: string) => branches.find((b) => b.id === id)?.name ?? "—";

  useEffect(() => {
    let live = true;
    setLoading(true);
    fetchAllRows<any>(() => supabase.from("products")
      .select("id, sku, name, quantity, selling_price, market_price, avg_cost, cost_price, branch_id, categories(name)")
      .in("branch_id", ids.length ? ids : [branchId]).is("archived_at", null)
      .order("name").order("id"))
      .then((d) => { if (live) setRows(d); })
      .catch(() => { if (live) setRows([]); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [ids.join(","), branchId]);

  const shown = useMemo(() => rows.filter((r) => searchMatch(q, r.name, r.sku, r.categories?.name)), [rows, q]);

  return (
    <div className="space-y-3" data-testid="company-price-list">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <Label className="text-xs">المخزن</Label>
          <select
            className="mt-1 h-9 rounded-md border bg-background px-2 text-sm min-w-[12rem]"
            value={store} onChange={(e) => setStore(e.target.value)} data-testid="price-list-store"
          >
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            {branches.length > 1 && <option value="all">كل الفروع</option>}
          </select>
        </div>
        <div className="flex-1 min-w-[14rem]">
          <Label className="text-xs">بحث</Label>
          <Input className="mt-1" placeholder="ابحث بالاسم أو الكود أو التصنيف" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <span className="text-xs text-muted-foreground pb-2">{shown.length} صنف — للعرض بس</span>
      </div>
      <div className="card-elevated overflow-x-auto">
        {loading ? (
          <div className="p-12 flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>
        ) : shown.length === 0 ? (
          <div className="p-12 text-center text-muted-foreground">لا توجد أصناف</div>
        ) : (
          <PermTable permTable="price_list" className="w-full text-sm">
            <thead>
              <tr className="bg-surface-2 border-b border-border text-xs text-muted-foreground">
                <th className="px-2 py-3 text-center">#</th>
                <th className="px-2 py-3 text-center">الكود</th>
                <th className="px-3 py-3 text-right">اسم الصنف</th>
                <th className="px-2 py-3 text-center">التصنيف</th>
                {all && <th className="px-2 py-3 text-center">المخزن</th>}
                <th className="px-2 py-3 text-center">الكمية</th>
                <th className="px-2 py-3 text-center">سعر البيع</th>
                <th className="px-2 py-3 text-center">سعر السوق</th>
                {seeCost && <th className="px-2 py-3 text-center">متوسط سعر الشراء</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((r, i) => (
                <tr key={r.id} className={`border-b border-border last:border-0 ${i % 2 ? "bg-surface/20" : "bg-card"}`}>
                  <td className="px-2 py-2 text-center text-muted-foreground tabular-nums">{i + 1}</td>
                  <td className="px-2 py-2 text-center font-mono">{r.sku}</td>
                  <td className="px-3 py-2">{r.name}</td>
                  <td className="px-2 py-2 text-center text-muted-foreground">{r.categories?.name ?? "—"}</td>
                  {all && <td className="px-2 py-2 text-center">{nameOf(r.branch_id)}</td>}
                  <td className="px-2 py-2 text-center tabular-nums font-semibold">{r.quantity}</td>
                  <td className="px-2 py-2 text-center tabular-nums text-emerald-600 dark:text-emerald-400 font-semibold">{formatEGP(r.selling_price)}</td>
                  <td className="px-2 py-2 text-center tabular-nums">{formatEGP(r.market_price)}</td>
                  {seeCost && <td className="px-2 py-2 text-center tabular-nums" data-testid="price-list-cost">{formatEGP(costOf(r))}</td>}
                </tr>
              ))}
            </tbody>
          </PermTable>
        )}
      </div>
    </div>
  );
}
