import { useEffect, useState } from "react";
import { rpcErrorText } from "@/lib/rpcError";
import { fetchVesselCountBoard, type VesselCountBoard, type VesselCountRow } from "@/lib/vesselCount";
import { VesselCountForm } from "@/components/treasury/VesselCounts";
import { toast } from "sonner";

/**
 * «تعديل» تسوية الوعاء opened from the count's voucher (PV / RV whose reference is VC…): the SAME window as creating a count
 * (owner «طبق» 2026-12-09) — `VesselCountForm` with the saved count filled in.
 */
export function VesselCountEditByNumber({ branchId, number, onClose, onDone }: { branchId: string; number: string | null; onClose: () => void; onDone?: () => void }) {
  const [row, setRow] = useState<VesselCountRow | null>(null);
  const [board, setBoard] = useState<VesselCountBoard | null>(null);
  useEffect(() => {
    if (!number) { setRow(null); return; }
    fetchVesselCountBoard(branchId).then((b) => {
      const r = b.counts.find((c) => c.number === number) ?? null;
      if (!r) { toast.error(`التسوية ${number} غير موجودة في هذا الفرع`); onClose(); return; }
      if (r.status !== "applied" && r.status !== "pending") { toast.error(`التسوية ${number} ${r.status === "cancelled" ? "ملغية" : "مرفوضة"} — لا يمكن تعديلها`); onClose(); return; }
      setBoard(b); setRow(r);
    }).catch((e) => { toast.error(rpcErrorText(e, "تعديل التسوية")); onClose(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId, number]);
  return <VesselCountForm open={!!row} onOpenChange={(o) => { if (!o) { setRow(null); onClose(); } }} branchId={branchId} board={board} edit={row} onDone={onDone} />;
}
