/**
 * The branch employees page (owner 2026-12-13): two tabs — «الموظفين والسلف والمرتبات» and «الحضور والانصراف».
 * The tab comes from ?tab= (a link), else the last one the user opened on this device; old tab names still open the right one.
 */
export type EmpTab = "team" | "attendance";
export const EMP_TAB_KEY = "emp-tab:v1";
const OLD: Record<string, EmpTab> = { team: "team", list: "team", advances: "team", payroll: "team", attendance: "attendance", clock: "attendance", board: "attendance" };
export const employeesTabOf = (fromUrl: string | null, remembered: string | null): EmpTab => OLD[fromUrl ?? ""] ?? OLD[remembered ?? ""] ?? "team";

/** the «السلف» cell of the employees list: a waiting request first, else what is still owed on his advances */
export function advanceText(requests: { amount: number | string; status: string }[], owed: number, money: (n: number) => string):
  { main: string; sub?: string; tone: "warning" | "plain" } | null {
  const r = requests[0];
  if (r) {
    const sub = r.status === "approved_pending_funds" ? "ينتظر الصرف" : "ينتظر الموافقة";
    const more = requests.length > 1 ? ` (+${requests.length - 1})` : "";
    return { main: `طلب ${money(Number(r.amount) || 0)}${more}`, sub, tone: "warning" };
  }
  if (owed > 0.005) return { main: `باقي ${money(owed)}`, tone: "plain" };
  return null;
}
