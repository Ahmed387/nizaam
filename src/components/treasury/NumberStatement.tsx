import { useEffect, useState } from "react";
import { ListOrdered } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DataTable } from "@/components/DataTable";
import { formatEGP } from "@/lib/format";
import { type StatementRow } from "@/lib/vesselAccountPdf";
import { cairoTodayDay } from "@/lib/cairoDate";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { VoucherViewDialog } from "@/components/VoucherViewDialog";
import { VoucherDialog } from "@/components/VoucherDialog";
import { voucherEditRoute } from "@/lib/voucherEditRoute";
import { splitStatement, rowVoucherNumber, type NsRow } from "@/lib/numberStatementTabs";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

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
  const [cancelledNos, setCancelledNos] = useState<Set<string>>(new Set());
  const [tab, setTab] = useState<"active" | "cancelled">("active");
  const [view, setView] = useState<any>(null);
  const [edit, setEdit] = useState<{ v: any; focus: boolean } | null>(null);
  const [tick, setTick] = useState(0);
  const nav = useNavigate();
  const f = from || `${cairoTodayDay().slice(0, 7)}-01`, t = to || cairoTodayDay();
  useEffect(() => {
    if (!open) return;
    let live = true;
    setRows(null); setErr("");
    (supabase.rpc as any)("vessel_account_statement", { p_account: accountId, p_from: f, p_to: t }).then(async ({ data, error }: any) => {
      if (!live) return;
      if (error) { setErr(error.message); setRows([]); return; }
      const list = (data ?? []) as NsRow[];
      const nos = [...new Set(list.map(rowVoucherNumber).filter(Boolean) as string[])];
      const gone = new Set<string>();
      for (let i = 0; i < nos.length; i += 200) {
        const { data: vs } = await supabase.from("vouchers" as any).select("voucher_number").eq("status", "cancelled").in("voucher_number", nos.slice(i, i + 200));
        ((vs ?? []) as any[]).forEach((v) => gone.add(v.voucher_number));
      }
      if (!live) return;
      setCancelledNos(gone);
      setRows(list);
    });
    return () => { live = false; };
  }, [open, accountId, f, t, tick]);
  const split = splitStatement((rows ?? []) as NsRow[], cancelledNos);
  const chain = split.activeChain;
  const shown = tab === "active" ? split.active : split.cancelled;
  const openRow = async (r: NsRow) => {
    const no = rowVoucherNumber(r);
    if (!no) return;
    const { data } = await supabase.from("vouchers" as any).select("*, voucher_categories(name, system_key)").eq("voucher_number", no).limit(1).maybeSingle();
    if (data) setView(data); else toast.error("السند غير موجود أو غير مسموح لك تراه");
  };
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
          <Tabs value={tab} onValueChange={(v) => setTab(v as any)}>
            <TabsList>
              <TabsTrigger value="active" data-testid="ns-tab-active">النشطة ({split.active.length})</TabsTrigger>
              <TabsTrigger value="cancelled" data-testid="ns-tab-cancelled">الملغاة ({split.cancelled.length})</TabsTrigger>
            </TabsList>
          </Tabs>
          {tab === "active" ? (
            <div className="flex flex-wrap gap-2 text-sm" data-testid="number-statement-summary">
              <span className="rounded-lg bg-muted px-3 py-1.5">رصيد أول الفترة: <b className="tabular-nums">{chain.opening == null ? "—" : formatEGP(chain.opening)}</b></span>
              <span className="rounded-lg bg-success/10 px-3 py-1.5 text-success">داخل: <b className="tabular-nums">{formatEGP(chain.inSum)}</b></span>
              <span className="rounded-lg bg-destructive/10 px-3 py-1.5 text-destructive">خارج: <b className="tabular-nums">{formatEGP(chain.outSum)}</b></span>
              <span className="rounded-lg bg-primary/10 px-3 py-1.5">الرصيد في آخر الفترة: <b className="tabular-nums">{chain.closing == null ? "—" : formatEGP(chain.closing)}</b></span>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2 text-sm" data-testid="number-statement-summary-cancelled">
              <span className="rounded-lg bg-success/10 px-3 py-1.5 text-success">داخل: <b className="tabular-nums">{formatEGP(split.cancelledSums.inSum)}</b></span>
              <span className="rounded-lg bg-destructive/10 px-3 py-1.5 text-destructive">خارج: <b className="tabular-nums">{formatEGP(split.cancelledSums.outSum)}</b></span>
              <span className="rounded-lg bg-muted px-3 py-1.5">الصافي: <b className="tabular-nums">{formatEGP(Math.round((split.cancelledSums.inSum - split.cancelledSums.outSum) * 100) / 100)}</b></span>
            </div>
          )}
          <div className="max-h-[60vh] overflow-auto">
            <DataTable<NsRow> key={tab} rows={shown} loading={rows === null} onRowClick={openRow} minTableWidth="900px"
              empty={tab === "active" ? "لا توجد حركات على هذا الرقم في الفترة" : "لا توجد سندات ملغاة على هذا الرقم في الفترة"} getRowKey={(r) => r.id} permTable="number_statement"
              columns={[
                { key: "transaction_date", header: "التاريخ", render: (r) => <span className="tabular-nums">{r.transaction_date}</span> },
                { key: "time", header: "الوقت", render: (r) => <span className="tabular-nums">{timeOf(r)}</span> },
                { key: "branch_name", header: "الفرع", render: (r) => r.branch_name ?? "—" },
                { key: "voucher_number", header: "السند", render: (r) => <span className="tabular-nums">{r.voucher_number || "—"}</span> },
                { key: "category", header: "الحركة", render: (r) => <span>{r.category ?? ""}{r.is_fee ? " (عمولة)" : ""}{r.description ? <span className="block text-xs text-muted-foreground">{r.description}</span> : null}</span> },
                { key: "in", header: "داخل", numeric: true, render: (r) => r.type === "income" ? <span className="tabular-nums text-success">{formatEGP(r.amount)}</span> : "" },
                { key: "out", header: "خارج", numeric: true, render: (r) => r.type === "expense" ? <span className="tabular-nums text-destructive">{formatEGP(r.amount)}</span> : "" },
                ...(tab === "cancelled" ? [] : [{ key: "balance_after", header: "الرصيد بعدها", numeric: true, total: false,
                  render: (r) => r.balance_after == null ? "—" : (
                    <b className={`tabular-nums ${Number(r.balance_after) < 0 ? "text-destructive" : ""}`} title={`${formatEGP(Number(r.balance_after) - signedRow(r))} ${r.type === "income" ? "+" : "−"} ${formatEGP(r.amount)}`}
                      data-testid={`ns-bal-${r.voucher_number || r.id}`}>{formatEGP(Number(r.balance_after))}</b>) }]),
              ]} />
          </div>
        </DialogContent>
      </Dialog>
      {view && !edit && (
        <VoucherViewDialog voucher={view} open onOpenChange={(o) => { if (!o) { setView(null); setTick((x) => x + 1); } }} categoryName={view.voucher_categories?.name}
          onEdit={(x, focus) => voucherEditRoute(x as any).then((r) => {
            if (r.kind === "manual") setEdit({ v: x, focus: !!focus });
            else if (r.kind === "source") { toast.info(r.message); setView(null); setOpen(false); nav(r.path); }
            else toast.error(r.message);
          })} />
      )}
      {edit && (
        <VoucherDialog open onOpenChange={(o) => { if (!o) setEdit(null); }} branchId={edit.v.branch_id}
          type={edit.v.type} editingVoucher={edit.v} focusDate={edit.focus} onSuccess={() => { setEdit(null); setView(null); setTick((x) => x + 1); }} />
      )}
    </>
  );
}
