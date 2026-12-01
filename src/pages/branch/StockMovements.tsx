import { ActionsMenu } from "@/components/table/ActionsMenu";
import { MergeProductButton } from "@/components/inventory/MergeProductButton";
import { PackSizeButton } from "@/components/PackUnits";
import { ProductDocMovements } from "@/components/ProductDocMovements";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useEffect, useState } from "react";
import { PermCard } from "@/contexts/PermCustomize";
import { useNavigate, useParams } from "react-router-dom";
import { BranchLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { DataTable } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/fetchAll";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { formatDateTime } from "@/lib/format";
import { ArrowRight, History, Pencil, Trash2 } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { normalizeForSearch } from "@/lib/search";
import { UnifiedDocumentFilters, EMPTY_DOCUMENT_FILTERS, type DocumentFilters } from "@/components/documents/UnifiedDocumentFilters";
import { dayIn, hasAny, searchHas } from "@/lib/listFilter";

type Movement = {
  date: string;
  type: string;
  qty: number; // positive = in, negative = out
  reason: string;
  reference: string;
  party: string;
  linkTo?: string;
};


export default function StockMovements() {
  const { id: branchId, productId } = useParams<{ id: string; productId: string }>();
  const nav = useNavigate();
  const [product, setProduct] = useState<any>(null);
  const [moves, setMoves] = useState<Movement[]>([]);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const { canInBranch, isAdmin } = useAuth();
  const [pendingOutQty, setPendingOutQty] = useState(0);
  const [unexplained, setUnexplained] = useState(0);

  useEffect(() => {
    (async () => {
      setLoading(true);
      const { data: p } = await supabase.from("products").select("*").eq("id", productId!).maybeSingle();
      setProduct(p);

      // Sales (out) — only active invoices for this branch
      const invItems = await fetchAllRows<any>(() => supabase.from("invoice_items").select("id, quantity, invoice_id, invoices!inner(id, invoice_number, created_at, invoice_date, branch_id, status, contact_id, contacts:contact_id(name))").eq("product_id", productId!).order("id"));

      // Returns (in)
      const retItems = await fetchAllRows<any>(() => supabase.from("return_items").select("id, quantity, return_id, returns!inner(id, reason, return_number, created_at, invoice_date, branch_id, status, invoice_id, invoices:invoice_id(invoice_number, contacts:contact_id(name)))").eq("product_id", productId!).order("id"));



      // Shipments (in) — to this branch
      const shipItems = await fetchAllRows<any>(() => supabase.from("shipment_items").select("id, quantity, shipment_id, shipments!inner(id, shipment_number, arrival_date, invoice_date, created_at, branch_id, status, contact_id, contacts:contact_id(name))").eq("product_id", productId!).order("id"));

      // Purchase returns (out) — from this branch
      const prItems = await fetchAllRows<any>(() => supabase.from("purchase_return_items").select("id, quantity, purchase_return_id, purchase_returns!inner(id, return_number, reason, created_at, invoice_date, branch_id, status, contacts:contact_id(name))").eq("product_id", productId!).order("id"));

      // Opening stock batches (in) — initial quantity when product was created
      // opening stock: batches posted by «الأرصدة الافتتاحية» are 'opening' (older ones 'opening_stock');
      // a re-posted (reversed) opening batch is 'opening_reversed' and is left out together with its reversal
      const openingBatches = await fetchAllRows<any>(() => supabase
        .from("product_batches")
        .select("id, quantity_purchased, created_at, batch_type, branch_id")
        .eq("product_id", productId!)
        .in("batch_type", ["opening", "opening_stock"]).order("id"));
      const saItems = await fetchAllRows<any>(() => supabase
        .from("stock_adjustment_items")
        .select("id, difference, adjustment_id, stock_adjustments!inner(id, adjustment_number, reason, created_at, branch_id)")
        .eq("product_id", productId!).order("id"));
      // تسويات الجرد (جلسات الجرد المعتمدة)
      const invAdj = await fetchAllRows<any>(() => supabase
        .from("inventory_adjustments")
        .select("id, adjustment_amount, reason, created_at, session_id")
        .eq("product_id", productId!).order("id"));

      // Transfers — confirmed only, where this branch is from or to.
      // Destination products are separate rows linked by name (see partial_confirm_transfer).
      // Match on normalized name / sku / legacy code so hamza, spacing or casing differences
      // never drop a movement.
      // The same item in another branch is another product row: same SKU / legacy code, or the same name
      // AND the same variant (brand, model, color, type, capacity, size) — a name alone is not enough.
      const candidateProducts = await fetchAllRows<any>(() => supabase
        .from("products")
        .select("id, name, sku, legacy_code, brand, model, color, product_type, capacity, size")
        .order("id"));
      const selfKeyName = normalizeForSearch(p?.name ?? "");
      const variantKey = (x: any) => ["brand", "model", "color", "product_type", "capacity", "size"].map((k) => normalizeForSearch(x?.[k] ?? "")).join("|");
      const selfVariant = variantKey(p);
      const selfCodes = new Set(
        [p?.sku, (p as any)?.legacy_code].map((c) => normalizeForSearch(c)).filter(Boolean)
      );
      const matchedIds = candidateProducts
        .filter((x) => {
          if (x.id === productId) return true;
          const codes = [x.sku, x.legacy_code].map((c: any) => normalizeForSearch(c)).filter(Boolean);
          if (codes.some((c: string) => selfCodes.has(c))) return true;
          return !!selfKeyName && normalizeForSearch(x.name) === selfKeyName && variantKey(x) === selfVariant;
        })
        .map((x) => x.id);
      const productIds = Array.from(new Set([productId!, ...matchedIds]));

      const { data: transfers } = await supabase
        .from("stock_transfers")
        .select("id, quantity, received_quantity, status, created_at, confirmed_at, transfer_date, reason, from_branch_id, to_branch_id, product_id")
        .in("product_id", productIds)
        .eq("status", "confirmed")
        .or(`from_branch_id.eq.${branchId},to_branch_id.eq.${branchId}`);

      // تحويلات معلقة صادرة — الكمية اتخصمت من رصيد الفرع بالفعل وبتستنى تأكيد المستلم
      const { data: pendingOut } = await supabase
        .from("stock_transfers")
        .select("id, quantity, created_at, transfer_date, reason, to_branch_id, product_id")
        .in("product_id", productIds)
        .eq("status", "pending")
        .eq("from_branch_id", branchId!);

      // التاريخ التشغيلي للتحويل = transfer_date (مش تاريخ إنشاء السجل)
      const transferDay = (t: any) =>
        t.transfer_date ? `${t.transfer_date}T12:00:00` : (t.confirmed_at ?? t.created_at);

      // Resolve branch names for transfer rows
      const branchIds = Array.from(new Set([
        ...(transfers ?? []).flatMap((t: any) => [t.from_branch_id, t.to_branch_id]),
        ...(pendingOut ?? []).map((t: any) => t.to_branch_id),
      ]));
      const { data: brs } = branchIds.length
        ? await supabase.from("branches").select("id, name").in("id", branchIds)
        : { data: [] as any[] };
      const brMap = new Map((brs ?? []).map((b: any) => [b.id, b.name]));

      const list: Movement[] = [];

      invItems.forEach((it: any) => {
        const inv = it.invoices;
        if (!inv || inv.branch_id !== branchId || inv.status !== "active") return;
        list.push({
          date: inv.invoice_date ?? inv.created_at,
          type: "بيع",
          qty: -Number(it.quantity),
          reason: "—",
          reference: inv.invoice_number,
          party: inv.contacts?.name || "عميل نقدي",
          linkTo: `/branch/${branchId}/sales/${inv.id}`,
        });
      });

      retItems.forEach((it: any) => {
        const r = it.returns;
        if (!r || r.branch_id !== branchId || ["draft", "cancelled"].includes(String(r.status ?? "active"))) return;
        list.push({
          date: r.invoice_date ?? r.created_at,
          type: "مردود",
          qty: Number(it.quantity),
          reason: r.reason ?? "—",
          reference: r.return_number ?? "RET",
          party: r.invoices?.contacts?.name || "عميل نقدي",
          linkTo: r.invoice_id ? `/branch/${branchId}/sales/${r.invoice_id}` : undefined,
        });
      });

      shipItems.forEach((it: any) => {
        const s = it.shipments;
        if (!s || s.branch_id !== branchId || s.status === "cancelled") return;
        list.push({
          date: s.invoice_date ?? s.arrival_date ?? s.created_at,
          type: "فاتورة شراء واردة",
          qty: Number(it.quantity),
          reason: "—",
          reference: s.shipment_number ?? "SHIP",
          party: s.contacts?.name ?? "—",
          linkTo: `/branch/${branchId}/shipments/${s.id}`,
        });
      });

      prItems.forEach((it: any) => {
        const r = it.purchase_returns;
        if (!r || r.branch_id !== branchId || r.status === "cancelled") return;
        list.push({
          date: r.invoice_date ?? r.created_at,
          type: "مردود شراء",
          qty: -Number(it.quantity),
          reason: r.reason ?? "—",
          reference: r.return_number ?? "PR",
          party: r.contacts?.name ?? "—",
          linkTo: `/branch/${branchId}/invoices?tab=purchase_return`,
        });
      });


      saItems.forEach((it: any) => {
        const a = it.stock_adjustments;
        if (!a || a.branch_id !== branchId) return;
        const diff = Number(it.difference);
        if (!diff) return;
        list.push({
          date: a.created_at,
          type: "تسوية مخزون",
          qty: diff,
          reason: a.reason ?? "—",
          reference: a.adjustment_number ?? "ADJ",
          party: "—",
        });
      });

      invAdj.forEach((a: any) => {
        const q = Number(a.adjustment_amount);
        if (!q) return;
        // اعتماد الجرد يسجل تسوية مخزون أيضًا — نتجنب التكرار لو نفس الكمية في نفس الدقيقة
        const t0 = new Date(a.created_at).getTime();
        const dup = list.some((m) => m.type === "تسوية مخزون" && m.qty === q && Math.abs(new Date(m.date).getTime() - t0) < 120000);
        if (dup) return;
        list.push({ date: a.created_at, type: "تسوية جرد", qty: q, reason: a.reason ?? "جلسة جرد معتمدة", reference: "COUNT", party: "—", linkTo: `/branch/${branchId}/inventory-count/${a.session_id}/report` });
      });

      openingBatches.forEach((b: any) => {
        if (b.branch_id !== branchId) return;
        const q = Number(b.quantity_purchased);
        if (!q) return;
        list.push({
          date: b.created_at,
          type: "رصيد افتتاحي",
          qty: q,
          reason: "كمية ابتدائية عند إضافة المنتج",
          reference: "OPEN",
          party: "—",
        });
      });

      (transfers ?? []).forEach((t: any) => {
        // الكمية الفعلية المنقولة = المستلمة (لو فيه قبول جزئي الباقي رجع للمرسل)
        const actualQty = t.received_quantity != null ? Number(t.received_quantity) : Number(t.quantity);
        if (actualQty <= 0) return;
        const sent = Number(t.quantity);
        const partialNote = t.received_quantity != null && t.received_quantity !== sent
          ? ` (مرسل ${sent} / مستلم ${actualQty})` : "";
        if (t.from_branch_id === branchId) {
          list.push({
            date: transferDay(t),
            type: "نقل صادر",
            qty: -actualQty,
            reason: (t.reason ?? "—") + partialNote,
            reference: "TR-OUT",
            party: `إلى ${brMap.get(t.to_branch_id) ?? "—"}`,
            linkTo: `/branch/${branchId}/transfers/${t.id}`,
          });
        } else if (t.to_branch_id === branchId) {
          list.push({
            date: transferDay(t),
            type: "نقل وارد",
            qty: actualQty,
            reason: (t.reason ?? "—") + partialNote,
            reference: "TR-IN",
            party: `من ${brMap.get(t.from_branch_id) ?? "—"}`,
            linkTo: `/branch/${branchId}/transfers/${t.id}`,
          });
        }
      });

      // تحويلات معلقة صادرة: الكمية اتخصمت من الرصيد فعلاً — بنوثقها كحركة صادر واضحة
      let pendingTotal = 0;
      (pendingOut ?? []).forEach((t: any) => {
        const q = Number(t.quantity);
        if (!q) return;
        pendingTotal += q;
        list.push({
          date: transferDay(t),
          type: "نقل صادر (معلق)",
          qty: -q,
          reason: `${t.reason ?? "—"} — بانتظار تأكيد الاستلام`,
          reference: "TR-PEND",
          party: `إلى ${brMap.get(t.to_branch_id) ?? "—"}`,
          linkTo: `/branch/${branchId}/transfers`,
        });
      });
      setPendingOutQty(pendingTotal);

      // The documented movements must explain the current quantity. A difference is NOT forced into a
      // made-up opening row any more: it is shown as an unexplained gap so it can be investigated.
      const net = list.reduce((s, m) => s + m.qty, 0);
      setUnexplained(Number(p?.quantity ?? 0) - net);

      list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      setMoves(list);
      setLoading(false);
    })();
  }, [branchId, productId, tick]);

  useRealtimeRefresh(
    ["products", "inventory_adjustments", "invoice_items", "return_items", "shipment_items", "stock_transfers", "purchase_return_items", "stock_adjustment_items", "product_batches"],
    () => setTick((t) => t + 1)
  );

  // unified filter (owner 2026-11-18): رقم المستند / الطرف / السبب، الفترة، النوع (في خانة الحالة)
  const [mf, setMf] = useState<DocumentFilters>(EMPTY_DOCUMENT_FILTERS);
  const shown = moves.filter((m) => {
    if (mf.status && m.type !== mf.status) return false;
    // Cairo calendar day of the movement (a timestamp in UTC can belong to the next Cairo day)
    const d = m.date ? (m.date.length <= 10 ? m.date : new Date(m.date).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" })) : "";
    return dayIn(d, mf.from, mf.to) && searchHas([m.reference, m.party, m.reason], mf.q);
  });
  const types = Array.from(new Set(moves.map((m) => m.type)));
  const totalIn = shown.filter((m) => m.qty > 0).reduce((s, m) => s + m.qty, 0);
  const totalOut = shown.filter((m) => m.qty < 0).reduce((s, m) => s + Math.abs(m.qty), 0);

  const typeColor: Record<string, string> = {
    "بيع": "bg-destructive/15 text-destructive",
    "مردود": "bg-success/15 text-success",
    "فاتورة شراء واردة": "bg-success/15 text-success",
    "مردود شراء": "bg-destructive/15 text-destructive",
    "تسوية مخزون": "bg-muted text-foreground",
    "نقل صادر": "bg-warning/15 text-warning",
    "نقل وارد": "bg-primary/15 text-primary",
    "رصيد افتتاحي": "bg-success/15 text-success",
    "نقل صادر (معلق)": "bg-warning/15 text-warning",
    "تسوية جرد": "bg-muted text-foreground",
    "رصيد افتتاحي / غير موثق": "bg-primary/10 text-primary",
  };


  return (
    <BranchLayout backTo={`/branch/${branchId}/dashboard`} backLabel="القائمة الرئيسية">
      <PageHeader
        title={`حركة المخزون: ${product?.name ?? ""}`}
        subtitle={product ? `الكود: ${product.sku} · الكمية الحالية: ${product.quantity}${pendingOutQty > 0 ? ` · محجوز لتحويلات معلقة: ${pendingOutQty}` : ""}` : ""}
        actions={
          <div className="flex flex-wrap gap-2">
            {/* the item's actions in ONE «⋮ إجراءات» (owner 2026-11-28): edit / price, pack, price history, archive — the
                same dialogs as the inventory row (opened there by ?act=…&pid=…) + «دمج صنف آخر» (owner, 0298) */}
            {product && (
              <ActionsMenu testId="product-actions">
                {canInBranch("inventory.update", branchId ?? null) && <Button variant="outline" onClick={() => nav(`/branch/${branchId}/inventory?act=edit&pid=${product.id}`)}><Pencil className="w-4 h-4 ml-1" /> تعديل البيانات والسعر</Button>}
                {canInBranch("inventory.update", branchId ?? null) && <PackSizeButton product={product as any} onDone={() => setTick((t: number) => t + 1)} />}
                <Button variant="outline" onClick={() => nav(`/branch/${branchId}/inventory?act=history&pid=${product.id}`)}><History className="w-4 h-4 ml-1" /> تاريخ الأسعار</Button>
                <MergeProductButton sku={product.sku} name={product.name} onDone={() => nav(`/branch/${branchId}/inventory`)} />
                {(canInBranch("inventory.delete", branchId ?? null) || isAdmin) && <Button variant="outline" data-own-confirm="" className="text-destructive" onClick={() => nav(`/branch/${branchId}/inventory?act=archive&pid=${product.id}`)}><Trash2 className="w-4 h-4 ml-1" /> أرشفة</Button>}
              </ActionsMenu>
            )}
            <Button variant="outline" onClick={() => nav(`/branch/${branchId}/inventory`)}>
              <ArrowRight className="w-4 h-4 ml-1" /> رجوع للمخزون
            </Button>
          </div>
        }
      />

      {/* owner 2026-11-11: the item's movements from its documents first; the older detailed list (adjustments, counts, transfers) stays beside it */}
      <Tabs defaultValue="docs">
        <TabsList>
          <TabsTrigger value="docs">حركة الصنف (من المستندات)</TabsTrigger>
          <TabsTrigger value="detail">تفاصيل التسويات والجرد والتحويلات</TabsTrigger>
        </TabsList>
        <TabsContent value="docs" className="mt-3">
          {product && <ProductDocMovements product={product} reloadKey={tick} />}
        </TabsContent>
        <TabsContent value="detail" className="mt-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <PermCard label="إجمالي الوارد"><div className="card-elevated p-4">
          <div className="text-xs text-muted-foreground mb-1">إجمالي الوارد</div>
          <div className="text-2xl font-extrabold text-success">+{totalIn}</div>
        </div></PermCard>
        <PermCard label="إجمالي الصادر"><div className="card-elevated p-4">
          <div className="text-xs text-muted-foreground mb-1">إجمالي الصادر</div>
          <div className="text-2xl font-extrabold text-destructive">-{totalOut}</div>
        </div></PermCard>
        <PermCard label="صافي الحركة"><div className="card-elevated p-4">
          <div className="text-xs text-muted-foreground mb-1">صافي الحركة</div>
          <div className={`text-2xl font-extrabold ${totalIn - totalOut >= 0 ? "text-success" : "text-destructive"}`}>
            {totalIn - totalOut >= 0 ? "+" : ""}{totalIn - totalOut}
          </div>
        </div></PermCard>
      </div>

      {unexplained !== 0 && !loading && (
        <div className="card-elevated p-3 mb-4 border-warning/40 bg-warning/10 text-sm">
          ⚠️ الرصيد الحالي ({product?.quantity ?? 0}) مختلف عن مجموع الحركات المسجلة بمقدار <b>{unexplained > 0 ? "+" : ""}{unexplained}</b> وحدة.
          هذا الفرق غير مسجَّل كحركة — راجع الجرد أو فحص سلامة البيانات (S1 / S3).
        </div>
      )}

      <UnifiedDocumentFilters
        title="حركة الصنف" noun="حركة" shown={{ from: shown.length ? 1 : 0, to: shown.length, total: moves.length }}
        value={mf} onChange={setMf} onReset={() => setMf(EMPTY_DOCUMENT_FILTERS)} hasAnyFilter={hasAny(mf)}
        searchLabel="بحث (رقم المستند، العميل / المورد، السبب)" searchPlaceholder="IN05012 أو اسم العميل..."
        statusOptions={types.map((t) => ({ value: t, label: t }))} />

      <DataTable
        loading={loading}
        rows={shown}
        empty="لا توجد حركات لهذا المنتج"
        onRowClick={(r: any) => { if (r.linkTo) nav(r.linkTo); }}
        columns={[
          { key: "date", header: "التاريخ", render: (r: any) => formatDateTime(r.date) },
          { key: "type", header: "النوع", render: (r: any) => (
            <span className={`px-2 py-1 rounded text-xs font-bold ${typeColor[r.type] ?? "bg-muted"}`}>{r.type}</span>
          )},
          { key: "qty", header: "الكمية", render: (r: any) => (
            <span className={`font-bold ${r.qty > 0 ? "text-success" : "text-destructive"}`}>
              {r.qty > 0 ? "+" : ""}{r.qty}
            </span>
          )},
          { key: "party", header: "العميل / المورد", render: (r: any) => <span className="font-medium">{r.party}</span> },
          { key: "reason", header: "السبب / التفاصيل" },
          { key: "reference", header: "المرجع", render: (r: any) => (
            <span className={`font-mono text-xs ${r.linkTo ? "text-primary underline" : "text-muted-foreground"}`}>{r.reference}</span>
          ) },
        ]}
      />

        </TabsContent>
      </Tabs>

    </BranchLayout>
  );
}
