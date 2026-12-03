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

const num = (n: number) => Math.round(n).toLocaleString("en-US");

function LimitBar({ label, sent, limit }: { label: string; sent: number; limit: number | null }) {
  const pct = usedPct(sent, limit);
  const tone = limitTone(pct);
  if (pct == null) return <div className="text-[11px] text-muted-foreground">{label}: أُرسل {formatEGP(sent)} — بلا حد</div>;
  return (
    <div>
      <div className="flex justify-between text-xs"><span>{label}</span><span className={`tabular-nums font-semibold ${TXT[tone]}`}>{Math.round(pct)}%</span></div>
      <div className="my-1 h-2 overflow-hidden rounded bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className={`h-full ${BAR[tone]}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="text-[11px] text-muted-foreground tabular-nums">{num(sent)} من {num(Number(limit))} · المتبقي {num(Math.max(0, Number(limit) - sent))}</div>
    </div>
  );
}

/** «٦ عمليات إرسال النهارده · آخر واحدة 11:20 ص» (Cairo time); null when the server doesn't send the numbers yet */
export function opsLine(u?: Pick<AccountUsage, "sent_count_today" | "last_sent_at"> | null): string | null {
  if (!u || u.sent_count_today == null) return null;
  const n = Number(u.sent_count_today);
  const t = u.last_sent_at ? new Date(u.last_sent_at).toLocaleTimeString("ar-EG", { timeZone: "Africa/Cairo", hour: "numeric", minute: "2-digit" }) : null;
  const head = n === 0 ? "لا توجد عمليات إرسال اليوم" : n === 1 ? "عملية إرسال واحدة اليوم" : `${n} عمليات إرسال اليوم`;
  return t ? `${head} · آخر عملية ${t}` : head;
}

/** one open account: who, its balance, the two limit bars and what can be sent now */
export function AccountLimitRow({ holder, number, balance, usage, active = true, onPick, testId }: {
  holder: string; number?: string | null; balance: number; usage?: AccountUsage; active?: boolean; onPick?: () => void; testId?: string;
}) {
  const b = usage ? limitBind(usage) : null;
  const left = b ? b.left : null;
  const ops = opsLine(usage);
  const chip = left === 0 || b?.tone === "bad" ? "bg-destructive/10 text-destructive" : b?.tone === "warn" ? "bg-warning/10 text-warning" : "bg-success/10 text-success";
  const limited = !!usage && (usage.daily_limit != null || usage.monthly_limit != null);
  return (
    <div className={`rounded-xl border border-border bg-card p-3 ${active ? "" : "opacity-60"} ${onPick ? "cursor-pointer hover:bg-primary/5" : ""}`}
      role={onPick ? "button" : undefined} tabIndex={onPick ? 0 : undefined} onClick={onPick}
      onKeyDown={onPick ? (e) => { if (e.key === "Enter") onPick(); } : undefined}
      title={onPick ? "اضغط لعرض حركات هذا الرقم" : undefined} data-testid={testId}>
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
            <LimitBar label="اليوم" sent={Number(usage.sent_today)} limit={usage.daily_limit} />
            <LimitBar label="هذا الشهر" sent={Number(usage.sent_month)} limit={usage.monthly_limit} />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
          <div className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs ${chip}`} data-testid="allowed-now">
            المتاح للإرسال الآن: <b className="tabular-nums">{left == null ? "مفتوح" : formatEGP(left)}</b>
          </div>
          {b?.note && <span className={`text-[11px] ${left === 0 ? "text-destructive" : "text-warning"}`}>{b.note}</span>}
          {ops && <div className="inline-flex items-center rounded-lg bg-accent/10 px-2.5 py-1 text-xs text-accent" data-testid="ops-line">{ops}</div>}
          </div>
        </>
      )}
    </div>
  );
}

/** «5 حساب · المتاح دلوقتي 300,000 · 1 قارب على الانتهاء» — under the vessel's name while it is closed */
export function LimitSummaryLine({ list }: { list: AccountUsage[] }) {
  const s = limitSummary(list);
  if (s.available == null) return null;
  return (
    <span className="flex flex-wrap items-center gap-x-2 text-[11px] font-normal text-muted-foreground" data-testid="limit-summary">
      <span>المتاح للإرسال الآن: <b className="tabular-nums text-foreground">{formatEGP(s.available)}</b></span>
      {s.full > 0 && <span className="text-destructive">{s.full} استنفد حده</span>}
      {s.near > s.full && <span className="text-warning">{s.near - s.full} قارب على الانتهاء</span>}
    </span>
  );
}

/**
 * What holds a number back now (owner picture 2026-12-03 «ب / ج» + «اعمل الشكل بعد مقترحاتك»): the limit whose remainder is
 * smaller decides «المتاح»; its use colours the amount, and a short note says why when it is not the day's limit.
 */
export function limitBind(u: AccountUsage) {
  const left = allowedNow(u);
  if (left == null) return { left, pct: null as number | null, tone: "none" as const, note: null as string | null };
  const ld = u.daily_limit != null ? Number(u.daily_limit) - Number(u.sent_today) : null;
  const lm = u.monthly_limit != null ? Number(u.monthly_limit) - Number(u.sent_month) : null;
  const month = ld == null || (lm != null && lm < ld);
  const pct = month ? usedPct(Number(u.sent_month), u.monthly_limit) : usedPct(Number(u.sent_today), u.daily_limit);
  const note = left === 0
    ? (month ? "استُنفد حد الشهر — يعود أول الشهر القادم" : "استُنفد حد اليوم — يعود غدًا")
    : month && ld != null ? "الحد الشهري هو الحاكم" : null;
  return { left, pct, tone: left === 0 ? ("bad" as const) : limitTone(pct), note };
}

/** the order of the closed table: no limit first, then the most that can be sent, a stopped number last */
export function byAvailable<T extends { active?: boolean; usage?: AccountUsage }>(rows: T[]): T[] {
  const rank = (r: T) => {
    if (r.active === false) return -2;
    const l = r.usage ? allowedNow(r.usage) : null;
    return l == null ? Number.MAX_SAFE_INTEGER : l;
  };
  return rows.map((r, i) => ({ r, i })).sort((a, b) => rank(b.r) - rank(a.r) || a.i - b.i).map((x) => x.r);
}

/** a bar only, like the owner's picture; the figures and the percent show on hover */
function MiniLimit({ sent, limit, label }: { sent: number; limit: number | null; label: string }) {
  const pct = usedPct(sent, limit);
  const tone = limitTone(pct);
  if (pct == null) return <span className="text-[11px] text-muted-foreground">بلا حد</span>;
  const tip = `${label}: ${formatEGP(sent)} من ${formatEGP(Number(limit))} — ${pct}% · المتبقي ${formatEGP(Math.max(0, Number(limit) - sent))}`;
  return (
    <span className="block h-2 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={tip} title={tip}>
      <span className={`block h-full ${BAR[tone]}`} style={{ width: `${pct}%` }} />
    </span>
  );
}

const AMOUNT = { ok: "", warn: "text-warning", bad: "text-destructive", none: "" } as const;

/** compact per-account table shown while the vessel is closed: الرقم · اليوم · هذا الشهر · المتاح (the most first) */
export function AccountLimitTable({ rows }: { rows: { key: string; holder: string; number?: string | null; active?: boolean; usage?: AccountUsage }[] }) {
  const shown = byAvailable(rows.filter((r) => r.usage && (r.usage.daily_limit != null || r.usage.monthly_limit != null)));
  if (!shown.length) return null;
  const grid = "grid grid-cols-[minmax(0,1.6fr)_1fr_1fr_auto] items-center gap-x-4";
  return (
    <div className="text-xs font-normal" data-testid="limit-table" role="table">
      <div className={`${grid} py-1 text-muted-foreground`} role="row">
        <span role="columnheader" className="text-start">الرقم</span><span role="columnheader">اليوم</span><span role="columnheader">هذا الشهر</span><span role="columnheader" className="text-end">المتاح</span>
      </div>
      {shown.map((r) => {
        const u = r.usage as AccountUsage;
        const b = limitBind(u);
        const short = r.number ? r.number.replace(/\s+/g, "").slice(-4) : null;
        return (
          <div key={r.key} role="row" className={`${grid} border-t border-border/60 py-1.5 ${r.active === false ? "opacity-60" : ""}`} data-testid={`limit-row-${r.key}`}>
            <span role="cell" className="truncate text-start" title={r.number ? `${r.holder} ${r.number}` : r.holder}>
              {short ? <span className="text-muted-foreground" dir="ltr">{short}..</span> : null}
              <span className="ms-1 font-semibold">{r.holder}</span>
              {r.active === false && <span className="ms-1 rounded bg-muted px-1 text-[10px]">موقوف</span>}
              {b.note && <span className={`block text-[10px] ${b.left === 0 ? "text-destructive" : "text-warning"}`} data-testid="limit-note">{b.note}</span>}
              {opsLine(u) && <span className="block text-[10px] text-muted-foreground">{opsLine(u)}</span>}
            </span>
            <span role="cell"><MiniLimit label="اليوم" sent={Number(u.sent_today)} limit={u.daily_limit} /></span>
            <span role="cell"><MiniLimit label="هذا الشهر" sent={Number(u.sent_month)} limit={u.monthly_limit} /></span>
            <span role="cell" className={`text-end text-sm tabular-nums font-bold ${AMOUNT[b.tone]}`} data-testid="limit-left">{b.left == null ? "مفتوح" : formatEGP(b.left)}</span>
          </div>
        );
      })}
    </div>
  );
}
