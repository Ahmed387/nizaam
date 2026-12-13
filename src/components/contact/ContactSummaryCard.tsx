import type { ReactNode } from "react";
import { formatEGP } from "@/lib/format";
import type { SideOverview } from "@/lib/ledger";
import { netKind, netOf, netTone } from "@/lib/netBalance";
import { MetricHint } from "@/components/ui/MetricHint";
import { PermCard } from "@/contexts/PermCustomize";
import type { MoveSummary, MoveTab } from "@/lib/contactMoveTabs";

/**
 * The top of the contact file in ONE card (owner 2026-12-13 «نفذ» on the picture): the account's ONE balance (مدين / دائن,
 * same rule as `ContactBalanceHeader`), the branch chips (`scope`), four small figures of the period on screen — المبيعات ·
 * المقبوضات · المشتريات · المدفوعات (from the movements table, `moveSummary`; a click opens that tab) — and one line of
 * extras under them (`footer`: notes, e-invoice buyer data, last movement …). Replaces the separate info / scope / balance cards.
 */
const STATS: { key: Exclude<MoveTab, "all" | "other" | "sale_returns" | "purchase_returns">; label: string; icon: string; unit: string; meaning: string; source: string; formula: string }[] = [
  { key: "sales", label: "المبيعات", icon: "🧾", unit: "فاتورة", meaning: "فواتير البيع لهذا الحساب في الفترة والفرع المعروضين.", source: "حركات الحساب (فواتير البيع)", formula: "مجموع قيمة فواتير البيع النشطة" },
  { key: "receipts", label: "المقبوضات", icon: "⬇", unit: "سند", meaning: "المبالغ التي استلمناها منه (سندات قبض) في الفترة.", source: "حركات الحساب (سندات القبض)", formula: "مجموع سندات القبض" },
  { key: "purchases", label: "المشتريات", icon: "📦", unit: "فاتورة", meaning: "فواتير الشراء منه في الفترة والفرع المعروضين.", source: "حركات الحساب (فواتير الشراء)", formula: "مجموع قيمة فواتير الشراء النشطة" },
  { key: "payments", label: "المدفوعات", icon: "⬆", unit: "سند", meaning: "المبالغ التي دفعناها له (سندات صرف) في الفترة.", source: "حركات الحساب (سندات الصرف)", formula: "مجموع سندات الصرف" },
];

export function ContactSummaryCard({ customer, supplier, scopeLabel, scope, summary, onOpenTab, footer }: {
  customer: SideOverview | null; supplier: SideOverview | null; scopeLabel: string; scope: ReactNode;
  summary: MoveSummary | null; onOpenTab: (t: MoveTab) => void; footer?: ReactNode;
}) {
  const net = netOf(customer?.balance, supplier?.balance);
  const kind = netKind(net);
  const tone = kind === "zero" ? "border-muted-foreground/40" : kind === "debit" ? "border-success" : "border-destructive";
  return (
    <div className={`card-elevated mb-4 border-r-4 p-4 ${tone}`} data-testid="contact-summary">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
        <div className="min-w-[17rem]" data-testid="account-balance">
          <div className="text-sm font-semibold text-muted-foreground">الرصيد الحالى — {scopeLabel}</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold tabular-nums" dir="ltr">{kind === "zero" ? "0" : formatEGP(Math.abs(net))}</span>
          </div>
          <span className={`mt-1 inline-block rounded-full px-3 py-0.5 text-sm font-bold ${netTone(net)} ${kind === "debit" ? "bg-success/10" : kind === "credit" ? "bg-destructive/10" : "bg-muted"}`}>
            {kind === "zero" ? "مسدد" : kind === "debit" ? "مدين — لنا لديه" : "دائن — علينا له"}
          </span>
          <div className="mt-3 flex flex-wrap items-center gap-1.5" data-testid="contact-scope">{scope}</div>
        </div>
        <div className="grid min-w-[18rem] flex-1 grid-cols-2 gap-2 lg:grid-cols-4" data-testid="contact-stats">
          {STATS.map((s) => (
            <PermCard key={s.key} label={s.label}>
              <button type="button" onClick={() => onOpenTab(s.key)} data-testid={`cs-${s.key}`}
                className="w-full rounded-xl border bg-muted/30 px-3 py-2.5 text-right transition-colors hover:border-primary/50 hover:bg-primary/5">
                <div className="flex items-center justify-between gap-1 text-xs font-semibold text-muted-foreground">
                  <span>{s.icon} {s.label}</span>
                  <span onClick={(e) => e.stopPropagation()}><MetricHint meaning={s.meaning} source={s.source} formula={s.formula} /></span>
                </div>
                <div className="mt-0.5 text-lg font-extrabold tabular-nums">{summary ? formatEGP(summary[s.key].amount) : "…"}</div>
                <div className="text-[11px] text-muted-foreground">{summary ? `${summary[s.key].count.toLocaleString("en-US")} ${s.unit}` : ""}</div>
              </button>
            </PermCard>
          ))}
        </div>
      </div>
      {footer && <div className="mt-3 flex flex-wrap items-start gap-x-5 gap-y-2 border-t border-dashed pt-2.5 text-xs text-muted-foreground" data-testid="contact-footer">{footer}</div>}
    </div>
  );
}
