import { FieldTitle } from "@/components/forms/Field";
import { fetchLastPurchaseCosts } from "@/lib/lastPurchaseCost";
import { useHideZero } from "@/lib/hideZero";
import { HideZeroToggle } from "@/components/HideZeroToggle";
import { useEffect, useMemo, useState } from "react";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import * as XLSX from "xlsx";
import { useNavigate } from "react-router-dom";
import { ConditionalLayout } from "@/components/layout/ConditionalLayout";
import { PageHeader } from "@/components/layout/AppShell";
import { DataTable } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { MergeProductButton } from "@/components/inventory/MergeProductButton";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/fetchAll";
import { productSearchMatch } from "@/lib/search";
import { useAuth } from "@/contexts/AuthContext";
import { logAudit } from "@/lib/roles";
import { formatEGP } from "@/lib/format";
import { toast } from "sonner";
import { Upload, Loader2, Image as ImageIcon, Pencil, Plus, Trash2, FileSpreadsheet, Barcode, ArrowLeftRight, Edit3, Tag, History, Activity } from "lucide-react";
import { PriceEditDialog } from "@/components/PriceEditDialog";
import { ClickableImagePreview } from "@/components/ClickableImagePreview";
import { ImageField } from "@/components/ImageField";
import { uploadProductImage } from "@/lib/uploadImage";
import { removeStorageFile } from "@/lib/storageImage";
import { PRODUCT_BUCKET } from "@/lib/productImage";
import { ProductPriceHistory } from "@/components/ProductPriceHistory";
import { ProductCell } from "@/components/VariantChips";
import { useBranchScope } from "@/lib/branchScope";
import { cairoTodayDay } from "@/lib/cairoDate";
import { UnifiedDocumentFilters, EMPTY_DOCUMENT_FILTERS, type DocumentFilters } from "@/components/documents/UnifiedDocumentFilters";
import { dayIn, hasAny } from "@/lib/listFilter";

interface Row {
  id: string;
  name: string;
  sku: string;
  image: string | null;
  quantity: number;
  cost_price: number;
  selling_price: number;
  market_price: number;
  old_price: number;
  low_stock_alert: number;
  branch_id: string;
  branch_name?: string;
  category_id: string | null;
  category_name?: string;
  initial_stock_date: string;
}

const cairoToday = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());

export default function AllInventory({ embedded }: { embedded?: boolean } = {}) {
  const { user, profile, tenantId } = useAuth();
  const navigate = useNavigate();
  const [rows, setRows] = useState<Row[]>([]);
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const { filterBranches } = useBranchScope();
  const [cats, setCats] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  // unified filter (owner 2026-11-18): بحث، الفترة (تاريخ الكمية الأولية)، الفرع، التصنيف، الحالة
  const [af, setAf] = useState<DocumentFilters>(EMPTY_DOCUMENT_FILTERS);
  const search = af.q, branchFilter = af.fromBranch || "all", catFilter = af.categoryId || "all", stockFilter = af.status || "all";
  const [editing, setEditing] = useState<Row | null>(null);
  const [editPriceReason, setEditPriceReason] = useState("");
  // حذف مؤجل لصور المنتج — لا يُنفَّذ إلا بعد نجاح الحفظ
  const [pendingImageDeletes, setPendingImageDeletes] = useState<string[]>([]);
  const [editOriginalImage, setEditOriginalImage] = useState<string>("");

  const [adding, setAdding] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleteConfirm, setDeleteConfirm] = useState<Row | null>(null);
  const [priceEdit, setPriceEdit] = useState<Row | null>(null);
  const [historyFor, setHistoryFor] = useState<Row | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);

  const load = async () => {
    setLoading(true);
    const [{ data: prods }, { data: brs }, { data: cs }] = await Promise.all([
      fetchAllRows<any>(() => supabase.from("products").select("*, branches(name), categories(name)").order("created_at", { ascending: false }).order("id")).then((data) => ({ data })),
      supabase.from("branches").select("id, name").eq("is_active", true).eq("is_system", false).order("name"),
      supabase.from("categories").select("id, name").order("name"),
    ]);
    const last = await fetchLastPurchaseCosts(null).catch(() => new Map<string, number>());
    setRows(
      (prods ?? []).map((p: any) => ({
        ...p,
        last_purchase_cost: last.get(p.id) ?? null,
        branch_name: p.branches?.name ?? "—",
        category_name: p.categories?.name ?? "—",
      }))
    );
    setBranches(filterBranches((brs ?? []) as any) as any);
    setCats(cs ?? []);
    setSelected(new Set());
    setLoading(false);
  };

  useEffect(() => { load(); }, []);
  useRealtimeRefresh(["products", "branches", "categories"], load);

  // «استبعاد الكميات الصفر» (owner 2026-11-15): a row is one branch's stock, so «صفر» = zero in that branch (the chosen
  // one, or each branch when all are shown). On by default, remembered; «نفد» chosen himself shows the zeros.
  const [hideZero, setHideZero] = useHideZero("all-inventory");
  const filtered = useMemo(() => rows.filter((p) => {
    if (search && !productSearchMatch(p as any, search)) return false;
    if (hideZero && stockFilter !== "out" && Math.abs(Number(p.quantity) || 0) <= 0.005) return false;
    if (branchFilter !== "all" && p.branch_id !== branchFilter) return false;
    if (catFilter !== "all" && p.category_id !== catFilter) return false;
    if (stockFilter === "low" && p.quantity > p.low_stock_alert) return false;
    if (stockFilter === "out" && Number(p.quantity) > 0) return false;
    if (stockFilter === "ok" && p.quantity <= p.low_stock_alert) return false;
    if (!dayIn((p as any).initial_stock_date ?? (p as any).created_at, af.from, af.to)) return false;
    return true;
  }), [rows, search, branchFilter, catFilter, stockFilter, hideZero, af.from, af.to]);

  // archived products and system branches are not stock; "out" = nothing left (zero or negative);
  // value = quantity on hand × the branch moving average cost (products.avg_cost, migration 0071)
  const stats = useMemo(() => {
    const live = rows.filter((r) => !(r as any).archived_at);
    return {
      total: live.length,
      out: live.filter((r) => Number(r.quantity) <= 0).length,
      low: live.filter((r) => Number(r.quantity) > 0 && Number(r.low_stock_alert || 0) > 0 && Number(r.quantity) <= Number(r.low_stock_alert)).length,
      value: Math.round(live.reduce((s, r: any) => s + Math.max(0, Number(r.quantity)) * Number(r.avg_cost ?? r.cost_price ?? 0), 0) * 100) / 100,
    };
  }, [rows]);

  const uploadImage = async (file: File, branchId: string): Promise<string | null> => {
    setUploading(true);
    try {
      return await uploadProductImage(file, branchId);
    } catch (e: any) {
      toast.error(e.message ?? "فشل رفع الصورة");
      return null;
    } finally {
      setUploading(false);
    }
  };

  /** إغلاق التعديل بدون حفظ: نحمي الصورة القديمة ونحذف الجديدة غير المعتمدة. */
  const cancelEdit = async () => {
    const original = String(editOriginalImage ?? "");
    const current = String(editing?.image ?? "");
    setEditing(null);
    setPendingImageDeletes([]);
    setEditOriginalImage("");
    if (current && current !== original) {
      try { await removeStorageFile(PRODUCT_BUCKET, current); } catch { /* ignore */ }
    }
  };

  const flushPendingImageDeletes = async (keep: string) => {
    const targets = pendingImageDeletes.filter((x) => x && x !== keep);
    setPendingImageDeletes([]);
    for (const t of targets) {
      try { await removeStorageFile(PRODUCT_BUCKET, t); } catch { /* ignore */ }
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    // Writes go through guarded RPCs (Step 5): details, then prices (with a reason, logged in
    // price_audit_log), then quantity through the audited adjustment path.
    const newQty = Number(editing.quantity) || 0;
    const orig = rows.find((x) => x.id === editing.id);
    const priceChanged = !orig
      || Number(orig.cost_price || 0) !== (Number(editing.cost_price) || 0)
      || Number(orig.selling_price || 0) !== (Number(editing.selling_price) || 0)
      || Number(orig.market_price || 0) !== (Number(editing.market_price) || 0);
    if (priceChanged && editPriceReason.trim().length < 10) {
      return toast.error("اكتب سبب تعديل السعر (10 أحرف على الأقل)");
    }
    const { error } = await (supabase.rpc as any)("update_product_details", {
      p_id: editing.id,
      p_patch: {
        name: editing.name,
        low_stock_alert: Number(editing.low_stock_alert) || 5,
        image: editing.image ?? null,
        category_id: editing.category_id || null,
      },
    });
    if (error) return toast.error(error.message);
    if (priceChanged) {
      const { error: pErr } = await (supabase.rpc as any)("update_product_price_with_reason", {
        _product_id: editing.id,
        _selling_price: Number(editing.selling_price) || 0,
        _cost_price: Number(editing.cost_price) || 0,
        _market_price: Number(editing.market_price) || 0,
        _reason: editPriceReason.trim(),
      });
      if (pErr) return toast.error(pErr.message);
    }

    // Quantity goes through the audited adjustment path (creates stock_adjustment + reconciles batches)
    const { error: qErr } = await supabase.rpc("admin_set_product_quantity", {
      p_product_id: editing.id,
      p_actual_quantity: newQty,
      p_reason: "admin_manual_edit",
      p_notes: null,
    });
    if (qErr) return toast.error(qErr.message);

    await logAudit({
      userId: user!.id, userName: profile!.name, tenantId, branchId: editing.branch_id,
      action: "UPDATE", entity: "Product", entityId: editing.id,
      details: { name: editing.name, qty: editing.quantity },
    });
    await flushPendingImageDeletes(String(editing.image ?? ""));
    setEditOriginalImage("");
    toast.success("تم الحفظ");
    setEditing(null);
    setEditPriceReason("");
    load();
  };


  /** حذف منتج واحد من فرع معيّن */
  const deleteOne = async (r: Row) => {
    const { error } = await (supabase.rpc as any)("delete_products", { p_ids: [r.id] });
    if (error) return toast.error(error.message);
    await logAudit({ userId: user!.id, userName: profile!.name, tenantId, branchId: r.branch_id, action: "DELETE", entity: "Product", entityId: r.id, details: { name: r.name } });
    toast.success(`تم حذف ${r.name} من ${r.branch_name}`);
    setDeleteConfirm(null);
    load();
  };

  /** حذف جماعي للمنتجات المختارة */
  const deleteBulk = async () => {
    const ids = Array.from(selected);
    if (!ids.length) return;
    const { error } = await (supabase.rpc as any)("delete_products", { p_ids: ids });
    if (error) return toast.error(error.message);
    toast.success(`تم حذف ${ids.length} منتج`);
    setBulkDeleteOpen(false);
    load();
  };

  const [view, setView] = useState<any[] | null>(null); // what the column filters leave (Excel filters), for the exports
  /** تصدير المنتجات المعروضة (المفلترة) إلى Excel */
  const exportExcel = () => {
    const data = (view ?? filtered).map((r: any) => ({
      "الكود (SKU)": r.sku,
      "اسم المنتج": r.name,
      "الفرع": r.branch_name,
      "التصنيف": r.category_name,
      "الكمية": r.quantity,
      "الحد التنبيهي": r.low_stock_alert,
      "سعر الشراء": Number(r.cost_price) || 0,
      "سعر البيع": Number(r.selling_price) || 0,
      "سعر السوق": Number(r.market_price) || 0,
      "قيمة المخزون": (Number(r.quantity) || 0) * (Number(r.cost_price) || 0),
      "الحالة": r.quantity === 0 ? "نفد" : r.quantity <= r.low_stock_alert ? "منخفض" : "متوفر",
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "المخزون");
    const date = cairoTodayDay();
    XLSX.writeFile(wb, `inventory-${date}.xlsx`);
    toast.success(`تم تصدير ${data.length} منتج`);
  };

  /** الذهاب لطباعة باركود لفرع المنتج المختار (لو واحد بس) */
  const goPrintBarcodes = () => {
    if (selected.size === 0) {
      toast.error("اختر منتج واحد على الأقل");
      return;
    }
    const selectedRows = rows.filter((r) => selected.has(r.id));
    const branchIds = new Set(selectedRows.map((r) => r.branch_id));
    if (branchIds.size > 1) {
      toast.error("اختر منتجات من فرع واحد فقط لطباعة الباركود");
      return;
    }
    const branchId = Array.from(branchIds)[0];
    navigate(`/branch/${branchId}/inventory/barcodes`);
  };

  /** الذهاب لصفحة النقل بين الفروع */
  const goTransfers = () => {
    if (selected.size === 0) {
      // لو مفيش حاجة مختارة، روح لأي فرع نشط
      if (branches[0]) navigate(`/branch/${branches[0].id}/transfers`);
      else toast.error("لا توجد فروع");
      return;
    }
    const selectedRows = rows.filter((r) => selected.has(r.id));
    const branchId = selectedRows[0].branch_id;
    navigate(`/branch/${branchId}/transfers`);
  };

  const toggleRow = (id: string) => {
    const next = new Set(selected);
    next.has(id) ? next.delete(id) : next.add(id);
    setSelected(next);
  };
  const toggleAllVisible = () => {
    if (filtered.every((r) => selected.has(r.id))) {
      const next = new Set(selected);
      filtered.forEach((r) => next.delete(r.id));
      setSelected(next);
    } else {
      const next = new Set(selected);
      filtered.forEach((r) => next.add(r.id));
      setSelected(next);
    }
  };

  return (
    <ConditionalLayout variant="admin" embedded={embedded}>
      <PageHeader
        title="إدارة المنتجات لكل الفروع"
        subtitle={`${stats.total} منتج · ${stats.out} نافد · ${stats.low} منخفض · قيمة المخزون: ${formatEGP(stats.value)}`}
        actions={
          <div className="flex gap-2 flex-wrap">
            <Button variant="outline" onClick={goTransfers}><ArrowLeftRight className="w-4 h-4 ml-1" /> نقل بين الفروع</Button>
            <Button className="btn-gradient" onClick={() => setAdding(true)}><Plus className="w-4 h-4 ml-1" /> منتج جديد</Button>
          </div>
        }
      />

      <UnifiedDocumentFilters
        exports={{ excel: exportExcel }}
        title="مخزون كل الفروع" noun="صنف" shown={{ from: filtered.length ? 1 : 0, to: filtered.length, total: filtered.length }}
        value={af} onChange={setAf} onReset={() => setAf(EMPTY_DOCUMENT_FILTERS)} hasAnyFilter={hasAny(af)}
        searchLabel="بحث (الاسم، الكود، الماركة، الموديل، اللون)" searchPlaceholder="ابحث بالاسم أو الكود"
        statusOptions={[{ value: "ok", label: "متوفر" }, { value: "low", label: "منخفض" }, { value: "out", label: "نفد" }]}
        customField={(d, set) => (<>
          <UnifiedDocumentFilters.Field label="الفرع">
            <UnifiedDocumentFilters.Select value={d.fromBranch} options={branches.map((b: any) => ({ value: b.id, label: b.name }))} onChange={(v) => set({ fromBranch: v })} ariaLabel="الفرع" />
          </UnifiedDocumentFilters.Field>
          <UnifiedDocumentFilters.Field label="التصنيف">
            <UnifiedDocumentFilters.Select value={d.categoryId} options={cats.map((c: any) => ({ value: c.id, label: c.name }))} onChange={(v) => set({ categoryId: v })} ariaLabel="التصنيف" />
          </UnifiedDocumentFilters.Field>
        </>)} />
      <div className="flex gap-3 mb-4 flex-wrap">
        <HideZeroToggle checked={hideZero} onChange={setHideZero} label="استبعاد الكميات الصفر" />
      </div>

      {/* شريط العمليات الجماعية */}
      {selected.size > 0 && (
        <div className="mb-3 p-3 rounded-lg bg-primary/5 border border-primary/20 flex items-center justify-between flex-wrap gap-2">
          <span className="text-sm font-semibold">
            تم تحديد <span className="text-primary">{selected.size}</span> منتج
          </span>
          <div className="flex gap-2 flex-wrap">
            <Button size="sm" variant="outline" onClick={() => setBulkOpen(true)}>
              <Edit3 className="w-3.5 h-3.5 ml-1" /> تعديل جماعي
            </Button>
            <Button size="sm" variant="outline" onClick={goPrintBarcodes}>
              <Barcode className="w-3.5 h-3.5 ml-1" /> طباعة باركود
            </Button>
            <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => setBulkDeleteOpen(true)}>
              <Trash2 className="w-3.5 h-3.5 ml-1" /> حذف الكل
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>إلغاء التحديد</Button>
          </div>
        </div>
      )}

      <DataTable mobileCards loading={loading} rows={filtered} indexColumn onView={setView}
        columns={[
          {
            key: "select",
            width: "3rem",
            align: "center",
            header: (
              <Checkbox
                checked={filtered.length > 0 && filtered.every((r) => selected.has(r.id))}
                onCheckedChange={toggleAllVisible}
              />
            ) as any,
            render: (r: Row) => (
              <Checkbox checked={selected.has(r.id)} onCheckedChange={() => toggleRow(r.id)} onClick={(e) => e.stopPropagation()} />
            ),
          },
          { key: "image", header: "صورة", width: "4.5rem", align: "center", render: (r: Row) => (
            <div className="flex justify-center">
              {r.image
                ? <ClickableImagePreview src={r.image} alt={r.name} title={r.name} className="w-10 h-10 rounded object-cover" />
                : <div className="w-10 h-10 rounded bg-muted flex items-center justify-center"><ImageIcon className="w-4 h-4 text-muted-foreground" /></div>}
            </div>
          ) },
          { key: "name", header: "اسم الصنف", width: "26%", align: "right", render: (r: Row) => (
            <ProductCell
              name={r.name}
              attrs={r as any}
              sub={
                <span className="flex flex-wrap items-center gap-x-2">
                  <span className="font-mono">{r.sku}</span>
                  <span className="text-primary">{r.branch_name}</span>
                  {r.category_name && <span>· {r.category_name}</span>}
                </span>
              }
            />
          ) },
          { key: "quantity", header: "اجمالى الكمية", width: "6rem", align: "center", numeric: true, render: (r: Row) => <span className="font-bold">{r.quantity}</span> },
          { key: "category_name", header: "التصنيف", align: "center", render: (r: Row) => r.category_name ?? "—" },
          { key: "selling_price", header: "سعر البيع", align: "center", numeric: true, total: false, render: (r: Row) => <span className="text-success font-semibold tabular-nums">{formatEGP(r.selling_price)}</span> },
          { key: "avg_cost", header: "متوسط سعر الشراء", align: "center", numeric: true, total: false, render: (r: Row) => <span className="tabular-nums">{formatEGP(Number((r as any).avg_cost) > 0 ? (r as any).avg_cost : r.cost_price)}</span> },
          { key: "last_purchase_cost", header: "اخر سعر الشراء", align: "center", numeric: true, total: false, render: (r: Row) => <span className="tabular-nums">{(r as any).last_purchase_cost != null ? formatEGP((r as any).last_purchase_cost) : "—"}</span> },
          { key: "unit", header: "الوحدة", align: "center", render: (r: Row) => (Number((r as any).pack_size) > 1 ? `${(r as any).pack_name ?? "كرتونة"} (${(r as any).pack_size})` : "قطعة") },
          { key: "status", header: "الحالة", width: "6.5rem", align: "center", render: (r: Row) => {
            if (r.quantity === 0) return <span className="px-2 py-1 rounded text-xs bg-destructive/15 text-destructive whitespace-nowrap">🔴 نفد</span>;
            if (r.quantity <= r.low_stock_alert) return <span className="px-2 py-1 rounded text-xs bg-warning/15 text-warning whitespace-nowrap">🟡 منخفض</span>;
            return <span className="px-2 py-1 rounded text-xs bg-success/15 text-success whitespace-nowrap">🟢 متوفر</span>;
          }},
          { key: "actions", header: "الإجراءات", width: "12rem", align: "center", render: (r: Row) => (
            <div className="flex gap-1 justify-center">
              <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); setPriceEdit(r); }} title="تعديل السعر">
                <Tag className="w-3.5 h-3.5" />
              </Button>
              <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); setHistoryFor(r); }} title="تاريخ الأسعار">
                <History className="w-3.5 h-3.5" />
              </Button>
              <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); navigate(`/branch/${r.branch_id}/inventory/${r.id}/movements`); }} title="حركة المنتج">
                <Activity className="w-3.5 h-3.5" />
              </Button>
              <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); setPendingImageDeletes([]); setEditOriginalImage(String(r.image ?? "")); setEditing({ ...r }); }} title="تعديل المنتج">
                <Pencil className="w-3.5 h-3.5" />
              </Button>
              {/* 0298: owner only; clicks inside its dialog must not reach the row */}
              <span className="contents" onClick={(e) => e.stopPropagation()}><MergeProductButton icon sku={r.sku} name={r.name} onDone={() => load()} /></span>
              <Button size="sm" variant="outline" className="text-destructive hover:text-destructive hover:bg-destructive/10 border-destructive/30" onClick={(e) => { e.stopPropagation(); setDeleteConfirm(r); }}>
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            </div>
          )},
        ]}
      />


      {priceEdit && (
        <PriceEditDialog
          open={!!priceEdit}
          onOpenChange={(o) => !o && setPriceEdit(null)}
          product={priceEdit as any}
          onSaved={load}
        />
      )}

      <Dialog open={!!historyFor} onOpenChange={(o) => !o && setHistoryFor(null)}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader><DialogTitle>تاريخ أسعار: {historyFor?.name}</DialogTitle></DialogHeader>
          {historyFor && <ProductPriceHistory productId={historyFor.id} />}
        </DialogContent>
      </Dialog>

      {/* Edit dialog */}
      <Dialog open={!!editing} onOpenChange={(o) => { if (!o) cancelEdit(); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] p-0 flex flex-col overflow-hidden">
          <DialogHeader className="px-6 py-4 border-b shrink-0">
            <DialogTitle>تعديل: {editing?.name} <span className="text-sm text-muted-foreground mr-2">— {editing?.branch_name}</span></DialogTitle>
          </DialogHeader>
          {editing && (
            <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-4 grid grid-cols-2 gap-4 content-start">
              <div className="col-span-2">
                <ImageField
                  value={editing.image}
                  onChange={(v) => setEditing({ ...editing, image: v })}
                  folder={editing.branch_id}
                  label="صورة المنتج"
                  size="md"
                  deferDelete
                  onPendingDelete={(paths) => setPendingImageDeletes((prev) => [...prev, ...paths])}
                  hint="الحذف يتم فعلياً بعد الضغط على حفظ."
                />
              </div>
              <div className="col-span-2"><FieldTitle>الاسم</FieldTitle><Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} className="mt-1.5" /></div>
              <div className="col-span-2">
                <FieldTitle>التصنيف</FieldTitle>
                <Select value={editing.category_id || "none"} onValueChange={(v) => setEditing({ ...editing, category_id: v === "none" ? null : v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">— بدون —</SelectItem>
                    {cats.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div><FieldTitle>الكمية</FieldTitle><Input type="number" value={editing.quantity} onChange={(e) => setEditing({ ...editing, quantity: Number(e.target.value) })} className="mt-1.5" /></div>
              <div><FieldTitle>الحد التنبيهي</FieldTitle><Input type="number" value={editing.low_stock_alert} onChange={(e) => setEditing({ ...editing, low_stock_alert: Number(e.target.value) })} className="mt-1.5" /></div>
              <div><FieldTitle>سعر الشراء</FieldTitle><Input type="number" value={editing.cost_price} onChange={(e) => setEditing({ ...editing, cost_price: Number(e.target.value) })} className="mt-1.5" /></div>
              <div><FieldTitle>سعر البيع</FieldTitle><Input type="number" value={editing.selling_price} onChange={(e) => setEditing({ ...editing, selling_price: Number(e.target.value) })} className="mt-1.5" /></div>
              <div><FieldTitle>سعر السوق</FieldTitle><Input type="number" value={editing.market_price} onChange={(e) => setEditing({ ...editing, market_price: Number(e.target.value) })} className="mt-1.5" /></div>
              <div className="col-span-2">
                <Label>سبب تعديل السعر (مطلوب لو غيّرت أي سعر — 10 أحرف على الأقل)</Label>
                <Input value={editPriceReason} onChange={(e) => setEditPriceReason(e.target.value)} placeholder="مثال: تحديث أسعار المورد لشهر أكتوبر" className="mt-1.5" />
              </div>
            </div>
          )}
          <DialogFooter className="px-6 py-3 border-t shrink-0 bg-background/95 backdrop-blur sm:flex-row-reverse sm:justify-end">
            <Button variant="outline" onClick={cancelEdit}>إلغاء</Button>
            <Button className="btn-gradient" onClick={saveEdit}>حفظ</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete one confirm */}
      <AlertDialog open={!!deleteConfirm} onOpenChange={(o) => !o && setDeleteConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>حذف المنتج</AlertDialogTitle>
            <AlertDialogDescription>
              سيتم حذف <b>{deleteConfirm?.name}</b> من فرع <b>{deleteConfirm?.branch_name}</b> نهائياً.
              <br />هل أنت متأكد؟
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>إلغاء</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive hover:bg-destructive/90" onClick={() => deleteConfirm && deleteOne(deleteConfirm)}>حذف</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Bulk delete confirm */}
      <AlertDialog open={bulkDeleteOpen} onOpenChange={setBulkDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>حذف جماعي</AlertDialogTitle>
            <AlertDialogDescription>
              سيتم حذف <b>{selected.size}</b> منتج نهائياً من فروعهم. لا يمكن التراجع.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>إلغاء</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive hover:bg-destructive/90" onClick={deleteBulk}>حذف الكل</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Bulk edit dialog */}
      <BulkEditDialog
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        selectedIds={Array.from(selected)}
        cats={cats}
        onSaved={load}
      />

      {/* Add product dialog */}
      <AddProductDialog
        open={adding}
        onClose={() => setAdding(false)}
        branches={branches}
        cats={cats}
        onSaved={load}
      />
    </ConditionalLayout>
  );
}

/* ====================== Bulk Edit Dialog ====================== */
function BulkEditDialog({ open, onClose, selectedIds, cats, onSaved }: {
  open: boolean; onClose: () => void; selectedIds: string[];
  cats: { id: string; name: string }[]; onSaved: () => void;
}) {
  const [fields, setFields] = useState({
    use_category: false, category_id: "none",
    use_cost: false, cost_price: "",
    use_selling: false, selling_price: "",
    use_market: false, market_price: "",
    use_alert: false, low_stock_alert: "",
    use_qty_op: false, qty_op: "set" as "set" | "add" | "sub", qty_value: "",
    reason: "",
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) setFields({
      use_category: false, category_id: "none",
      use_cost: false, cost_price: "",
      use_selling: false, selling_price: "",
      use_market: false, market_price: "",
      use_alert: false, low_stock_alert: "",
      use_qty_op: false, qty_op: "set", qty_value: "", reason: "",
    });
  }, [open]);

  const apply = async () => {
    const update: any = {};
    if (fields.use_category) update.category_id = fields.category_id === "none" ? null : fields.category_id;
    if (fields.use_cost) update.cost_price = Number(fields.cost_price) || 0;
    if (fields.use_selling) update.selling_price = Number(fields.selling_price) || 0;
    if (fields.use_market) update.market_price = Number(fields.market_price) || 0;
    if (fields.use_alert) update.low_stock_alert = Number(fields.low_stock_alert) || 5;

    const pricesTouched = fields.use_cost || fields.use_selling || fields.use_market;
    if (pricesTouched && fields.reason.trim().length < 10) return toast.error("اكتب سبب تعديل السعر (10 أحرف على الأقل)");

    setSaving(true);

    // التحديثات العادية تنطبق دفعة واحدة — على السيرفر (للإدارة فقط، الأسعار بسبب يتسجل في سجل الأسعار)
    if (Object.keys(update).length > 0) {
      const { error } = await (supabase.rpc as any)("bulk_update_products", {
        p_ids: selectedIds, p_patch: update, p_reason: pricesTouched ? fields.reason.trim() : null,
      });
      if (error) { setSaving(false); return toast.error(error.message); }
    }

    // عمليات الكمية: محتاجة قراءة القيمة الحالية لو add/sub
    // عمليات الكمية: كل تعديل بيمر عبر admin_set_product_quantity (يخلق سجل تسوية + يصلّح الدفعات)
    if (fields.use_qty_op) {
      const value = Number(fields.qty_value) || 0;
      const { data: current } = await supabase.from("products").select("id, quantity").in("id", selectedIds);
      for (const p of current ?? []) {
        let newQty: number;
        if (fields.qty_op === "set") newQty = value;
        else if (fields.qty_op === "add") newQty = (p.quantity ?? 0) + value;
        else newQty = Math.max(0, (p.quantity ?? 0) - value);
        const { error } = await supabase.rpc("admin_set_product_quantity", {
          p_product_id: p.id,
          p_actual_quantity: newQty,
          p_reason: "admin_bulk_edit",
          p_notes: null,
        });
        if (error) { setSaving(false); return toast.error(error.message); }
      }
    }

    setSaving(false);
    toast.success(`تم تعديل ${selectedIds.length} منتج`);
    onClose();
    onSaved();
  };


  const anySelected = fields.use_category || fields.use_cost || fields.use_selling || fields.use_market || fields.use_alert || fields.use_qty_op;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl max-h-[90vh] p-0 flex flex-col overflow-hidden">
        <DialogHeader className="px-6 py-4 border-b shrink-0">
          <DialogTitle>تعديل جماعي ({selectedIds.length} منتج)</DialogTitle>
          <DialogDescription>اختر الحقول التي تريد تعديلها فقط. الباقي لن يتغير.</DialogDescription>
        </DialogHeader>
        <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-4 space-y-3">
          <div className="flex items-start gap-3 p-3 rounded-md border">
            <Checkbox checked={fields.use_category} onCheckedChange={(v) => setFields({ ...fields, use_category: !!v })} className="mt-2" />
            <div className="flex-1">
              <FieldTitle>التصنيف</FieldTitle>
              <Select disabled={!fields.use_category} value={fields.category_id} onValueChange={(v) => setFields({ ...fields, category_id: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">— بدون —</SelectItem>
                  {cats.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          {[
            { key: "cost", label: "سعر الشراء", useKey: "use_cost", valueKey: "cost_price" },
            { key: "selling", label: "سعر البيع", useKey: "use_selling", valueKey: "selling_price" },
            { key: "market", label: "سعر السوق", useKey: "use_market", valueKey: "market_price" },
            { key: "alert", label: "الحد التنبيهي", useKey: "use_alert", valueKey: "low_stock_alert" },
          ].map((row) => (
            <div key={row.key} className="flex items-start gap-3 p-3 rounded-md border">
              <Checkbox checked={(fields as any)[row.useKey]} onCheckedChange={(v) => setFields({ ...fields, [row.useKey]: !!v })} className="mt-2" />
              <div className="flex-1">
                <FieldTitle>{row.label}</FieldTitle>
                <Input type="number" disabled={!(fields as any)[row.useKey]} value={(fields as any)[row.valueKey]}
                  onChange={(e) => setFields({ ...fields, [row.valueKey]: e.target.value })} className="mt-1.5" />
              </div>
            </div>
          ))}

          {(fields.use_cost || fields.use_selling || fields.use_market) && (
            <div className="p-3 rounded-md border border-warning/40 bg-warning/5">
              <Label>سبب تعديل الأسعار (10 أحرف على الأقل — يتم تسجيل في سجل الأسعار)</Label>
              <Input value={fields.reason} onChange={(e) => setFields({ ...fields, reason: e.target.value })} placeholder="مثال: زيادة أسعار المورد" className="mt-1.5" />
            </div>
          )}

          <div className="flex items-start gap-3 p-3 rounded-md border">
            <Checkbox checked={fields.use_qty_op} onCheckedChange={(v) => setFields({ ...fields, use_qty_op: !!v })} className="mt-2" />
            <div className="flex-1">
              <Label>الكمية</Label>
              <div className="flex gap-2 mt-1.5">
                <Select disabled={!fields.use_qty_op} value={fields.qty_op} onValueChange={(v: any) => setFields({ ...fields, qty_op: v })}>
                  <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="set">تعيين إلى</SelectItem>
                    <SelectItem value="add">إضافة +</SelectItem>
                    <SelectItem value="sub">خصم −</SelectItem>
                  </SelectContent>
                </Select>
                <Input type="number" disabled={!fields.use_qty_op} value={fields.qty_value}
                  onChange={(e) => setFields({ ...fields, qty_value: e.target.value })} placeholder="القيمة" />
              </div>
            </div>
          </div>
        </div>
        <DialogFooter className="px-6 py-3 border-t shrink-0 bg-background/95 backdrop-blur sm:flex-row-reverse sm:justify-end">
          <Button variant="outline" onClick={onClose}>إلغاء</Button>
          <Button className="btn-gradient" onClick={apply} disabled={saving || !anySelected}>
            {saving && <Loader2 className="w-4 h-4 animate-spin ml-1" />}
            تطبيق
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ====================== Add Product Dialog (نفس القديم) ====================== */
function AddProductDialog({ open, onClose, branches, cats, onSaved }: {
  open: boolean; onClose: () => void;
  branches: { id: string; name: string }[];
  cats: { id: string; name: string }[];
  onSaved: () => void;
}) {
  const { user, profile, tenantId } = useAuth();
  const [defaultLowStock, setDefaultLowStock] = useState<number>(5);
  const [form, setForm] = useState({
    name: "", category_id: "", branch_ids: [] as string[],
    cost_price: "", selling_price: "", market_price: "",
    low_stock_alert: "5", quantity: "0", image: "", initial_stock_date: cairoToday(),
  });
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    supabase.from("settings").select("value").eq("key", "inventory").maybeSingle().then(({ data }) => {
      const v = Number((data?.value as any)?.default_low_stock_alert);
      if (Number.isFinite(v) && v >= 0) setDefaultLowStock(v);
    });
  }, []);
  useEffect(() => { if (!open) setForm({ name: "", category_id: "", branch_ids: [], cost_price: "", selling_price: "", market_price: "", low_stock_alert: String(defaultLowStock), quantity: "0", image: "", initial_stock_date: cairoToday() }); }, [open, defaultLowStock]);
  useEffect(() => { if (open) setForm((f) => ({ ...f, low_stock_alert: String(defaultLowStock) })); }, [open, defaultLowStock]);

  const toggleBranch = (id: string) => {
    setForm((f) => ({ ...f, branch_ids: f.branch_ids.includes(id) ? f.branch_ids.filter((x) => x !== id) : [...f.branch_ids, id] }));
  };
  const allBranches = () => setForm((f) => ({ ...f, branch_ids: branches.map((b) => b.id) }));

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const path = await uploadProductImage(file, "shared");
      setForm((f) => ({ ...f, image: path }));
    } catch (e: any) {
      toast.error(e.message ?? "فشل رفع الصورة");
    } finally {
      setUploading(false);
    }
  };

  const submit = async () => {
    if (!form.name) return toast.error("اسم المنتج مطلوب");
    if (!form.branch_ids.length) return toast.error("اختر فرعاً واحداً على الأقل");
    setSaving(true);
    let sharedSku = "";
    for (let i = 0; i < 10; i++) {
      const { data: skuRes } = await supabase.rpc("next_sku");
      const candidate = skuRes as string;
      if (!candidate) continue;
      const { data: clash } = await supabase
        .from("products").select("id").eq("tenant_id", tenantId!).eq("sku", candidate).limit(1).maybeSingle();
      if (!clash) { sharedSku = candidate; break; }
    }
    if (!sharedSku) { setSaving(false); return toast.error("تعذّر توليد كود منتج فريد، حاول مرة أخرى"); }

    if (form.initial_stock_date > cairoToday()) { setSaving(false); return toast.error("تاريخ الكمية الأولية لا يمكن أن يكون في المستقبل"); }
    let ok = 0;
    for (const branchId of form.branch_ids) {
      const { data, error } = await supabase.rpc("create_product_with_opening_stock", {
        p_product: {
          name: form.name, sku: sharedSku, category_id: form.category_id || null,
          cost_price: Number(form.cost_price) || 0, selling_price: Number(form.selling_price) || 0,
          market_price: Number(form.market_price) || 0, low_stock_alert: parseInt(form.low_stock_alert) || defaultLowStock,
          quantity: parseInt(form.quantity) || 0, image: form.image || null, branch_id: branchId,
        },
        p_initial_stock_date: `${form.initial_stock_date}T12:00:00+03:00`,
      });
      const productId = (data as { product_id?: string } | null)?.product_id;
      if (!error && productId) {
        ok++;
        await logAudit({ userId: user!.id, userName: profile!.name, tenantId, branchId, action: "CREATE", entity: "Product", entityId: productId, details: { name: form.name } });
      } else if (error) {
        toast.error(`تعذّرت الإضافة في أحد الفروع: ${error.message}`);
      }
    }
    setSaving(false);
    if (ok === 0) return;
    toast.success(`تمت إضافة المنتج في ${ok} فرع`);
    onClose();
    onSaved();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] p-0 flex flex-col overflow-hidden">
        <DialogHeader className="px-6 py-4 border-b shrink-0"><DialogTitle>إضافة منتج جديد لعدة فروع</DialogTitle></DialogHeader>
        <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-4 grid grid-cols-2 gap-4 content-start">
          <div className="col-span-2">
            <ImageField
              value={form.image || null}
              onChange={(v) => setForm((f) => ({ ...f, image: v ?? "" }))}
              folder="shared"
              label="صورة المنتج"
              size="md"
            />
          </div>
          <div className="col-span-2"><FieldTitle required>اسم المنتج</FieldTitle><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="mt-1.5" /></div>
          <div className="col-span-2">
            <FieldTitle>التصنيف</FieldTitle>
            <Select value={form.category_id || "none"} onValueChange={(v) => setForm({ ...form, category_id: v === "none" ? "" : v })}>
              <SelectTrigger><SelectValue placeholder="بدون" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">— بدون —</SelectItem>
                {cats.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="col-span-2">
            <div className="flex items-center justify-between">
              <Label>الفروع المستهدفة *</Label>
              <Button variant="ghost" size="sm" onClick={allBranches}>تحديد الكل</Button>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {branches.map((b) => (
                <button key={b.id} type="button" onClick={() => toggleBranch(b.id)}
                  className={`px-3 py-1.5 rounded-md text-sm border transition ${form.branch_ids.includes(b.id) ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:bg-muted"}`}>
                  {b.name}
                </button>
              ))}
            </div>
          </div>
          <div><FieldTitle>سعر الشراء</FieldTitle><Input type="number" value={form.cost_price} onChange={(e) => setForm({ ...form, cost_price: e.target.value })} className="mt-1.5" /></div>
          <div><FieldTitle>سعر البيع</FieldTitle><Input type="number" value={form.selling_price} onChange={(e) => setForm({ ...form, selling_price: e.target.value })} className="mt-1.5" /></div>
          <div><FieldTitle>سعر السوق</FieldTitle><Input type="number" value={form.market_price} onChange={(e) => setForm({ ...form, market_price: e.target.value })} className="mt-1.5" /></div>
          <div><FieldTitle>الكمية لكل فرع</FieldTitle><Input type="number" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} className="mt-1.5" /></div>
          <div><FieldTitle>تاريخ الكمية الأولية</FieldTitle><Input type="date" max={cairoToday()} value={form.initial_stock_date} onChange={(e) => setForm({ ...form, initial_stock_date: e.target.value })} className="mt-1.5" /></div>
          <div className="col-span-2"><FieldTitle>الحد التنبيهي</FieldTitle><Input type="number" value={form.low_stock_alert} onChange={(e) => setForm({ ...form, low_stock_alert: e.target.value })} className="mt-1.5" /></div>
        </div>
        <DialogFooter className="px-6 py-3 border-t shrink-0 bg-background/95 backdrop-blur sm:flex-row-reverse sm:justify-end">
          <Button variant="outline" onClick={onClose}>إلغاء</Button>
          <Button className="btn-gradient" onClick={submit} disabled={saving}>
            {saving && <Loader2 className="w-4 h-4 animate-spin ml-1" />}
            إضافة
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
