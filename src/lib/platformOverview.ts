/**
 * Platform owner overview (RPC super_platform_overview, 0402) — pure helpers.
 * The overview carries subscriptions, usage counts and health only: no sales or profit of any company.
 */

export interface SetupSteps {
  steps: { key: string; done: boolean }[];
  done: number;
  total: number;
  dismissed?: boolean | null;
}

export interface OverviewTenant {
  id: string;
  name: string;
  slug: string;
  is_suspended: boolean;
  is_test: boolean;
  created_at: string;
  plan: string | null;
  cycle: string | null;
  ends_on: string | null;
  unlimited: boolean;
  days_left: number | null;
  status: string;
  last_login: string | null;
  users: number;
  max_users: number | null;
  branches: number;
  max_branches: number | null;
  tg_owner: boolean;
  tg_group: boolean;
  tg_failed: number;
  eta_error: string | null;
  setup: SetupSteps | null;
}

export interface PlatformOverview {
  month_total: number;
  prev_month_total: number;
  expected_monthly: number;
  expiring_7: number;
  expired: number;
  new_tenants_month: number;
  pending_branch_requests: number;
  chart: { month: string; total: number }[];
  health: {
    bot_ok_at: string | null;
    bot_error: string | null;
    tg_waiting: number;
    tg_failed: number;
    last_daily_report: string | null;
    last_daily_error: string | null;
  };
  tenants: OverviewTenant[];
}

export type AttentionKind =
  | "expired" | "expiring" | "no_login" | "tg_missing" | "tg_failed" | "eta_error" | "near_limit" | "setup_stuck";

export interface AttentionItem {
  tenantId: string;
  tenantName: string;
  kind: AttentionKind;
  text: string;
  severity: "high" | "medium" | "low";
}

const DAY = 86_400_000;

export function daysSince(iso: string | null | undefined, now: Date = new Date()): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.floor((now.getTime() - t) / DAY);
}

/** «آخر دخول» in words: النهارده / امبارح / من N يوم / ماحدش دخل */
export function lastLoginText(iso: string | null | undefined, now: Date = new Date()): string {
  const d = daysSince(iso, now);
  if (d === null) return "لم يدخل أحد بعد";
  if (d <= 0) return "اليوم";
  if (d === 1) return "أمس";
  return `منذ ${d} يوم`;
}

function nearLimit(used: number, max: number | null | undefined): boolean {
  return !!max && max > 0 && used >= max;
}

/** Everything that needs the platform owner, most urgent first. Test and suspended companies are skipped. */
export function attentionItems(tenants: OverviewTenant[], now: Date = new Date()): AttentionItem[] {
  const out: AttentionItem[] = [];
  for (const t of tenants) {
    if (t.is_test || t.is_suspended) continue;
    const add = (kind: AttentionKind, text: string, severity: AttentionItem["severity"]) =>
      out.push({ tenantId: t.id, tenantName: t.name, kind, text, severity });
    if (!t.unlimited && t.days_left !== null && t.days_left < 0) add("expired", `الاشتراك انتهى منذ ${-t.days_left} يوم`, "high");
    else if (!t.unlimited && t.days_left !== null && t.days_left <= 7)
      add("expiring", t.days_left === 0 ? "الاشتراك ينتهي اليوم" : `الاشتراك ينتهي بعد ${t.days_left} يوم`, "high");
    const ageDays = daysSince(t.created_at, now) ?? 0;
    const login = daysSince(t.last_login, now);
    if (login === null ? ageDays >= 3 : login >= 7)
      add("no_login", login === null ? "لم يدخل أحد من الشركة بعد" : `لم يدخل أحد منذ ${login} يوم`, "medium");
    if (t.tg_failed > 0) add("tg_failed", `${t.tg_failed} مستند لم يُرسل على تليجرام`, "medium");
    if (t.eta_error) add("eta_error", "مشكلة في الربط مع منظومة الضرائب", "medium");
    if (!t.tg_owner) add("tg_missing", "تليجرام غير مربوط", "low");
    if (nearLimit(t.users, t.max_users)) add("near_limit", `وصلت إلى حد المستخدمين (${t.users}/${t.max_users})`, "low");
    if (nearLimit(t.branches, t.max_branches)) add("near_limit", `وصلت إلى حد الفروع (${t.branches}/${t.max_branches})`, "low");
    if (t.setup && t.setup.total > 0 && t.setup.done < t.setup.total && ageDays >= 7)
      add("setup_stuck", `«جهّز شركتك» متوقفة عند ${t.setup.done} من ${t.setup.total}`, "low");
  }
  const rank = { high: 0, medium: 1, low: 2 } as const;
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/** Change of this month's collections vs last month, in percent (null when last month was 0). */
export function monthChangePct(month: number, prev: number): number | null {
  if (!prev) return null;
  return Math.round(((month - prev) / prev) * 100);
}

const AR_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
export function monthLabel(ym: string): string {
  const m = Number(ym.slice(5, 7));
  return AR_MONTHS[m - 1] ?? ym;
}

export function subscriptionStatusText(t: Pick<OverviewTenant, "status" | "unlimited" | "days_left">): string {
  if (t.unlimited) return "مفتوح";
  if (t.status === "none") return "بدون اشتراك";
  if (t.days_left !== null && t.days_left < 0) return "منتهي";
  if (t.days_left !== null && t.days_left <= 7) return `متبقٍ ${t.days_left} يوم`;
  return "ساري";
}
