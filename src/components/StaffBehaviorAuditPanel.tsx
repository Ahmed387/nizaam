import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/DataTable";
import { EmployeeLink } from "@/components/employees/EmployeeLink";
import { supabase } from "@/integrations/supabase/client";
import { checkedText } from "@/lib/systemChecks";
import { exportToExcel } from "@/lib/export";
import { formatEGP } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import { Loader2, RefreshCcw, UserSearch, Download } from "lucide-react";
import { type StaffFinding, STAFF_AREA_LABEL, STAFF_CHECKS, staffCounts, staffEmployees, staffFindingLink, staffShown } from "@/lib/staffBehavior";

/**
 * «فحص تصرفات الموظفين» (migration 0428): every action of an employee that needs a look — documents with no shift,
 * shift differences, backdated till rows, sales under cost, discounts, self-cancellations, edited / cancelled vouchers,
 * price lowered around a sale, hand cost changes, stock adjustments, late hours, new devices. The owner's own actions
 * are left out. Read only: running it changes nothing.
 */
const SEV: Record<string, { t: string; c: string }> = {
  error: { t: "خطأ", c: "bg-destructive/15 text-destructive" },
  warning: { t: "تنبيه", c: "bg-warning/15 text-warning" },
  info: { t: "معلومة", c: "bg-muted text-muted-foreground" },
};
const cairo = (iso: string | null) => iso
  ? new Date(iso).toLocaleString("en-GB", { timeZone: "Africa/Cairo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })
  : "—";

export function StaffBehaviorAuditPanel() {
  const nav = useNavigate();
  const [rows, setRows] = useState<StaffFinding[]>([]);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sev, setSev] = useState<string>("all");
  const [area, setArea] = useState<string>("all");
  const [emp, setEmp] = useState<string>("all");
  const [view, setView] = useState<any[] | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    const { data, error: e } = await supabase.rpc("staff_behavior_audit" as any);
    if (e) setError(rpcErrorText(e, "فحص تصرفات الموظفين"));
    else {
      const d = data as any;
      setRows(((d?.rows ?? []) as any[]).map((r) => ({ ...r, amount: r.amount == null ? null : Number(r.amount) })));
      setCheckedAt(d?.checked_at ?? null);
    }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const counts = useMemo(() => staffCounts(rows), [rows]);
  const employees = useMemo(() => staffEmployees(rows), [rows]);
  const shown = useMemo(() => staffShown(rows, { sev, area, emp }), [rows, sev, area, emp]);

  const open = (r: StaffFinding) => {
    const to = staffFindingLink(r);
    if (to) nav(to);
  };

  return (
    <div className="rounded-2xl border p-4 space-y-3" id="staff-behavior">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <UserSearch className="w-5 h-5 text-primary" />
          <div>
            <div className="font-bold">فحص تصرفات الموظفين</div>
            <div className="text-xs text-muted-foreground">
              أي إجراء من موظف يحتاج مراجعة: الورديات، الخزينة، الفواتير والمرتجعات، السندات، الأسعار، المخزون، الوقت والجهاز. لا يشمل إجراءات المالك. للقراءة فقط.
            </div>
            <div className="text-xs mt-0.5 text-muted-foreground">
              {loading ? <span className="text-primary font-semibold"><Loader2 className="w-3 h-3 animate-spin inline ml-1" />جارٍ الفحص…</span> : checkedText(checkedAt)}
            </div>
          </div>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={!rows.length} onClick={() => exportToExcel("فحص_تصرفات_الموظفين", [{ name: "النتائج", rows: (view ?? shown).map((r: StaffFinding) => ({
            الكود: r.check_code, الدرجة: SEV[r.severity]?.t ?? r.severity, المجال: STAFF_AREA_LABEL[r.area] ?? r.area, البند: r.title, التفاصيل: r.details ?? "",
            الموظف: r.employee_name ?? "", الفرع: r.branch_name ?? "", المستند: r.doc_number ?? "", المبلغ: r.amount ?? "", الوقت: cairo(r.happened_at),
          })) }])}><Download className="w-4 h-4 ml-1" /> Excel</Button>
          <Button size="sm" onClick={load} disabled={loading}>
            {loading ? <Loader2 className="w-4 h-4 animate-spin ml-1" /> : <RefreshCcw className="w-4 h-4 ml-1" />} افحص الآن
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 text-sm">
        {(["all", "error", "warning", "info"] as const).map((k) => (
          <Button key={k} size="sm" variant={sev === k ? "default" : "outline"} onClick={() => setSev(k)}>
            {k === "all" ? `الكل (${rows.length})` : `${SEV[k].t} (${counts[k]})`}
          </Button>
        ))}
        <span className="mx-2 border-r" />
        {(["all", ...Object.keys(STAFF_AREA_LABEL)] as string[]).map((k) => (
          <Button key={k} size="sm" variant={area === k ? "default" : "ghost"} onClick={() => setArea(k)}>
            {k === "all" ? "كل المجالات" : STAFF_AREA_LABEL[k]}
          </Button>
        ))}
      </div>
      {employees.length > 1 && (
        <div className="flex flex-wrap gap-2 text-sm">
          <Button size="sm" variant={emp === "all" ? "default" : "ghost"} onClick={() => setEmp("all")}>كل الموظفين</Button>
          {employees.map((e) => (
            <Button key={e.id} size="sm" variant={emp === e.id ? "default" : "ghost"} onClick={() => setEmp(e.id)}>
              {e.name} ({e.count}{e.errors ? ` — ${e.errors} خطأ` : ""})
            </Button>
          ))}
        </div>
      )}

      {error && <div className="text-sm text-destructive">{error}</div>}
      {!error && !loading && rows.length === 0 && (
        <div className="text-sm text-success font-semibold">✓ لا توجد ملاحظات على تصرفات الموظفين.</div>
      )}

      {rows.length > 0 && (
        <DataTable
          loading={loading}
          rows={shown}
          onView={setView}
          onRowClick={open}
          minTableWidth="1400px"
          empty="لا توجد ملاحظات في هذا الفلتر"
          columns={[
            { key: "sev", header: "الدرجة", render: (r: StaffFinding) => <span className={`px-2 py-0.5 rounded text-xs font-bold ${SEV[r.severity]?.c ?? ""}`}>{SEV[r.severity]?.t ?? r.severity}</span> },
            { key: "code", header: "الكود", render: (r: StaffFinding) => <Badge variant="outline" className="font-mono" title={STAFF_CHECKS[r.check_code] ?? ""}>{r.check_code}</Badge> },
            { key: "area", header: "المجال", render: (r: StaffFinding) => STAFF_AREA_LABEL[r.area] ?? r.area },
            { key: "title", header: "البند", render: (r: StaffFinding) => <span className="font-semibold">{r.title}</span> },
            { key: "details", header: "التفاصيل", render: (r: StaffFinding) => <span className="text-xs text-muted-foreground">{r.details ?? "—"}</span> },
            { key: "emp", header: "الموظف / الفرع", render: (r: StaffFinding) => <div className="text-xs whitespace-nowrap"><EmployeeLink id={r.employee_page_id} name={r.employee_name} /><div className="text-muted-foreground">{r.branch_name ?? ""}</div></div> },
            { key: "doc", header: "المستند", render: (r: StaffFinding) => <span className="font-mono text-xs">{r.doc_number ?? "—"}</span> },
            { key: "amt", header: "المبلغ", total: false, render: (r: StaffFinding) => (r.amount == null ? "—" : <span dir="ltr">{formatEGP(r.amount)}</span>) },
            { key: "at", header: "الوقت", render: (r: StaffFinding) => <span className="text-xs tabular-nums whitespace-nowrap">{cairo(r.happened_at)}</span> },
          ]}
        />
      )}
    </div>
  );
}
