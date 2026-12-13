/**
 * 0326: «بيانات المشتري في منظومة الضرائب» on a customer's file. A company (B) with its 9-digit tax number gets
 * e-invoices (when the company issues them); a person (P) gets receipts, with the national id needed from the amount set
 * in the issuing settings; F = a foreigner. Saved through eta_buyer_save (eta_issue.update).
 */
import { FieldTitle } from "@/components/forms/Field";
import { useEffect, useState } from "react";
import { useFormGuard } from "@/hooks/useUnsavedChanges";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { rpcErrorText } from "@/lib/rpcError";

const TYPE_LABEL: Record<string, string> = { B: "شركة (لها رقم تسجيل ضريبي)", P: "شخص مصري", F: "أجنبي" };

export function buyerIdHint(type: string) {
  return type === "B" ? "رقم التسجيل الضريبي (9 أرقام)" : type === "P" ? "الرقم القومي (14 رقماً)" : "رقم جواز السفر";
}

const EMPTY = { buyer_type: "", buyer_id: "", buyer_name: "", governate: "", region_city: "", street: "", building_number: "" };

export function EtaBuyerCard({ contactId, canEdit, compact }: { contactId: string; canEdit: boolean; compact?: boolean }) {
  const [row, setRow] = useState<any | null | undefined>(undefined);
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState<any>(EMPTY);
  const load = () => (supabase.rpc as any)("eta_buyer_get", { p_contact: contactId }).then((r: any) => {
    if (r.error) { setRow(null); return; }
    const d = r.data ?? null;
    setRow(d);
    setF(d ? { ...EMPTY, ...Object.fromEntries(Object.keys(EMPTY).map((k) => [k, d[k] ?? ""])) } : EMPTY);
  });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [contactId]);
  // owner 2026-12-05: leaving while editing with changes not saved asks first
  useFormGuard(f, edit);
  if (row === undefined) return null;
  const set = (k: string, v: string) => setF((x: any) => ({ ...x, [k]: v }));
  const save = async () => {
    const { error } = await (supabase.rpc as any)("eta_buyer_save", { p_contact: contactId, p: f });
    if (error) { toast.error(rpcErrorText(error)); return; }
    toast.success("حُفظت بيانات المشتري"); setEdit(false); load();
  };
  return (
    // compact (contact file footer, owner 2026-12-13): one short line; the form opens full width under it
    <div className={compact ? `space-y-2 ${edit ? "basis-full text-sm" : ""}` : "card-elevated p-3 text-sm space-y-2"} data-testid="eta-buyer-card">
      <div className={compact ? "flex items-center gap-2" : "flex items-center justify-between gap-2"}>
        <div>
          <span className="font-semibold">{compact ? "🧾 منظومة الضرائب: " : "بيانات المشتري في منظومة الضرائب: "}</span>
          {row
            ? <span>{TYPE_LABEL[row.buyer_type] ?? row.buyer_type}{row.buyer_id ? ` — ${row.buyer_id}` : ""}</span>
            : <span className="text-muted-foreground">{compact ? "غير مسجّلة" : "غير مسجلة (يُرفع كمستهلك بلا بيانات)"}</span>}
        </div>
        {canEdit && !edit && <Button size="sm" variant={compact ? "link" : "outline"} className={compact ? "h-auto p-0 text-xs" : ""} onClick={() => setEdit(true)}>{row ? "تعديل" : "إضافة"}</Button>}
      </div>
      {edit && (
        <div className="grid gap-2 md:grid-cols-4">
          <div><FieldTitle>النوع</FieldTitle>
            <select className="w-full h-10 rounded-md border px-2 bg-background" value={f.buyer_type} onChange={(e) => set("buyer_type", e.target.value)} aria-label="نوع المشتري">
              <option value="">— بدون —</option>
              {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></div>
          {f.buyer_type && <div><FieldTitle>{buyerIdHint(f.buyer_type)}</FieldTitle><Input value={f.buyer_id} onChange={(e) => set("buyer_id", e.target.value)} inputMode="numeric" dir="ltr" /></div>}
          {f.buyer_type && <div className="md:col-span-2"><FieldTitle>الاسم كما في المنظومة (اختياري)</FieldTitle><Input value={f.buyer_name} onChange={(e) => set("buyer_name", e.target.value)} /></div>}
          {f.buyer_type === "B" && <>
            <div><FieldTitle>المحافظة</FieldTitle><Input value={f.governate} onChange={(e) => set("governate", e.target.value)} /></div>
            <div><FieldTitle>المدينة</FieldTitle><Input value={f.region_city} onChange={(e) => set("region_city", e.target.value)} /></div>
            <div><FieldTitle>الشارع</FieldTitle><Input value={f.street} onChange={(e) => set("street", e.target.value)} /></div>
            <div><FieldTitle>رقم المبنى</FieldTitle><Input value={f.building_number} onChange={(e) => set("building_number", e.target.value)} /></div>
          </>}
          <div className="md:col-span-4 flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setEdit(false)}>إلغاء</Button>
            <Button size="sm" onClick={save}>حفظ</Button>
          </div>
        </div>
      )}
    </div>
  );
}
