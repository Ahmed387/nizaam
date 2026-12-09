import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { DataTable } from "@/components/DataTable";
import { formatEGP, formatDate } from "@/lib/format";
import { fetchEmployeeShiftShortages, type ShiftShortage } from "@/lib/shiftClosingDiff";

/**
 * «عجز في الورديات» (0342, owner 2026-12-09): only the shortages the OWNER put on this employee
 * (opening or closing of a shift). A shortage the owner put on the company never shows here.
 */
export function EmployeeShiftShortages({ employeeId }: { employeeId: string }) {
  const [rows, setRows] = useState<ShiftShortage[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    setLoading(true);
    fetchEmployeeShiftShortages(employeeId).then(setRows).catch((e) => toast.error(e.message)).finally(() => setLoading(false));
  }, [employeeId]);
  const total = rows.reduce((s, r) => s + r.amount, 0);
  return (
    <div className="space-y-2" data-testid="emp-shift-shortages">
      <div className="text-xs text-muted-foreground">
        يظهر هنا فقط العجز الذي قرر المالك تحميله على الموظف. الإجمالي: <b className="tabular-nums text-destructive">{formatEGP(total)}</b>
      </div>
      <DataTable
        rows={rows}
        loading={loading}
        empty="لا يوجد عجز مسجل عليه في الورديات"
        columns={[
          { key: "shift_day", header: "يوم الوردية", render: (r: ShiftShortage) => formatDate(r.shift_day) },
          { key: "branch_name", header: "الفرع" },
          { key: "moment", header: "متى", render: (r: ShiftShortage) => (r.moment === "closing" ? "عند قفل الوردية" : "عند فتح الوردية") },
          { key: "amount", header: "العجز", render: (r: ShiftShortage) => <b className="text-destructive tabular-nums">{formatEGP(r.amount)}</b> },
          { key: "kind", header: "قرار المالك", render: (r: ShiftShortage) => (r.kind === "advance"
              ? `سلفة تُخصم ${formatEGP(r.monthly ?? r.amount)} شهرياً` : `جزاء من مرتب ${r.month ?? "—"}`) },
          { key: "note", header: "ملاحظة", render: (r: ShiftShortage) => r.note ?? "—" },
          { key: "shift", header: "الوردية", render: (r: ShiftShortage) => <Link className="text-primary underline" to="/admin/shifts">سجل الورديات</Link> },
        ]}
      />
    </div>
  );
}
