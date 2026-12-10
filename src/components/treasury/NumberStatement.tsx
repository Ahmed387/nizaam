import { useEffect, useState } from "react";
import { ListOrdered } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DataTable } from "@/components/DataTable";
import { formatEGP } from "@/lib/format";
import { statementChain, type StatementRow } from "@/lib/vesselAccountPdf";
import { cairoTodayDay } from "@/lib/cairoDate";

/**
 * «كشف حركة الرقم» (migration 0364, owner «نفذ» 2026-12-10 «عمود الرصيد بعدها … فتشوف الحسبة سطر بسطر»):
 * every movement of ONE number in every branch, in the till's order, with the number's whole balance after each row.
 */
const timeOf = (r: StatementRow & { moved_at?: string | null }) => {
  const at = r.moved_at || r.created_at;
  if (!at) return "—";
  return new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: "Africa/Cairo", hour: "numeric", minute: "2-digit" }).format(new Date(at));
};

export function NumberStatementButton({ accountId, title, from, to }: { accountId: string; title: string; from?: string; to?: string }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<StatementRow[] | null>(null);
  const [err, setErr] = useState("");
  const f = from || `${cairoTodayDay().slice(0, 7)}-01`, t = to || cairoTodayDay();
  useEffect(() => {
    if (!open) return;
    let live = true;
    setRows(null); setErr("");
    (supabase.rpc as any)("vessel_account_statement", { p_account: accountId, p_from: f, p_to: t }).then(({ data, error }: any) => {
      if (!live) return;
      if (error) { setErr(error.message); setRows([]); return; }
      setRows((data ?? []) as StatementRow[]);
    });
    return () => { live = false; };
  }, [open, accountId, f, t]);
  const chain = statementChain(rows ?? []);
  const signedRow = (r: StatementRow) => (r.type === "income" ? Number(r.amount) : -Number(r.amount));
  return (
    <>
      <Button size="sm" variant="outline" className="mt-2" onClick={() => setOpen(true)} data-testid={`number-statement-${accountId}`}>
        <ListOrdered className="ml-1 h-4 w-4" /> كشف حركة الرقم
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-5xl" dir="rtl">
          <DialogHeader><DialogTitle>كشف حركة الرقم — {title}</DialogTitle></DialogHeader>
          <div className="text-xs text-muted-foreground">من {f} إلى {t} — كل الفروع، بترتيب الحركة، و«الرصيد بعدها» = رصيد الرقم كله بعد السطر.</div>
          {err && <div className="text-sm text-destructive">{err}</div>}
          <div className="flex flex-wrap gap-2 text-sm" data-testid="number-statement-summary">
            <span className="rounded-lg bg-muted px-3 py-1.5">رصيد أول الفترة: <b className="tabular-nums">{chain.opening == null ? "—" : formatEGP(chain.opening)}</b></span>
            <span className="rounded-lg bg-success/10 px-3 py-1.5 text-success">داخل: <b className="tabular-nums">{formatEGP(chain.inSum)}</b></span>
            <span className="rounded-lg bg-destructive/10 px-3 py-1.5 text-destructive">خارج: <b className="tabular-nums">{formatEGP(chain.outSum)}</b></span>
            <span className="rounded-lg bg-primary/10 px-3 py-1.5">الرصيد في آخر الفترة: <b className="tabular-nums">{chain.closing == null ? "—" : formatEGP(chain.closing)}</b></span>
          </div>
          <div className="max-h-[60vh] overflow-auto">
            <DataTable<StatementRow & { moved_at?: string | null }> rows={rows ?? []} loading={rows === null} minTableWidth="900px"
              empty="لا توجد حركات على هذا الرقم في الفترة" getRowKey={(r) => r.id} permTable="number_statement"
              columns={[
                { key: "transaction_date", header: "التاريخ", render: (r) => <span className="tabular-nums">{r.transaction_date}</span> },
                { key: "time", header: "الوقت", render: (r) => <span className="tabular-nums">{timeOf(r)}</span> },
                { key: "branch_name", header: "الفرع", render: (r) => r.branch_name ?? "—" },
                { key: "voucher_number", header: "السند", render: (r) => <span className="tabular-nums">{r.voucher_number || "—"}</span> },
                { key: "category", header: "الحركة", render: (r) => <span>{r.category ?? ""}{r.is_fee ? " (عمولة)" : ""}{r.description ? <span className="block text-xs text-muted-foreground">{r.description}</span> : null}</span> },
                { key: "in", header: "داخل", numeric: true, render: (r) => r.type === "income" ? <span className="tabular-nums text-success">{formatEGP(r.amount)}</span> : "" },
                { key: "out", header: "خارج", numeric: true, render: (r) => r.type === "expense" ? <span className="tabular-nums text-destructive">{formatEGP(r.amount)}</span> : "" },
                { key: "balance_after", header: "الرصيد بعدها", numeric: true, total: false,
                  render: (r) => r.balance_after == null ? "—" : (
                    <b className={`tabular-nums ${Number(r.balance_after) < 0 ? "text-destructive" : ""}`} title={`${formatEGP(Number(r.balance_after) - signedRow(r))} ${r.type === "income" ? "+" : "−"} ${formatEGP(r.amount)}`}
                      data-testid={`ns-bal-${r.voucher_number || r.id}`}>{formatEGP(Number(r.balance_after))}</b>) },
              ]} />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
