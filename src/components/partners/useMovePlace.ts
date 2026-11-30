import { useEffect, useState } from "react";
import { fetchMoneyBranches, type PartnerMovement } from "@/lib/partners";
import { loadAllPaymentMethods } from "@/lib/paymentMethods";

/** «الفرع • الوعاء» of a partner movement, for the ⋮ «طباعة إيصال» (capital tab + «حركات الأرباح») */
export function useMovePlace() {
  const [branches, setBranches] = useState<Record<string, string>>({});
  const [methods, setMethods] = useState<Record<string, string>>({});
  useEffect(() => {
    fetchMoneyBranches().then((b) => setBranches(Object.fromEntries(b.map((x) => [x.id, x.name])))).catch(() => {});
    loadAllPaymentMethods().then((m) => setMethods(Object.fromEntries(m.map((x) => [x.value, x.label])))).catch(() => {});
  }, []);
  return (m: Pick<PartnerMovement, "branch_id" | "method">) =>
    m.branch_id ? `${branches[m.branch_id] ?? "—"} • ${m.method ? methods[m.method] ?? m.method : "—"}` : "—";
}
