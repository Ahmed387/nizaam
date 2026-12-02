import { formatEGP } from "@/lib/format";
import { allowedNow, usedPct, type AccountUsage } from "@/lib/vesselAccounts";

/** green up to 70 %, amber 70–90 %, red from 90 % */
export function limitTone(pct: number | null): "ok" | "warn" | "danger" | "none" {
  if (pct == null) return "none";
  return pct >= 90 ? "danger" : pct >= 70 ? "warn" : "ok";
}
const FILL = { ok: "bg-success", warn: "bg-warning", danger: "bg-destructive", none: "bg-muted-foreground/40" } as const;
const TEXT = { ok: "text-success", warn: "text-warning", danger: "text-destructive", none: "text-muted-foreground" } as const;

type U = Pick<AccountUsage, "daily_limit" | "monthly_limit" | "sent_today" | "sent_month">;

/** one line for a vessel that is closed: how many numbers, the tightest use of the day / month, and what can be sent now */
export function limitSummary(list: U[]) {
  const withLimit = list.filter((u) => u.daily_limit != null || u.monthly_limit != null);
  const worst = (pick: (u: U) => number | null) => withLimit.reduce<number | null>((m, u) => { const p = pick(u); return p == null ? m : m == null ? p : Math.max(m, p); }, null);
  const todayPct = worst((u) => usedPct(Number(u.sent_today), u.daily_limit));
  const monthPct = worst((u) => usedPct(Number(u.sent_month), u.monthly_limit));
  let left: number | null = null;
  let open = false;                         // some number has no limit at all
  for (const u of list) { const a = allowedNow(u); if (a == null) open = true; else left = (left ?? 0) + a; }
  return { count: list.length, todayPct, monthPct, left, open };
}

/** the thin bar of a closed vessel (no numbers, only the worst use) */
export function MiniBar({ pct, label }: { pct: number | null; label: string }) {
  const tone = limitTone(pct);
  return (
    <span className="inline-flex items-center gap-1" title={pct == null ? `${label}: من غير ليميت` : `${label}: ${pct}% من الليميت (أعلى رقم)`}>
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <span className="h-1.5 w-14 rounded-full bg-muted overflow-hidden"><span className={`block h-full ${FILL[tone]}`} style={{ width: `${pct ?? 0}%` }} /></span>
      {pct != null && <span className={`text-[11px] tabular-nums ${TEXT[tone]}`}>{Math.round(pct)}%</span>}
    </span>
  );
}

function Meter({ label, sent, limit }: { label: string; sent: number; limit: number | null }) {
  const pct = usedPct(sent, limit);
  if (pct == null) return <div className="text-[11px] text-muted-foreground">{label}: اتبعت {formatEGP(sent)} — من غير ليميت</div>;
  const tone = limitTone(pct);
  return (
    <div data-testid="limit-meter" data-tone={tone}>
      <div className="flex justify-between text-xs"><span>{label}</span><span className={`tabular-nums font-semibold ${TEXT[tone]}`}>{Math.round(pct)}%</span></div>
      <div className="my-1 h-2 rounded-full bg-muted overflow-hidden"><div className={`h-full ${FILL[tone]}`} style={{ width: `${pct}%` }} /></div>
      <div className="text-[11px] text-muted-foreground tabular-nums">{formatEGP(sent)} من {formatEGP(Number(limit))} · فاضل {formatEGP(Math.max(0, Number(limit) - sent))}</div>
    </div>
  );
}

/** the open number: two bars side by side + ONE chip with what can be sent now */
export function AccountLimits({ u }: { u: U }) {
  const left = allowedNow(u);
  const hasLimit = u.daily_limit != null || u.monthly_limit != null;
  return (
    <div className="mt-2">
      {hasLimit && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Meter label="النهارده" sent={Number(u.sent_today)} limit={u.daily_limit} />
          <Meter label="الشهر ده" sent={Number(u.sent_month)} limit={u.monthly_limit} />
        </div>
      )}
      <div className={`${hasLimit ? "mt-2" : ""} inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs ${left === 0 ? "bg-destructive/10 text-destructive" : "bg-success/10 text-success"}`} data-testid="limit-left">
        المتاح تبعته دلوقتي: <b className="tabular-nums">{left == null ? "مفتوح (من غير ليميت)" : formatEGP(left)}</b>
      </div>
    </div>
  );
}
