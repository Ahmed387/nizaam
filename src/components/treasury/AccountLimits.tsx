import type { ComponentType } from "react";
import { ArrowLeftRight, Banknote, CalendarClock, CircleCheck, CircleSlash, CreditCard, Landmark, RefreshCw, Smartphone, Tag, Wallet } from "lucide-react";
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

/** the icon of a vessel's kind (owner 2026-12-03 answer «أ»): a phone wallet, InstaPay, a bank, a card gateway, cash */
export function vesselIcon(method: string, label = ""): ComponentType<{ className?: string }> {
  const t = `${method} ${label}`.toLowerCase();
  if (/cash|نقد|كاش \(|الدرج/.test(t) && !/vodafone|فودافون|wallet|محفظ/.test(t)) return Banknote;
  if (/vodafone|etisalat|orange|we_|wallet|فودافون|اتصالات|أورانج|اورانج|محفظ/.test(t)) return Smartphone;
  if (/insta|انستا|إنستا/.test(t)) return ArrowLeftRight;
  if (/bank|بنك/.test(t)) return Landmark;
  if (/paymob|visa|card|فيزا|بايموب/.test(t)) return CreditCard;
  if (/virtual|خصوم|عروض/.test(t)) return Tag;
  return Wallet;
}

/** what a number did in the period of the filter (its own till rows) */
export type AccountPeriod = { income: number; expense: number; fee: number; feeCount: number };

const AR_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const hoursWord = (n: number) => (n === 1 ? "ساعة" : n === 2 ? "ساعتين" : n <= 10 ? `${n} ساعات` : `${n} ساعة`);
const daysWord = (n: number) => (n === 1 ? "يوم" : n === 2 ? "يومين" : n <= 10 ? `${n} أيام` : `${n} يومًا`);

/** when the limits start again, Cairo time: the day's at midnight, the month's on the 1st (owner 2026-12-03) */
export function renewals(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" })
    .formatToParts(now).map((x) => [x.type, x.value]));
  const y = Number(p.year), m = Number(p.month), d = Number(p.day), h = Number(p.hour) % 24, mi = Number(p.minute);
  const toMidnight = 24 * 60 - (h * 60 + mi);
  const inMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const toFirst = inMonth - d + 1;
  return {
    day: `يتجدد عند منتصف الليل (بعد ${toMidnight < 60 ? `${toMidnight} دقيقة` : hoursWord(Math.floor(toMidnight / 60))})`,
    month: `يتجدد أول ${AR_MONTHS[m % 12]} (بعد ${daysWord(toFirst)})`,
  };
}

/** one open account (owner picture «ب» + 2026-12-03): kind icon · name, number under it · «شغّال / موقوف» · its balance;
 *  what came in / went out / its fees in the period; the two limit bars with when each starts again; what can be sent now
 *  and why; the sends of today and the last one */
export function AccountLimitRow({ holder, number, balance, usage, active = true, onPick, testId, icon: Icon = Wallet, period, now }: {
  holder: string; number?: string | null; balance: number; usage?: AccountUsage; active?: boolean; onPick?: () => void; testId?: string;
  icon?: ComponentType<{ className?: string }>; period?: AccountPeriod; now?: Date;
}) {
  const b = usage ? limitBind(usage) : null;
  const left = b ? b.left : null;
  const ops = opsLine(usage);
  const chip = left === 0 || b?.tone === "bad" ? "bg-destructive/10 text-destructive" : b?.tone === "warn" ? "bg-warning/10 text-warning" : "bg-success/10 text-success";
  const limited = !!usage && (usage.daily_limit != null || usage.monthly_limit != null);
  const r = renewals(now);
  const stat = "rounded-lg bg-muted/60 px-2.5 py-1.5";
  return (
    <div className={`rounded-xl border border-border bg-card p-3 ${active ? "" : "opacity-70"} ${onPick ? "cursor-pointer hover:bg-primary/5" : ""}`}
      role={onPick ? "button" : undefined} tabIndex={onPick ? 0 : undefined} onClick={onPick}
      onKeyDown={onPick ? (e) => { if (e.key === "Enter") onPick(); } : undefined}
      title={onPick ? "اضغط لعرض حركات هذا الرقم" : undefined} data-testid={testId}>
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary" data-testid="account-icon"><Icon className="h-5 w-5" /></div>
        <div className="min-w-0 flex-1 text-start">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate font-semibold">{holder}</span>
            {active
              ? <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-[11px] text-success" data-testid="account-state"><CircleCheck className="h-3 w-3" />شغّال</span>
              : <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground" data-testid="account-state"><CircleSlash className="h-3 w-3" />موقوف</span>}
          </div>
          {number ? <div className="text-xs text-muted-foreground tabular-nums" dir="ltr" style={{ textAlign: "right" }}>{number}</div> : null}
        </div>
        <div className="text-end">
          <div className="text-[11px] text-muted-foreground">رصيد الرقم</div>
          <div className={`tabular-nums font-bold ${balance < 0 ? "text-destructive" : ""}`}>{formatEGP(balance)}</div>
        </div>
      </div>
      {/* the card takes the whole width (owner 2026-12-03 «البوكس واخد عرض الشاشة»): on a wide screen the period figures and
          the two limit bars sit side by side in one row; on a narrow one they stack */}
      <div className="mt-3 grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]">
      {period && (
        <div className="grid grid-cols-3 gap-2 text-center" data-testid="account-period">
          <div className={stat}><div className="text-[11px] text-muted-foreground">دخل الفترة</div><div className="tabular-nums font-semibold text-success">{num(period.income)}</div></div>
          <div className={stat}><div className="text-[11px] text-muted-foreground">خرج الفترة</div><div className="tabular-nums font-semibold text-destructive">{num(period.expense)}</div></div>
          <div className={stat}><div className="text-[11px] text-muted-foreground">العمولة</div><div className="tabular-nums font-semibold">{period.feeCount ? <>{num(period.fee)} <span className="text-[10px] font-normal text-muted-foreground">({period.feeCount} عملية)</span></> : "—"}</div></div>
        </div>
      )}
      {limited && usage && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <LimitBar label="اليوم" sent={Number(usage.sent_today)} limit={usage.daily_limit} />
            {usage.daily_limit != null && <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground" data-testid="renew-day"><RefreshCw className="h-3 w-3" />{r.day}</div>}
          </div>
          <div>
            <LimitBar label="هذا الشهر" sent={Number(usage.sent_month)} limit={usage.monthly_limit} />
            {usage.monthly_limit != null && <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground" data-testid="renew-month"><CalendarClock className="h-3 w-3" />{r.month}</div>}
          </div>
        </div>
      )}
      </div>
      {usage && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <div className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs ${chip}`} data-testid="allowed-now">
            المتاح للإرسال الآن: <b className="tabular-nums">{left == null ? "مفتوح" : formatEGP(left)}</b>
          </div>
          {b?.note && <span className={`text-[11px] ${left === 0 ? "text-destructive" : "text-warning"}`} data-testid="allowed-why">{b.note}</span>}
          {ops && <div className="inline-flex items-center rounded-lg bg-accent/10 px-2.5 py-1 text-xs text-accent" data-testid="ops-line">{ops}</div>}
        </div>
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
  const ld = u.daily_limit != null ? Number(u.daily_limit) - Number(u.sent_today) : null;
  const lm = u.monthly_limit != null ? Number(u.monthly_limit) - Number(u.sent_month) : null;
  const byLimit = allowedNow(u);
  // owner 2026-12-03 «ايوة»: nothing can be sent above what the number holds — its balance in the whole company (one wallet)
  const bal = u.balance == null ? null : Math.max(0, Math.round(Number(u.balance) * 100) / 100);
  const left = byLimit == null ? bal : bal == null ? byLimit : Math.min(byLimit, bal);
  if (left == null) return { left, pct: null as number | null, tone: "none" as const, note: null as string | null, by: null as null | "day" | "month" | "balance" };
  const month = ld == null || (lm != null && lm < ld);
  const pct = byLimit == null ? null : month ? usedPct(Number(u.sent_month), u.monthly_limit) : usedPct(Number(u.sent_today), u.daily_limit);
  const byBal = bal != null && (byLimit == null || bal < byLimit);
  const by = byBal ? ("balance" as const) : month ? ("month" as const) : ("day" as const);
  const note = by === "balance"
    ? (left === 0 ? "رصيد الرقم صفر — لا يمكن الإرسال منه" : `رصيد الرقم هو الحاكم (${num(bal as number)})`)
    : left === 0
      ? (month ? "استُنفد حد الشهر — يعود أول الشهر القادم" : "استُنفد حد اليوم — يعود غدًا")
      : month && ld != null ? "الحد الشهري هو الحاكم" : null;
  const tone = left === 0 ? ("bad" as const) : by === "balance" ? (limitTone(pct) === "bad" ? ("bad" as const) : ("warn" as const)) : limitTone(pct);
  return { left, pct, tone, note, by };
}

/** the order of the closed table: no limit first, then the most that can be sent, a stopped number last */
export function byAvailable<T extends { active?: boolean; usage?: AccountUsage }>(rows: T[]): T[] {
  const rank = (r: T) => {
    if (r.active === false) return -2;
    const l = r.usage ? limitBind(r.usage).left : null;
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

/** compact per-account table shown while the vessel is closed (owner picture «ج» + 2026-12-03): kind icon · name, number
 *  under it · its balance · in / out / fees of the period · a bar for today and this month · المتاح (the most first) */
export function AccountLimitTable({ rows, icon: Icon = Wallet }: {
  rows: { key: string; holder: string; number?: string | null; active?: boolean; usage?: AccountUsage; balance?: number; period?: AccountPeriod }[];
  icon?: ComponentType<{ className?: string }>;
}) {
  const shown = byAvailable(rows.filter((r) => r.usage && (r.usage.daily_limit != null || r.usage.monthly_limit != null)));
  if (!shown.length) return null;
  const grid = "grid grid-cols-[minmax(0,1.7fr)_0.8fr_0.8fr_0.8fr_0.6fr_1fr_1fr_0.9fr] items-center gap-x-3";
  return (
    <div className="overflow-x-auto"><div className="min-w-[720px] text-xs font-normal" data-testid="limit-table" role="table">
      <div className={`${grid} py-1 text-muted-foreground`} role="row">
        <span role="columnheader" className="text-start">الرقم</span><span role="columnheader">الرصيد</span><span role="columnheader">دخل</span><span role="columnheader">خرج</span>
        <span role="columnheader">العمولة</span><span role="columnheader">اليوم</span><span role="columnheader">هذا الشهر</span><span role="columnheader" className="text-end">المتاح</span>
      </div>
      {shown.map((r) => {
        const u = r.usage as AccountUsage;
        const b = limitBind(u);
        const p = r.period;
        return (
          <div key={r.key} role="row" className={`${grid} border-t border-border/60 py-1.5 ${r.active === false ? "opacity-60" : ""}`} data-testid={`limit-row-${r.key}`}>
            <span role="cell" className="flex min-w-0 items-center gap-2 text-start" title={r.number ? `${r.holder} ${r.number}` : r.holder}>
              <Icon className="h-4 w-4 shrink-0 text-primary" />
              <span className="min-w-0">
                <span className="block truncate font-semibold">{r.holder}{r.active === false && <span className="ms-1 rounded bg-muted px-1 text-[10px] font-normal">موقوف</span>}</span>
                {r.number ? <span className="block text-muted-foreground tabular-nums" dir="ltr" style={{ textAlign: "right" }}>{r.number}</span> : null}
                {b.note && <span className={`block text-[10px] ${b.left === 0 ? "text-destructive" : "text-warning"}`} data-testid="limit-note">{b.note}</span>}
              </span>
            </span>
            <span role="cell" className={`tabular-nums font-semibold ${Number(r.balance ?? 0) < 0 ? "text-destructive" : ""}`} data-testid="limit-balance">{num(Number(r.balance ?? 0))}</span>
            <span role="cell" className="tabular-nums text-success">{p ? num(p.income) : "—"}</span>
            <span role="cell" className="tabular-nums text-destructive">{p ? num(p.expense) : "—"}</span>
            <span role="cell" className="tabular-nums">{p && p.feeCount ? num(p.fee) : "—"}</span>
            <span role="cell"><MiniLimit label="اليوم" sent={Number(u.sent_today)} limit={u.daily_limit} /></span>
            <span role="cell"><MiniLimit label="هذا الشهر" sent={Number(u.sent_month)} limit={u.monthly_limit} /></span>
            <span role="cell" className={`text-end text-sm tabular-nums font-bold ${AMOUNT[b.tone]}`} data-testid="limit-left">{b.left == null ? "مفتوح" : formatEGP(b.left)}</span>
          </div>
        );
      })}
    </div></div>
  );
}
