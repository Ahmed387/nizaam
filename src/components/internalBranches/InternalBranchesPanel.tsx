// «الفروع الداخلية» (migration 0341): the branch's account at every other branch — goods, money and hawalas between
// branches only (no sale / purchase). + = the other branch owes us (we gave), − = we owe it (we took).
// «دين يتسدد» shows مدين / دائن; «متابعة بس» shows only what went each way.
import { FieldTitle } from "@/components/forms/Field";
import { useAuth } from "@/contexts/AuthContext";
import { featureInPlan } from "@/lib/planFeatures";
import { useCallback, useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PermTable } from "@/components/PermTable";
import { formatEGP } from "@/lib/format";
import { rpcErrorText } from "@/lib/rpcError";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { balanceText, fetchIbAccounts, fetchIbStatement, kindLabel, type IbAccount, type IbAccounts, type IbLine } from "@/lib/internalBranches";
import { FileText } from "lucide-react";

function Amount({ v }: { v: number }) {
  return <span className={`tabular-nums ${v > 0 ? "text-success" : v < 0 ? "text-destructive" : "text-muted-foreground"}`}>{formatEGP(Math.abs(v))}</span>;
}

export function InternalBranchesPanel({ branchId }: { branchId: string }) {
  // 0342: «الفروع الداخلية» is a plan feature (platform owner → الخطط)
  const { planState } = useAuth();
  if (!featureInPlan(planState, "internal_branches")) {
    return <div className="rounded-lg border p-4 text-sm text-muted-foreground" data-testid="ib-not-in-plan">الفروع الداخلية غير مشمولة في اشتراك الشركة.</div>;
  }
  return <InternalBranchesBody branchId={branchId} />;
}

function InternalBranchesBody({ branchId }: { branchId: string }) {
  const [acc, setAcc] = useState<IbAccounts | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<IbAccount | null>(null);

  const load = useCallback(() => {
    fetchIbAccounts(branchId).then((a) => { setAcc(a); setErr(null); }).catch((e) => setErr(rpcErrorText(e)));
  }, [branchId]);
  useEffect(() => { load(); }, [load]);
  useRealtimeRefresh(["stock_transfers", "treasury_transfers", "contact_transfers"], load);

  if (err) return <div className="rounded-lg border p-4 text-sm text-destructive" data-testid="ib-error">{err}</div>;
  if (!acc) return <div className="p-4 text-sm text-muted-foreground">جاري التحميل…</div>;
  if (!acc.on) {
    return (
      <div className="rounded-lg border p-4 text-sm text-muted-foreground" data-testid="ib-off">
        {acc.master ? "«الفروع الداخلية» معطّلة لهذا الفرع — تُفعَّل من صفحة الفرع (إدارة الفروع ← الفرع)." : "«الفروع الداخلية» موقوفة للشركة كلها من «إدارة الفروع»."}
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="ib-panel">
      <p className="text-xs text-muted-foreground">
        حساب الفرع عند كل فرع آخر: تحويلات البضاعة (بمتوسط التكلفة)، تحويلات الفلوس، والحوالات بين الفروع فقط — لا بيع ولا شراء.
        {acc.mode === "track" ? " الوضع: متابعة فقط." : " الوضع: دين يُسدَّد — مدين = الفرع الآخر عليه لنا."}
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        {acc.rows.map((r) => {
          const t = balanceText(r.balance, acc.mode);
          return (
            <div key={r.other_branch_id} className="card-elevated p-4" data-testid="ib-account">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-extrabold">{r.name}</h3>
                <Button size="sm" variant="outline" onClick={() => setOpen(r)} data-testid="ib-open"><FileText className="ml-1 h-4 w-4" /> كشف الحساب</Button>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-extrabold"><Amount v={r.balance} /></span>
                <span className={`text-sm font-bold ${r.balance > 0 ? "text-success" : r.balance < 0 ? "text-destructive" : "text-muted-foreground"}`}>{t.side}</span>
              </div>
              <div className="text-xs text-muted-foreground">{t.note}</div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                <div><div className="text-muted-foreground">بضاعة أعطيناها / أخذناها</div><b className="tabular-nums">{formatEGP(r.gave_stock)} / {formatEGP(r.took_stock)}</b></div>
                <div><div className="text-muted-foreground">فلوس أعطيناها / أخذناها</div><b className="tabular-nums">{formatEGP(r.gave_money)} / {formatEGP(r.took_money)}</b></div>
                <div><div className="text-muted-foreground">حوالات لنا / علينا</div><b className="tabular-nums">{formatEGP(r.gave_hawala)} / {formatEGP(r.took_hawala)}</b></div>
              </div>
              <div className="mt-2 text-xs text-muted-foreground">{r.lines} حركة{r.last_date ? ` — آخرها ${r.last_date}` : ""}</div>
            </div>
          );
        })}
      </div>
      {open && <IbStatementDialog branchId={branchId} account={open} mode={acc.mode} onClose={() => setOpen(null)} />}
    </div>
  );
}

function IbStatementDialog({ branchId, account, mode, onClose }: { branchId: string; account: IbAccount; mode: "debt" | "track"; onClose: () => void }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [lines, setLines] = useState<IbLine[] | null>(null);
  useEffect(() => {
    setLines(null);
    fetchIbStatement(branchId, account.other_branch_id, from || undefined, to || undefined).then(setLines).catch(() => setLines([]));
  }, [branchId, account.other_branch_id, from, to]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir="rtl" className="max-w-3xl text-right">
        <DialogHeader><DialogTitle>كشف حساب «{account.name}»</DialogTitle></DialogHeader>
        <div className="flex flex-wrap gap-3">
          <div><FieldTitle>من</FieldTitle><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1" /></div>
          <div><FieldTitle>إلى</FieldTitle><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1" /></div>
        </div>
        <div className="max-h-[60vh] overflow-auto" data-testid="ib-statement">
          <PermTable className="w-full text-sm" permTable="ib_statement">
            <thead><tr className="border-b">
              <th className="p-2 text-right">التاريخ</th><th className="p-2 text-right">النوع</th><th className="p-2 text-right">المرجع</th>
              <th className="p-2 text-right">البيان</th><th className="p-2 text-right">{mode === "track" ? "أعطينا" : "مدين"}</th>
              <th className="p-2 text-right">{mode === "track" ? "أخذنا" : "دائن"}</th><th className="p-2 text-right">الرصيد</th>
            </tr></thead>
            <tbody>
              {lines === null && <tr><td colSpan={7} className="p-3 text-center text-muted-foreground">جاري التحميل…</td></tr>}
              {lines?.length === 0 && <tr><td colSpan={7} className="p-3 text-center text-muted-foreground">لا توجد حركات</td></tr>}
              {lines?.map((l, i) => (
                <tr key={i} className={`border-b ${l.is_opening ? "bg-muted/40 font-semibold" : ""}`}>
                  <td className="p-2 tabular-nums">{l.line_date ?? "—"}</td>
                  <td className="p-2">{kindLabel(l.kind)}</td>
                  <td className="p-2" dir="ltr">{l.reference ?? ""}</td>
                  <td className="p-2">{l.description}</td>
                  <td className="p-2 tabular-nums">{!l.is_opening && l.amount > 0 ? formatEGP(l.amount) : ""}</td>
                  <td className="p-2 tabular-nums">{!l.is_opening && l.amount < 0 ? formatEGP(-l.amount) : ""}</td>
                  <td className="p-2"><Amount v={l.balance} /> <span className="text-xs">{balanceText(l.balance, mode).side}</span></td>
                </tr>
              ))}
            </tbody>
          </PermTable>
        </div>
      </DialogContent>
    </Dialog>
  );
}
