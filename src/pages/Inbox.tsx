import { useParams, useSearchParams } from "react-router-dom";
import { AdminLayout, BranchLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/contexts/AuthContext";
import { useInbox } from "@/hooks/useInbox";
import { INBOX_CATS, firstCat, type InboxCat } from "@/lib/inbox";
import ApprovalRequests from "@/pages/admin/ApprovalRequests";
import AdminDiscountApprovals from "@/pages/admin/AdminDiscountApprovals";
import AdminAdvanceApprovals from "@/pages/admin/AdminAdvanceApprovals";
import BelowCostApprovals from "@/pages/admin/BelowCostApprovals";
import PendingDiscountApprovals from "@/pages/branch/PendingDiscountApprovals";
import PendingVoidApprovals from "@/pages/branch/PendingVoidApprovals";
import { BranchRequestsSection, MoneyInSection, OutboxSection, ShiftDiffsSection, StockInSection } from "@/components/inbox/InboxSections";
import { EtaAskSection } from "@/components/inbox/EtaAskSection";
import { ProvisionalInboxSection } from "@/components/inbox/ProvisionalInboxSection";
import { BranchRequestButton } from "@/components/branchRequests/BranchRequestDialog";
import { Inbox as InboxIcon, Send } from "lucide-react";
import { ClosedRequests } from "@/components/inbox/ClosedRequests";

/**
 * «صندوق الوارد» (owner «نفذ» 2026-12-04): «الوارد» = everything waiting for HIS decision, grouped by kind (only the kinds
 * in his remit); «الصادر» = what he sent that still waits. Replaces «طلبات الموافقة», «طلبات الخصم», «طلبات إلغاء الدفعات»
 * and «طلباتي للموافقة» (their old addresses open here). In a branch: that branch only; on the company pages: every branch.
 */
export default function Inbox() {
  const { id: branchId } = useParams<{ id: string }>();
  const { can, isAdmin, isOwner } = useAuth();
  const [params, setParams] = useSearchParams();
  const { who, visible, counts, names, reload } = useInbox(branchId ?? null);
  const Layout: any = branchId ? BranchLayout : AdminLayout;

  const box = params.get("box") === "out" ? "out" : "in";
  const shownCats = INBOX_CATS.filter((c) => visible[c.key]);
  const asked = params.get("cat") as InboxCat | null;
  const cat = asked && visible[asked] ? asked : firstCat(visible, counts);
  const go = (next: Record<string, string>) => setParams({ ...Object.fromEntries(params), ...next }, { replace: true });
  // discounts: the company-wide screen for whoever decides them for the company, else his branch's screen
  const companyDiscounts = can("admin_approvals_discounts.view") && (isAdmin || !branchId);
  // 0345: «الطلبات النشطة / الطلبات الملغاة» (owner / admin) — rejected, cancelled or expired requests leave the active list
  const showClosed = (isOwner || isAdmin) && params.get("view") === "cancelled";

  return (
    <Layout>
      <PageHeader title="صندوق الوارد" subtitle="كل ما ينتظر قرارك في مكان واحد، وما أرسلته ولم يُرد عليه بعد"
        actions={branchId ? <div className="flex flex-wrap gap-2"><BranchRequestButton kind="goods" branchId={branchId} /><BranchRequestButton kind="money" branchId={branchId} /></div> : undefined} />
      {(isOwner || isAdmin) && (
        <div className="mb-4 flex gap-2" role="tablist" aria-label="عرض الطلبات">
          <button type="button" role="tab" aria-selected={!showClosed} onClick={() => go({ view: "active" })} data-testid="requests-active"
            className={`rounded-full border-2 px-5 py-2 text-sm font-bold ${!showClosed ? "border-primary bg-primary text-primary-foreground" : "border-primary/40"}`}>
            الطلبات النشطة
          </button>
          <button type="button" role="tab" aria-selected={showClosed} onClick={() => go({ view: "cancelled" })} data-testid="requests-cancelled"
            className={`rounded-full border-2 px-5 py-2 text-sm font-bold ${showClosed ? "border-destructive bg-destructive text-destructive-foreground" : "border-destructive/40"}`}>
            الطلبات الملغاة
          </button>
        </div>
      )}
      {showClosed ? <ClosedRequests branchName={branchId ? names[branchId] ?? null : null} /> : (
      <Tabs value={box} onValueChange={(v) => go({ box: v })}>
        <TabsList>
          <TabsTrigger value="in" className="gap-1"><InboxIcon className="h-4 w-4" /> الوارد
            {shownCats.reduce((s, c) => s + (counts[c.key] ?? 0), 0) > 0 && <span className="mr-1 rounded-full bg-destructive px-1.5 text-[11px] font-bold text-destructive-foreground" data-testid="inbox-total">{shownCats.reduce((s, c) => s + (counts[c.key] ?? 0), 0)}</span>}
          </TabsTrigger>
          <TabsTrigger value="out" className="gap-1"><Send className="h-4 w-4" /> الصادر</TabsTrigger>
        </TabsList>

        <TabsContent value="in" className="mt-4 space-y-4">
          {!shownCats.length ? (
            <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground" data-testid="inbox-nothing">لا يوجد ما يحتاج قرارك الآن</div>
          ) : (
            <>
              <div className="flex flex-wrap gap-2" data-testid="inbox-cats">
                {shownCats.map((c) => (
                  <button key={c.key} type="button" onClick={() => go({ cat: c.key })} data-testid={`inbox-cat-${c.key}`}
                    className={`rounded-full border px-3 py-1.5 text-sm transition ${cat === c.key ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}>
                    {c.label}
                    {(counts[c.key] ?? 0) > 0 && <span className={`mr-1.5 rounded-full px-1.5 text-[11px] font-bold ${cat === c.key ? "bg-background text-primary" : "bg-destructive text-destructive-foreground"}`}>{counts[c.key]}</span>}
                  </button>
                ))}
              </div>
              <div data-testid={`inbox-body-${cat}`}>
                {cat === "docs" && <ApprovalRequests embedded branchId={branchId ?? null} />}
                {cat === "below_cost" && <BelowCostApprovals />}
                {cat === "discounts" && (companyDiscounts ? <AdminDiscountApprovals embedded /> : <PendingDiscountApprovals embedded branchId={branchId ?? null} />)}
                {cat === "voids" && <PendingVoidApprovals embedded branchId={branchId ?? null} />}
                {cat === "advances" && <AdminAdvanceApprovals embedded />}
                {cat === "branch_requests" && <BranchRequestsSection goodsBranches={who.sendGoodsBranches ?? []} moneyBranches={who.sendMoneyBranches ?? []} branches={names} />}
                {cat === "stock_in" && <StockInSection branchIds={who.stockBranches} branches={names} />}
                {cat === "money_in" && <MoneyInSection branchIds={who.moneyBranches} branches={names} />}
                {cat === "shift_diffs" && <ShiftDiffsSection branchId={branchId ?? null} branches={names} />}
                {cat === "eta" && <EtaAskSection onChange={reload} />}
                {cat === "count_provisional" && <ProvisionalInboxSection onChange={reload} />}
              </div>
            </>
          )}
        </TabsContent>

        <TabsContent value="out" className="mt-4">
          <OutboxSection branchId={branchId ?? null} branches={names} />
        </TabsContent>
      </Tabs>
      )}
    </Layout>
  );
}
