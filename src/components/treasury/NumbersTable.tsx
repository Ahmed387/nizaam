import { Fragment, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { PermTable } from "@/components/PermTable";
import { moveDate, moveTime, type NumberMove } from "@/lib/sharedNumbers";
import { limitBind, type AccountPeriod } from "./AccountLimits";
import type { AccountUsage } from "@/lib/vesselAccounts";

export type NumberRow = {
  key: string;
  holder: string;
  number?: string | null;
  active: boolean;
  shared: boolean;
  /** the balance shown: the whole number when shared, else this branch's */
  balance: number;
  /** this branch's share, shown under a shared number's balance */
  branchShare?: number | null;
  period: AccountPeriod;
  usage?: AccountUsage;
  move?: NumberMove;
};

const n0 = (n: number) => Math.round(n).toLocaleString("en-US");
const n2 = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/**
 * The numbers of one vessel (owner design 2026-12-08, «تمام» + «هنزود التاريخ جنب التوقيت»; 2026-12-09 one column «الرصيد / المتاح»):
 * الرقم · الرصيد / المتاح · دخل · خرج · العمولة · الحالة · «آخر حركة» (الفرع · التاريخ · التوقيت · المبلغ · المستخدم). The arrow of a row opens that
 * number's card under it (`renderCard`).
 */
export function NumbersTable({ rows, open, onToggle, renderCard, branchWord, icon: Icon }: {
  rows: NumberRow[];
  open: Set<string>;
  onToggle: (key: string) => void;
  renderCard: (row: NumberRow) => ReactNode;
  /** «شلبى» — the branch of the page, for «منه شلبى» */
  branchWord: string;
  icon: ComponentType<{ className?: string }>;
}) {
  // the card of an open number keeps the width you can see, also when the table scrolls sideways on a small screen
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState<number | null>(null);
  useEffect(() => {
    const el = wrap.current; if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setW(el.clientWidth)); ro.observe(el); setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const short = (b?: string | null) => (b ?? "").replace(/\s+/g, " ").trim();
  /** «معرض سكة تلة» → «سكة تلة», «مكتب ومخزن شلبى» → «شلبى» (the full name stays in the hover title) */
  const brief = (b?: string | null) => short(b).replace(/^(مكتب ومخزن|معرض|فرع)\s+/, "").replace(/\s+مجمع المحاكم$/, "") || short(b);
  const th = "px-1.5 py-1.5 font-semibold whitespace-nowrap";
  const td = "px-1.5 py-2 text-center tabular-nums whitespace-nowrap";
  const lm = "bg-primary/5 text-primary";
  return (
    <div ref={wrap} className="overflow-x-auto" data-wide="" data-testid="numbers-table">
      <PermTable noFilter noResize permTable="vessel_numbers" className="w-full min-w-[860px] text-xs [&_td]:!whitespace-nowrap [&_th]:!whitespace-nowrap" data-no-row-menu>
        <thead>
          <tr className="text-muted-foreground">
            <th rowSpan={2} className={`${th} text-start`}>الرقم</th>
            <th rowSpan={2} className={th}>الرصيد / المتاح</th>
            <th rowSpan={2} className={th}>دخل</th>
            <th rowSpan={2} className={th}>خرج</th>
            <th rowSpan={2} className={th}>العمولة</th>
            <th rowSpan={2} className={th}>الحالة</th>
            <th colSpan={5} className={`${th} ${lm} rounded-t-md text-center`} data-testid="last-move-head">آخر حركة</th>
          </tr>
          <tr className="text-muted-foreground border-b border-border">
            <th className={`${th} ${lm}`}>الفرع</th>
            <th className={`${th} ${lm}`}>التاريخ</th>
            <th className={`${th} ${lm}`}>التوقيت</th>
            <th className={`${th} ${lm}`}>المبلغ</th>
            <th className={`${th} ${lm}`}>المستخدم</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const b = r.usage ? limitBind(r.usage) : null;
            // the sending limit allows less than the balance → say so on hover (the column stays one number)
            const limitNote = b && b.left != null && b.by !== "balance" && r.balance > 0 && b.left < r.balance - 0.01
              ? `المتاح للإرسال الآن ${n2(b.left)} — ${b.note ?? (b.by === "month" ? "الحد الشهري" : "الحد اليومي")}` : null;
            const isOpen = open.has(r.key);
            const m = r.move;
            const amt = m?.last_amount == null ? null : Number(m.last_amount);
            const toggle = () => onToggle(r.key);
            return (
              <Fragment key={r.key}>
                <tr className={`border-b border-border/60 ${r.active ? "" : "opacity-60"} ${isOpen ? "bg-muted/30" : ""}`} data-testid={`number-row-${r.key}`}>
                  <td className="px-1.5 py-2 text-start">
                    <span className="flex min-w-0 items-center gap-1.5" title={r.number ? `${r.holder} ${r.number}` : r.holder}>
                      <button type="button" onClick={toggle} aria-expanded={isOpen} data-testid={`number-toggle-${r.key}`}
                        title={isOpen ? "أغلق تفاصيل الرقم" : "افتح تفاصيل الرقم"} className="shrink-0 rounded p-0.5 hover:bg-muted">
                        <ChevronDown className={`h-4 w-4 transition-transform ${isOpen ? "" : "rotate-90"}`} />
                      </button>
                      <Icon className="h-4 w-4 shrink-0 text-primary" />
                      <span className="min-w-0">
                        <span className="block max-w-[125px] truncate font-semibold">{r.holder}{!r.active && <span className="ms-1 rounded bg-muted px-1 text-[10px] font-normal">موقوف</span>}</span>
                        {r.number ? <span className="block text-muted-foreground tabular-nums" dir="ltr" style={{ textAlign: "right" }}>{r.number}</span> : null}
                      </span>
                    </span>
                  </td>
                  {/* owner «طبق» 2026-12-09: ONE column — the number's balance is what is available (a shared number = the whole wallet);
                      a sending limit below it shows as ⓘ, each branch's part is in the number's card */}
                  <td className={td} data-testid="number-balance"
                    title={limitNote ?? (r.shared ? "رصيد المحفظة كلها (رقم مشترك) — تفاصيل كل فرع في بطاقة الرقم" : undefined)}>
                    <span className={`font-semibold ${r.balance < 0 ? "text-destructive" : ""}`}>{n2(r.balance)}</span>
                    {limitNote && <span className="ms-1 cursor-help text-warning" data-testid="number-limit">ⓘ</span>}
                  </td>
                  <td className={`${td} text-success`}>{n0(r.period.income)}</td>
                  <td className={`${td} text-destructive`}>{n0(r.period.expense)}</td>
                  <td className={td}>{r.period.feeCount ? n0(r.period.fee) : "—"}</td>
                  <td className={td}>
                    {r.shared
                      ? <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary" data-testid="number-scope">مشترك</span>
                      : <span className="inline-block max-w-[110px] truncate rounded bg-warning/15 px-1.5 py-0.5 align-middle text-[11px] text-warning" data-testid="number-scope"
                          title={`مخصص لـ ${short(m?.scope_branch_name ?? branchWord)}`}>مخصص لـ {brief(m?.scope_branch_name ?? branchWord)}</span>}
                  </td>
                  <td className={td} data-testid="last-branch" title={short(m?.last_branch_name) || undefined}>
                    <span className="inline-block max-w-[95px] truncate align-middle">{brief(m?.last_branch_name) || "—"}</span>
                  </td>
                  <td className={td} data-testid="last-date">{m?.last_at || m?.last_date ? moveDate(m) : "—"}</td>
                  <td className={td} data-testid="last-time">{moveTime(m)}</td>
                  <td className={`${td} ${amt == null ? "" : amt < 0 ? "text-destructive" : "text-success"}`} data-testid="last-amount" dir="ltr">
                    {amt == null ? "—" : `${amt < 0 ? "−" : "+"}${n0(Math.abs(amt))}`}
                  </td>
                  <td className="px-2 py-2 text-center" data-testid="last-user" title={m?.last_user ?? undefined}>
                    <span className="inline-block max-w-[95px] truncate align-middle">{m?.last_user ?? "—"}</span>
                  </td>
                </tr>
                {isOpen && (
                  <tr className="border-b border-border bg-muted/30" data-testid={`number-card-${r.key}`}>
                    <td colSpan={11} className="px-0 py-3 !whitespace-normal">
                      <div className="sticky right-2" style={w ? { width: Math.max(0, w - 40) } : undefined}>{renderCard(r)}</div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </PermTable>
    </div>
  );
}
