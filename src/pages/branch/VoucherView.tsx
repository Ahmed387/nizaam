import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { BranchLayout } from "@/components/layout/Layouts";
import { VoucherViewDialog } from "@/components/VoucherViewDialog";
import { VoucherDialog } from "@/components/VoucherDialog";
import { supabase } from "@/integrations/supabase/client";
import { voucherEditRoute } from "@/lib/voucherEditRoute";
import { toast } from "sonner";

/** A voucher on its own address, so «فتح الكل» can open receipt / payment vouchers as tabs. */
export default function VoucherView() {
  const { id: branchId, voucherId } = useParams<{ id: string; voucherId: string }>();
  const nav = useNavigate();
  const [v, setV] = useState<any>(null);
  const [missing, setMissing] = useState(false);
  const [edit, setEdit] = useState<{ v: any; focus: boolean } | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    supabase.from("vouchers" as any).select("*, voucher_categories(name, system_key)").eq("id", voucherId!).maybeSingle()
      .then(({ data }) => { if (!alive) return; if (data) setV(data); else setMissing(true); });
    return () => { alive = false; };
  }, [voucherId, tick]);

  const back = () => nav(`/branch/${branchId}/invoices?tab=${v?.type === "payment" ? "expense" : "income"}`);

  return (
    <BranchLayout>
      {missing && <div className="p-8 text-center text-muted-foreground">السند غير موجود أو غير مسموح لك تراه</div>}
      {!v && !missing && <div className="p-8 text-center text-muted-foreground">جاري التحميل...</div>}
      {v && !edit && (
        <VoucherViewDialog voucher={v} open onOpenChange={(o) => { if (!o) back(); }} categoryName={v.voucher_categories?.name}
          onEdit={(x, focus) => voucherEditRoute(x as any).then((r) => {
            if (r.kind === "manual") setEdit({ v: x, focus: !!focus });
            else if (r.kind === "source") { toast.info(r.message); nav(r.path); }
            else toast.error(r.message);
          })} /* 0323: the dialog shows it by «تعديل السندات»; 2026-12-05: a document's voucher opens the document */ />
      )}
      {edit && (
        <VoucherDialog open onOpenChange={(o) => { if (!o) setEdit(null); }} branchId={edit.v.branch_id}
          type={edit.v.type} editingVoucher={edit.v} focusDate={edit.focus} onSuccess={() => { setEdit(null); setTick((t) => t + 1); }} />
      )}
    </BranchLayout>
  );
}
