import { formatEGP } from "@/lib/format";
import { allowedNow, usedPct, type AccountUsage } from "@/lib/vesselAccounts";

/** green up to 70 %, amber from 70 %, red from 90 % */
export function limitTone(pct: number | null): "ok" | "warn" | "bad" | "none" {
  if (pct == null) return "none";
  return pct >= 90 ? "bad" : pct >= 70 ? "warn" : "ok";
}
const BAR = { ok: "bg-success", warn: "bg-warning", bad: "bg-destructive", none: "bg-muted" } as const;
const TXT = { ok: "text-success", warn: "text-warning", bad: "text-destructive", none: "text-muted-foreground" } as const;

/** the one-line summary of a vessel's accounts (shown while the vessel row is closed) */
export function limitSummary(list: AccountUsage[]) {
  let available = 0, anyLimited = false, near = 0, full = 0;
  for (const u of list) {
    const left = allowedNow(u);
    if (left != null) { anyLimited = true; available += left; if (left === 0) full++; }
    const worst = Math.max(usedPct(Number(u.sent_today), u.daily_limit) ?? 0, usedPct(Number(u.sent_month), u.monthly_limit) ?? 0);
    if (worst >= 90) near++;
  }
  return { accounts: list.length, available: anyLimited ? Math.round(available * 100) / 100 : null, near, full };
}

function LimitBar({ label, sent, limit }: { label: string; sent: number; limit: number | null }) {
  const pct = usedPct(sent, limit);
  const tone = limitTone(pct);
  if (pct == null) return <div className="text-[11px] text-muted-foreground">{label}: اتبعت {formatEGP(sent)} — من غير ليميت</div>;
  return (
    <div>
      <div className="flex justify-between text-xs"><span>{label}</span><span className={`tabular-nums font-semibold ${TXT[tone]}`}>{pct}%</span></div>
      <div className="my-1 h-2 overflow-hidden rounded bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className={`h-full ${BAR[tone]}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="text-[11px] text-muted-foreground tabular-nums">{formatEGP(sent)} من {formatEGP(Number(limit))} · فاضل {formatEGP(Math.max(0, Number(limit) - sent))}</div>
    </div>
  );
}

/** «٦ عمليات إرسال النهارده · آخر واحدة 11:20 ص» (Cairo time); null when the server doesn't send the numbers yet */
export function opsLine(u?: Pick<AccountUsage, "sent_count_today" | "last_sent_at"> | null): string | null {
  if (!u || u.sent_count_today == null) return null;
  const n = Number(u.sent_count_today);
  const t = u.last_sent_at ? new Date(u.last_sent_at).toLocaleTimeString("ar-EG", { timeZone: "Africa/Cairo", hour: "numeric", minute: "2-digit" }) : null;
  const head = n === 0 ? "مفيش عمليات إرسال النهارده" : n === 1 ? "عملية إرسال واحدة النهارده" : `${n} عمليات إرسال النهارده`;
  return t ? `${head} · آخر عملية ${t}` : head;
}

/** one open account: who, its balance, the two limit bars and what can be sent now */
export function AccountLimitRow({ holder, number, balance, usage, active = true, onPick, testId }: {
  holder: string; number?: string | null; balance: number; usage?: AccountUsage; active?: boolean; onPick?: () => void; testId?: string;
}) {
  const left = usage ? allowedNow(usage) : null;
  const ops = opsLine(usage);
  const limited = !!usage && (usage.daily_limit != null || usage.monthly_limit != null);
  return (
    <div className={`rounded-xl border border-border bg-card p-3 ${active ? "" : "opacity-60"} ${onPick ? "cursor-pointer hover:bg-primary/5" : ""}`}
      role={onPick ? "button" : undefined} tabIndex={onPick ? 0 : undefined} onClick={onPick}
      onKeyDown={onPick ? (e) => { if (e.key === "Enter") onPick(); } : undefined}
      title={onPick ? "اضغط تشوف حركات الرقم ده" : undefined} data-testid={testId}>
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 font-bold text-primary">{(holder || "؟").trim().charAt(0)}</div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{holder}</div>
          {number ? <div className="text-xs text-muted-foreground" dir="ltr" style={{ textAlign: "right" }}>{number}</div> : null}
        </div>
        <div className="text-end">
          <div className="text-[11px] text-muted-foreground">رصيد الرقم</div>
          <div className={`tabular-nums font-bold ${balance < 0 ? "text-destructive" : ""}`}>{formatEGP(balance)}</div>
        </div>
      </div>
      {limited && usage && (
        <>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <LimitBar label="النهارده" sent={Number(usage.sent_today)} limit={usage.daily_limit} />
            <LimitBar label="الشهر ده" sent={Number(usage.sent_month)} limit={usage.monthly_limit} />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
          <div className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs ${left === 0 ? "bg-destructive/10 text-destructive" : "bg-success/10 text-success"}`} data-testid="allowed-now">
            المتاح تبعته دلوقتي: <b className="tabular-nums">{left == null ? "مفتوح" : formatEGP(left)}</b>
          </div>
          {ops && <div className="inline-flex items-center rounded-lg bg-accent/10 px-2.5 py-1 text-xs text-accent" data-testid="ops-line">{ops}</div>}
          </div>
        </>
      )}
    </div>
  );
}

/** «5 حساب · المتاح دلوقتي 300,000 · 1 قرّب يخلص» — under the vessel's name while it is closed */
export function LimitSummaryLine({ list }: { list: AccountUsage[] }) {
  const s = limitSummary(list);
  if (s.available == null) return null;
  return (
    <span className="flex flex-wrap items-center gap-x-2 text-[11px] font-normal text-muted-foreground" data-testid="limit-summary">
      <span>المتاح تبعته دلوقتي: <b className="tabular-nums text-foreground">{formatEGP(s.available)}</b></span>
      {s.full > 0 && <span className="text-destructive">{s.full} خلّص ليميته</span>}
      {s.near > s.full && <span className="text-warning">{s.near - s.full} قرّب يخلص</span>}
    </span>
  );
}

function MiniLimit({ sent, limit }: { sent: number; limit: number | null }) {
  const pct = usedPct(sent, limit);
  const tone = limitTone(pct);
  if (pct == null) return <span className="text-[11px] text-muted-foreground">من غير ليميت</span>;
  return (
    <span className="flex items-center gap-1.5">
      <span className="h-1.5 w-16 overflow-hidden rounded bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <span className={`block h-full ${BAR[tone]}`} style={{ width: `${pct}%` }} />
      </span>
      <span className={`tabular-nums text-[11px] font-semibold ${TXT[tone]}`}>{pct}%</span>
    </span>
  );
}

/** compact per-account table shown while the vessel is closed: number · النهارده · الشهر ده · المتاح */
export function AccountLimitTable({ rows }: { rows: { key: string; holder: string; number?: string | null; active?: boolean; usage?: AccountUsage }[] }) {
  const shown = rows.filter((r) => r.usage && (r.usage.daily_limit != null || r.usage.monthly_limit != null));
  if (!shown.length) return null;
  const grid = "grid grid-cols-[minmax(0,1.6fr)_1fr_1fr_auto] items-center gap-x-3";
  return (
    <div className="text-xs font-normal" data-testid="limit-table" role="table">
      <div className={`${grid} py-1 text-muted-foreground`} role="row">
        <span role="columnheader">الرقم</span><span role="columnheader">النهارده</span><span role="columnheader">الشهر ده</span><span role="columnheader" className="text-end">المتاح</span>
      </div>
      {shown.map((r) => {
        const u = r.usage as AccountUsage;
        const left = allowedNow(u);
        return (
          <div key={r.key} role="row" className={`${grid} border-t border-border/60 py-1 ${r.active === false ? "opacity-60" : ""}`}>
            <span role="cell" className="truncate">
              <span className="font-semibold">{r.holder}</span>
              {r.number ? <span className="ms-1 text-muted-foreground" dir="ltr">{r.number}</span> : null}
              {r.active === false && <span className="ms-1 rounded bg-muted px-1 text-[10px]">موقوف</span>}
              {opsLine(u) && <span className="block text-[10px] text-muted-foreground">{opsLine(u)}</span>}
            </span>
            <span role="cell"><MiniLimit sent={Number(u.sent_today)} limit={u.daily_limit} /></span>
            <span role="cell"><MiniLimit sent={Number(u.sent_month)} limit={u.monthly_limit} /></span>
            <span role="cell" className={`text-end tabular-nums font-semibold ${left === 0 ? "text-destructive" : ""}`}>{left == null ? "مفتوح" : formatEGP(left)}</span>
          </div>
        );
      })}
    </div>
  );
}
