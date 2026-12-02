// «الحسابات المخفية» (migration 0226, owner 2026-11-15 «الصفحة دي ما تظهرش غير للمالك بس ويبقي فيها مين اللي المالك عامله hide
// وينفع كمان يلغيه»): every account the owner hid, why, when, its documents and balance, and «إظهار». Owner only (the server
// refuses anybody else; for them the page says so).
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AdminLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { rpcErrorText } from "@/lib/rpcError";
import { netOf, netText, netTone } from "@/lib/netBalance";

type Row = {
  contact_id: string; account_no: number | null; name: string; contact_type: string; branch_name: string | null;
  hidden_at: string; hidden_by_name: string | null; reason: string | null; documents: number;
  customer_balance: number; supplier_balance: number;
};
const TYPE: Record<string, string> = { customer: "عميل", supplier: "مورد", both: "عميل ومورد" };
// one alignment per kind of column, header and cells alike (owner 2026-11-15 «محتاج يكون متحاذي ومتنسق»)
const C = {
  text: "text-right align-middle whitespace-nowrap",
  mid: "text-center align-middle whitespace-nowrap",
  num: "text-center align-middle whitespace-nowrap tabular-nums",
};
const when = (s: string) => new Date(s).toLocaleString("en-GB", { timeZone: "Africa/Cairo", dateStyle: "short", timeStyle: "short" });

export default function HiddenContacts() {
  const { isOwner } = useAuth();
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");

  const load = async () => {
    setLoading(true);
    const { data, error } = await supabase.rpc("hidden_contacts_list" as any);
    setLoading(false);
    if (error) { toast.error(rpcErrorText(error)); return; }
    setRows((data as Row[]) ?? []);
  };
  useEffect(() => { if (isOwner) load(); else setLoading(false); }, [isOwner]);

  const show = async (r: Row) => {
    setBusy(r.contact_id);
    const { error } = await supabase.rpc("set_contact_hidden" as any, { p_contact: r.contact_id, p_hidden: false, p_reason: null });
    setBusy("");
    if (error) { toast.error(rpcErrorText(error)); return; }
    toast.success(`«${r.name}» عاد يظهر للكل`);
    load();
  };

  return (
    <AdminLayout>
      <div dir="rtl" className="text-right space-y-5">
        <PageHeader title="الحسابات المخفية"
          subtitle="الحسابات التي أنت مخفيها بكل فواتيرها وسنداتها عن أي حد غيرك — أموالها محسوبة في الخزينة والأرباح والإجماليات كما هي" />
        {!isOwner ? (
          <Card><CardContent className="py-10 text-center text-muted-foreground">هذه الصفحة لمالك الشركة فقط.</CardContent></Card>
        ) : (
          <Card><CardContent className="p-0">
            <div className="p-3 text-sm text-muted-foreground leading-6">
              لإخفاء حساب: افتح ملف العميل أو المورد واضغط «إخفاء». والحساب المخفي لا يظهر لأي شخص غيرك في القوائم ولا البحث ولا التقارير
              ولا الخزينة، ولا أحد غيرك يقدر يعمل له فاتورة أو سند.
            </div>
            <Table permTable="hidden_contacts" className="min-w-[900px]">
              <TableHeader>
                <TableRow className="bg-muted/40">
                  <TableHead className={`${C.num} w-24`}>رقم الحساب</TableHead>
                  <TableHead className={C.text}>اسم الحساب</TableHead>
                  <TableHead className={`${C.mid} w-28`}>طبيعة الحساب</TableHead>
                  <TableHead className={`${C.mid} w-44`}>الفرع</TableHead>
                  <TableHead className={`${C.num} w-40`}>الرصيد الحالي</TableHead>
                  <TableHead className={`${C.num} w-24`}>المستندات</TableHead>
                  <TableHead className={`${C.mid} w-36`}>تم إخفاء</TableHead>
                  <TableHead className={C.text}>السبب</TableHead>
                  <TableHead className={`${C.mid} w-28`}>إجراءات</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && <TableRow><TableCell colSpan={9} className="text-center py-6"><Loader2 className="w-5 h-5 animate-spin inline" /></TableCell></TableRow>}
                {!loading && rows.length === 0 && (
                  <TableRow><TableCell colSpan={9} className="text-center text-muted-foreground py-8"><EyeOff className="w-5 h-5 inline ml-2" />لا توجد حسابات مخفية</TableCell></TableRow>
                )}
                {!loading && rows.map(r => {
                  const net = netOf(Number(r.customer_balance), Number(r.supplier_balance));
                  return (
                    <TableRow key={r.contact_id}>
                      <TableCell className={C.num}>{r.account_no ?? "—"}</TableCell>
                      <TableCell className={`${C.text} font-medium`}>
                        <Link className="hover:underline text-primary" to={`/admin/contacts/${r.contact_id}`}>{r.name}</Link>
                      </TableCell>
                      <TableCell className={C.mid}>{TYPE[r.contact_type] ?? r.contact_type}</TableCell>
                      <TableCell className={C.mid}><span className="block truncate max-w-[11rem] mx-auto" title={r.branch_name ?? ""}>{r.branch_name ?? "—"}</span></TableCell>
                      <TableCell className={`${C.num} font-semibold ${netTone(net)}`}>{netText(net)}</TableCell>
                      <TableCell className={C.num}>{r.documents}</TableCell>
                      <TableCell className={`${C.mid} text-xs`}>
                        <div className="tabular-nums">{when(r.hidden_at)}</div>
                        {r.hidden_by_name ? <div className="text-muted-foreground">{r.hidden_by_name}</div> : null}
                      </TableCell>
                      <TableCell className={`${C.text} text-sm`}><span className="block max-w-[260px] truncate" title={r.reason ?? ""}>{r.reason || <span className="text-muted-foreground">—</span>}</span></TableCell>
                      <TableCell className={C.mid}>
                        <Button size="sm" variant="outline" className="h-8" disabled={!!busy} onClick={() => show(r)}>
                          {busy === r.contact_id ? <Loader2 className="w-4 h-4 ml-1 animate-spin" /> : <Eye className="w-4 h-4 ml-1" />}إظهار
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent></Card>
        )}
      </div>
    </AdminLayout>
  );
}
