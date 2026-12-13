import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Ban, Tags } from "lucide-react";
import { EffectBox, EffectLine, FormShell, ShellField } from "@/components/forms/FormShell";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { VoucherDialog } from "@/components/VoucherDialog";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { fetchVoucherCategories, type Voucher, type VoucherCategory, type VoucherType } from "@/lib/vouchers";
import { formatEGP } from "@/lib/format";
import { cancelEffectLines, type CancelPreview } from "@/lib/voucherCancel";
import { canEditDoc } from "@/lib/docEditAccess";
import { choiceMode } from "@/lib/ownerChoice";
import { submitDocumentEdit, submitMessage } from "@/lib/documentEdit";
import { VesselCountEditByNumber } from "@/components/treasury/VesselCountEditDialog";
import { countNumberOfVoucher } from "@/lib/vesselCount";
import { voucherEditRoute } from "@/lib/voucherEditRoute";
import { findHawalaOfVoucher, type HawalaOfVoucher } from "@/lib/hawalaOfVoucher";
import { HawalaCancelDialog } from "@/components/treasury/HawalaCancelDialog";

/**
 * The voucher actions «تعديل / تغيير التصنيف / إلغاء» with their dialogs — ONE place for the receipt / payment tabs and
 * the till's «حركة الخزنة» (owner 2026-11-28 «نفس الإجراءات الموجودة فى سندات القبض وسندات الصرف»), with the SAME rules:
 * 0323 (owner 2026-12-04 «طالما عطيته الصلاحيات من الصفحة يبقي يقدر يشوف»): every item follows the person's own
 * permission IN THE VOUCHER'S BRANCH (`canInBranch`), never a role:
 * تعديل = active + «تعديل السندات» (مباشرة أو بموافقتك); تغيير التصنيف = active manual voucher with no customer / supplier
 * (0191) + «تغيير تصنيف السند» (مباشرة أو بموافقتك); إلغاء = active + «…vouchers.delete» on a manual voucher
 * (admins: any). The server decides again (`request_document_edit`, `cancel_voucher`).
 */
type V = Pick<Voucher, "id" | "type" | "status" | "branch_id"> & { source?: string | null; source_type?: string | null; party_id?: string | null; voucher_number?: string | null; amount?: number | string | null; category_id?: string | null };

export function useVoucherActions(onDone: () => void) {
  const { isAdmin, isOwner, canInBranch } = useAuth();
  const [editTarget, setEditTarget] = useState<Voucher | null>(null);
  const [editFocusDate, setEditFocusDate] = useState(false);
  // 0328 (owner 2026-12-05): a count's voucher is edited through its count, in the count's own form
  const [countEdit, setCountEdit] = useState<{ branchId: string; number: string } | null>(null);
  const [catTarget, setCatTarget] = useState<V | null>(null);
  const [catNew, setCatNew] = useState("");
  const [catReason, setCatReason] = useState("");
  const [catBusy, setCatBusy] = useState(false);
  const [catList, setCatList] = useState<VoucherCategory[]>([]);
  const [cancelTarget, setCancelTarget] = useState<V | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  // 0313 (owner 2026-12-03): before «تأكيد الإلغاء» the owner sees what the cancel does, and answers about the fee
  const [preview, setPreview] = useState<CancelPreview | null>(null);
  const [keepFee, setKeepFee] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  // owner 2026-12-13 (أ): a voucher of a «حوالة بين حسابين» opens «إلغاء الحوالة» (both vouchers) instead of its own cancel
  const [hawala, setHawala] = useState<HawalaOfVoucher | null>(null);
  useEffect(() => {
    setPreview(null); setKeepFee(false);
    if (!cancelTarget) return;
    (supabase.rpc as any)("voucher_cancel_preview", { p_voucher_id: cancelTarget.id })
      .then(({ data }: any) => setPreview(data ?? null), () => setPreview(null));
  }, [cancelTarget]);

  useEffect(() => {
    if (!catTarget) return;
    setCatNew(""); setCatReason("");
    fetchVoucherCategories(catTarget.type as VoucherType).then(setCatList).catch(() => setCatList([]));
  }, [catTarget]);

  const canEdit = (v: V) => v.status === "active" && canEditDoc(canInBranch, "voucher", v.branch_id);
  const categoryMode = (v: V) => choiceMode("voucher_category", (k) => canInBranch(k, v.branch_id));
  const canCategory = (v: V) => v.status === "active" && v.source === "manual" && !v.party_id && (isOwner || categoryMode(v) !== "off");
  const canCancel = (v: V) => v.status === "active" && ((v as any).payment_method === "hawala"
    ? (isOwner || canInBranch("contact_transfer.create", v.branch_id))
    : (isAdmin || (canInBranch(`${v.type === "receipt" ? "receipt_vouchers" : "payment_vouchers"}.delete`, v.branch_id) && v.source === "manual")));

  const doChangeCategory = async () => {
    if (!catTarget || !catNew) return;
    setCatBusy(true);
    try {
      // 0323: the one door — the owner / «مباشرة» apply now, «ينتظر موافقتك» becomes a request
      const label = `سند ${catTarget.voucher_number ?? ""}`.trim();
      const res = await submitDocumentEdit({
        entity: "voucher", entityId: catTarget.id, label,
        payload: { rpc: "change_voucher_category", args: { p_voucher: catTarget.id, p_category: catNew, p_reason: catReason.trim() || null } },
        reason: catReason.trim() || null,
      });
      if (res.mode === "requested") toast.success(submitMessage(res, `تغيير تصنيف ${label}`));
      else {
        const data = res.result ?? {};
        toast.success(`تم تغيير تصنيف ${data?.voucher ?? ""} من «${data?.from ?? "—"}» إلى «${data?.to ?? ""}»${data?.entry ? " — وسُجّل قيد إعادة التبويب" : ""}`);
      }
      setCatTarget(null);
      onDone();
    } catch (e: any) { toast.error(e?.message ?? "تعذر تغيير التصنيف"); } finally { setCatBusy(false); }
  };
  const confirmCancel = async () => {
    if (!cancelTarget) return;
    if (!cancelReason.trim()) return toast.error("اكتب سبب الإلغاء");
    setCancelBusy(true);
    const { error } = await (supabase.rpc as any)("cancel_voucher_ex", { p_voucher_id: cancelTarget.id, p_reason: cancelReason.trim(), p_keep_fee: keepFee });
    setCancelBusy(false);
    if (error) return toast.error(error.message);
    toast.success(preview?.fee ? (keepFee ? "تم إلغاء السند — والعمولة باقية مصروفًا" : "تم إلغاء السند وعمولته") : "تم إلغاء السند");
    setCancelTarget(null);
    setCancelReason("");
    onDone();
  };

  const dialogs = (
    <>
      {hawala && <HawalaCancelDialog hawala={hawala} onClose={() => setHawala(null)} onDone={onDone} />}
      {countEdit && <VesselCountEditByNumber branchId={countEdit.branchId} number={countEdit.number} onClose={() => setCountEdit(null)} onDone={onDone} />}
      {editTarget && (
        <VoucherDialog
          open={!!editTarget}
          onOpenChange={(o) => { if (!o) { setEditTarget(null); setEditFocusDate(false); } }}
          branchId={editTarget.branch_id}
          type={editTarget.type}
          editingVoucher={editTarget}
          focusDate={editFocusDate}
          onSuccess={onDone}
        />
      )}
      {catTarget && (
        <FormShell open onOpenChange={(o) => !o && setCatTarget(null)} busy={catBusy} testId="voucher-category" icon={<Tags className="h-5 w-5" />}
          title={`تغيير تصنيف السند ${catTarget.voucher_number ?? ""}`}
          description="المبلغ والتاريخ والخزينة لا يتغيرون. لو التصنيف الجديد على حساب مختلف، يُسجَّل قيد إعادة تبويب بتاريخ السند، ويتغير ربح شهر السند."
          chips={[{ label: "التصنيف الحالي", value: catList.find((c) => c.id === catTarget.category_id)?.name ?? "—" }, { label: "المبلغ", value: formatEGP(Number(catTarget.amount ?? 0)) }]}
          primaryLabel="تغيير التصنيف" onPrimary={doChangeCategory} problem={catNew ? null : "اختر التصنيف الجديد"} showProblem={false} primaryTestId="voucher-category-save"
          review={{ rows: [{ label: "السند", value: `${catTarget.voucher_number ?? ""} — ${(catTarget as any).party_name ?? (catTarget as any).description ?? ""}` }, { label: "التصنيف الجديد", value: catList.find((c) => c.id === catNew)?.name ?? "" }, { label: "السبب", value: catReason.trim() }] }}>
          <ShellField label="التصنيف الجديد" required>
            <Select value={catNew} onValueChange={setCatNew}>
              <SelectTrigger className="h-11"><SelectValue placeholder="اختر التصنيف" /></SelectTrigger>
              <SelectContent>
                {catList.filter((c) => (c as any).is_active !== false && c.id !== catTarget.category_id).map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </ShellField>
          {catNew && (
            <EffectBox>
              <EffectLine label="التصنيف" before={catList.find((c) => c.id === catTarget.category_id)?.name ?? "—"} after={catList.find((c) => c.id === catNew)?.name ?? "—"} />
            </EffectBox>
          )}
          <ShellField label="السبب" hint="اختياري"><Textarea value={catReason} onChange={(e) => setCatReason(e.target.value)} rows={2} /></ShellField>
        </FormShell>
      )}
      {cancelTarget && (
        <FormShell open onOpenChange={(o) => !o && setCancelTarget(null)} busy={cancelBusy} testId="voucher-cancel" tone="warning" icon={<Ban className="h-5 w-5" />}
          title={`إلغاء السند ${cancelTarget.voucher_number ?? ""}`} subtitle={formatEGP(Number(cancelTarget.amount ?? 0))}
          description="إلغاء السند ليس حذفًا: يبقى ظاهرًا بحالة «ملغي» مع السبب واسم من ألغاه، وأثره على الخزينة يعود على يوم السند نفسه. لو السند دفعة على فاتورة أو قسط، تُلغى الدفعة معه وتعود الفاتورة مفتوحة بهذا المبلغ؛ ولو سند رد أموال فاتورة ملغاة، تعود الأموال تحت حساب العميل."
          primaryLabel="تأكيد الإلغاء" onPrimary={confirmCancel} problem={cancelReason.trim() ? null : "اكتب سبب الإلغاء"} showProblem={false} primaryTestId="voucher-cancel-save"
          backLabel="تراجع" review={{ rows: [{ label: "السند", value: `${cancelTarget.voucher_number ?? ""}${(cancelTarget as any).party_name ? ` — ${(cancelTarget as any).party_name}` : ""}` }, { label: "سبب الإلغاء", value: cancelReason.trim() }],
            amount: Number(cancelTarget.amount ?? 0), effects: preview ? cancelEffectLines(preview).map((l: any) => (typeof l === "string" ? { label: l } : { label: String(l.label ?? l.text ?? ""), before: l.before, after: l.after })) : [] }}>
          {preview && (cancelEffectLines(preview).length > 0 || preview.fee) && (
            <section aria-label="أثر الإلغاء" data-testid="cancel-effect" className="rounded-lg border p-3 text-sm space-y-1">
              <div className="font-bold">بعد الإلغاء:</div>
              {cancelEffectLines(preview).map((l) => (
                <div key={l.label} className="flex justify-between gap-3">
                  <span>{l.label}</span>
                  <span className="tabular-nums">{formatEGP(l.before)} ← <b>{formatEGP(l.after)}</b></span>
                </div>
              ))}
              {preview.fee && (
                <div className="pt-2 border-t mt-2 space-y-1" role="radiogroup" aria-label="عمولة السند">
                  <div>على هذا السند عمولة <b>{formatEGP(Number(preview.fee.amount))}</b> ({preview.fee.voucher_number}). هل خصمها البنك فعلًا؟</div>
                  <label className="flex items-center gap-2"><input type="radio" name="fee" checked={!keepFee} onChange={() => setKeepFee(false)} /> لا — تُلغى مع السند</label>
                  <label className="flex items-center gap-2"><input type="radio" name="fee" checked={keepFee} onChange={() => setKeepFee(true)} /> نعم، خصمها — تبقى مصروفًا</label>
                </div>
              )}
            </section>
          )}
          <ShellField label="سبب الإلغاء" required>
            <CancelReasonChips value={cancelReason} onChange={setCancelReason} />
            <Textarea value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} rows={3} className="mt-1.5" />
          </ShellField>
          {cancelTarget.source === "system" && cancelTarget.source_type !== "treasury" && (
            <p className="text-sm text-warning">السند مرتبط بـ {cancelTarget.source_type}. لإلغائه يجب إلغاء المصدر أولاً.</p>
          )}
        </FormShell>
      )}
    </>
  );

  return {
    canEdit, canCategory, canCancel,
    openEdit: (v: Voucher, focusDate = false) => {
      const vc = countNumberOfVoucher(v as any);
      if (vc) {
        if (!isOwner) return toast.error("سند تسوية الوعاء يتعدّل من التسوية نفسها — لصاحب الشركة فقط");
        setCountEdit({ branchId: v.branch_id, number: vc });
        return;
      }
      // owner 2026-12-05: «تعديل السند» opens what made the voucher (src/lib/voucherEditRoute.ts)
      voucherEditRoute(v as any).then((r) => {
        if (r.kind === "manual") { setEditFocusDate(focusDate); setEditTarget(v); return; }
        if (r.kind === "source") { toast.info(r.message); window.location.assign(r.path); return; }
        toast.error(r.message);
      });
      return;
    },
    openCategory: (v: V) => setCatTarget(v),
    openCancel: async (v: V) => {
      const h = await findHawalaOfVoucher(v.id);
      if (h) {
        if (!(isOwner || canInBranch("contact_transfer.create", h.branchId))) return toast.error("هذا السند جزء من حوالة بين حسابين — إلغاؤها لمن معه صلاحية الحوالات");
        setHawala(h);
        return;
      }
      setCancelReason(""); setCancelTarget(v);
    },
    dialogs,
  };
}

/** a till row's voucher, read in full when one of its actions is chosen (the till table keeps only a few voucher fields) */
export async function fetchVoucher(id: string): Promise<Voucher | null> {
  const { data, error } = await supabase.from("vouchers" as any).select("*").eq("id", id).maybeSingle();
  if (error) { toast.error(error.message); return null; }
  return (data as any) ?? null;
}
