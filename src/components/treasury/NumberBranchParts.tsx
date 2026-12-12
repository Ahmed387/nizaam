import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { formatEGP } from "@/lib/format";

/**
 * A shared number's part in every branch (migration 0356, owner 2026-12-09 «لما ندخل بالتفاصيل نعرف الفرع دة له اية وعليه اية»):
 * + = the branch put that much in net («دخّل»), − = it paid out more than it put in («صرف»); never shown as a minus (owner «تمام»
 * 2026-12-12: one number for every branch). The parts add up to the wallet.
 */
export function NumberBranchParts({ accountId }: { accountId: string }) {
  const [rows, setRows] = useState<{ branch: string; balance: number }[] | null>(null);
  useEffect(() => {
    let live = true;
    (supabase.rpc as any)("vessel_account_branch_parts", { p_ids: [accountId] }).then(({ data }: { data: any[] | null }) => {
      if (live) setRows((data ?? []).map((r) => ({ branch: r.branch, balance: Number(r.balance) })));
    });
    return () => { live = false; };
  }, [accountId]);
  if (!rows || !rows.length) return null;
  const total = rows.reduce((s, r) => s + r.balance, 0);
  return (
    <div className="mt-2 rounded-xl border bg-card p-3 text-sm" data-testid={`number-parts-${accountId}`}>
      <div className="mb-1.5 text-xs font-semibold text-muted-foreground">حسب الفرع — صافي حركة كل فرع على هذا الرقم (الفرع الذي سجّل القبض أو الصرف)</div>
      {rows.map((r) => {
        const zero = Math.abs(r.balance) < 0.01;
        return (
          <div key={r.branch} className="flex items-center justify-between gap-2 py-1">
            <span>{r.branch}</span>
            <span className="flex items-center gap-2">
              <b className={`tabular-nums ${zero ? "text-muted-foreground" : r.balance < 0 ? "text-destructive" : "text-success"}`}>{formatEGP(Math.abs(r.balance))}</b>
              <span className={`rounded px-1.5 text-[11px] ${zero ? "bg-muted text-muted-foreground" : r.balance < 0 ? "bg-destructive/10 text-destructive" : "bg-success/10 text-success"}`}>
                {zero ? "لا حركة" : r.balance < 0 ? "صرف" : "دخّل"}</span>
            </span>
          </div>
        );
      })}
      <div className="mt-1 flex justify-between border-t pt-1.5 font-semibold"><span>المحفظة كلها</span><span className={`tabular-nums ${total < 0 ? "text-destructive" : ""}`}>{formatEGP(total)}</span></div>
    </div>
  );
}
