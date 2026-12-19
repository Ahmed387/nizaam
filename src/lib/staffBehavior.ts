// «فحص تصرفات الموظفين» (migration 0428): the shapes and filters of the panel on «فحص النظام».

export interface StaffFinding {
  check_code: string;
  severity: "error" | "warning" | "info" | string;
  area: string;
  title: string;
  details: string | null;
  employee_id: string | null;
  employee_page_id?: string | null;
  employee_name: string | null;
  branch_id: string | null;
  branch_name: string | null;
  doc_type: string | null;
  doc_id: string | null;
  doc_number: string | null;
  amount: number | null;
  happened_at: string | null;
}

export const STAFF_AREA_LABEL: Record<string, string> = {
  shift: "الورديات", treasury: "الخزينة", sales: "الفواتير والمرتجعات", vouchers: "السندات",
  prices: "الأسعار", stock: "المخزون", time: "الوقت والجهاز",
};

/** One line per check code (tooltip on the code). */
export const STAFF_CHECKS: Record<string, string> = {
  S1: "مستند سُجّل دون وردية مفتوحة", S2: "فرق في إغلاق الوردية", S3: "فتح الوردية برصيد يختلف عن الإقفال السابق",
  S4: "وردية أغلقها النظام أو لم يُعدّ درجها", S5: "وردية ألغاها موظف",
  T1: "حركة خزينة بتاريخ غير يوم تسجيلها", T2: "نقدية في الدرج دون وردية", T3: "تحويل بين الخزائن والمحافظ",
  T4: "صرف مبلغ كبير دون مستفيد",
  I1: "بيع بأقل من التكلفة", I2: "خصم دون سبب أو دون موافقة أو خصم كبير", I3: "إلغاء فاتورة أنشأها الموظف نفسه",
  I4: "إلغاء فاتورة بعد أكثر من يوم", I5: "مرتجع على فاتورة قديمة أو رد نقدي في يوم البيع",
  I6: "زيادة مفاجئة في الإلغاءات أو الخصومات",
  V1: "تعديل سند بعد إنشائه", V2: "إلغاء سند",
  P1: "خفض سعر ثم بيع ثم إعادة السعر", P2: "تعديل يدوي للتكلفة",
  K1: "تسوية مخزون",
  O1: "عمل في وقت متأخر", O2: "فتح وردية في يوم الإجازة", O3: "جهاز جديد أو من خارج الفرع",
};

const SEV_ORDER = ["error", "warning", "info"];

export function staffCounts(rows: StaffFinding[]) {
  return {
    error: rows.filter((r) => r.severity === "error").length,
    warning: rows.filter((r) => r.severity === "warning").length,
    info: rows.filter((r) => r.severity === "info").length,
  };
}

/** Employees in the result, most findings first, with their error count. */
export function staffEmployees(rows: StaffFinding[]) {
  const m = new Map<string, { id: string; name: string; count: number; errors: number }>();
  for (const r of rows) {
    if (!r.employee_id) continue;
    const e = m.get(r.employee_id) ?? { id: r.employee_id, name: r.employee_name ?? "—", count: 0, errors: 0 };
    e.count += 1;
    if (r.severity === "error") e.errors += 1;
    m.set(r.employee_id, e);
  }
  return [...m.values()].sort((a, b) => b.errors - a.errors || b.count - a.count || a.name.localeCompare(b.name));
}

/** Rows left by the three filters, errors first, then newest first. */
export function staffShown(rows: StaffFinding[], f: { sev: string; area: string; emp: string }) {
  return rows
    .filter((r) => (f.sev === "all" || r.severity === f.sev) && (f.area === "all" || r.area === f.area) && (f.emp === "all" || r.employee_id === f.emp))
    .sort((a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity)
      || (b.happened_at ?? "").localeCompare(a.happened_at ?? ""));
}

/** Where a click on the row goes (null = stays). */
export function staffFindingLink(r: StaffFinding): string | null {
  const b = r.branch_id;
  if (!r.doc_id && r.doc_type !== "shift") return null;
  switch (r.doc_type) {
    case "invoice": return b ? `/branch/${b}/sales/${r.doc_id}` : null;
    case "voucher": return b ? `/branch/${b}/vouchers/${r.doc_id}` : null;
    case "return": return b ? `/branch/${b}/sale-returns/${r.doc_id}` : null;
    case "product": return b ? `/branch/${b}/inventory/${r.doc_id}/movements` : null;
    case "shift": return "/admin/shifts";
    case "treasury":
    case "vessel_transfer": return b ? `/branch/${b}/treasury` : null;
    default: return null;
  }
}
