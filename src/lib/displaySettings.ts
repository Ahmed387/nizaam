/**
 * «البحث والعرض» (owner «طبق» 2026-12-10): one company setting (key `display_settings`, owner / admin) that decides how
 * the lists open — the default period for every page and per page, whether a device remembers the last period, and
 * whether zero balances / quantities are hidden by default. Pure helpers here (tested in displaySettings.test.ts);
 * the value is cached on the device (`ds:v1`) so a page can read it on its first render.
 */
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { saveCompanySetting } from "@/lib/companySettings";
import { isActive, withPeriod, type FilterState } from "@/lib/tableFilter";
import { setAmountDecimals } from "@/lib/format";

export type PeriodKey = "today" | "yesterday" | "last7" | "this_month" | "last_month" | "this_year" | "all";
export type PageKey = "treasury" | "documents" | "statement" | "journal" | "shifts";
export interface DisplaySettings {
  period: PeriodKey;
  pages: Partial<Record<PageKey, PeriodKey>>;
  /** each device opens a page on the last period chosen on it */
  remember: boolean;
  /** «استبعاد الصفر» ticked by default on the accounts and stock lists */
  hideZero: boolean;
  /** rows per page of the long lists (till, documents, accounts, statement, main till) */
  pageSize: 25 | 50 | 100;
  /** the filter box of the lists opens open */
  filtersOpen: boolean;
  /** «بحث تلقائي» (owner 2026-12-19): the unified filter applies what is typed / chosen by itself, no «بحث» press */
  autoSearch: boolean;
  /** amounts: «auto» = 1,500 ج.م and 1,500.50 ج.م; «always» = 1,500.00 ج.م */
  decimals: "auto" | "always";
  /** the general search starts after 1 or 2 letters */
  searchMin: 1 | 2;
  /** the size the print button offers first */
  print: "a4" | "thermal";
  /** the side tab on the left edge («صفحاتي المفضلة» + what waits for the owner) shows on every page (owner 2026-12-12) */
  sideTab: boolean;
}

export const PERIOD_LABEL: Record<PeriodKey, string> = {
  today: "اليوم", yesterday: "أمس", last7: "آخر 7 أيام", this_month: "الشهر الحالي", last_month: "الشهر السابق",
  this_year: "السنة الحالية", all: "كل الفترات",
};
export const PAGE_LABEL: Record<PageKey, string> = {
  treasury: "الخزينة", documents: "الفواتير والمستندات", statement: "كشف الحساب", journal: "القيود وسجل المستندات", shifts: "الورديات",
};
export const DEFAULT_DISPLAY: DisplaySettings = { period: "this_month", pages: {}, remember: true, hideZero: true,
  pageSize: 50, filtersOpen: false, autoSearch: false, decimals: "auto", searchMin: 2, print: "a4", sideTab: true };

const PERIODS = Object.keys(PERIOD_LABEL) as PeriodKey[];
const PAGES = Object.keys(PAGE_LABEL) as PageKey[];
const isPeriod = (v: unknown): v is PeriodKey => PERIODS.includes(v as PeriodKey);

/** a saved value, cleaned: anything unknown falls back to the default */
export function normDisplay(raw: unknown): DisplaySettings {
  const v = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const pages: DisplaySettings["pages"] = {};
  for (const p of PAGES) if (isPeriod(v.pages?.[p])) pages[p] = v.pages[p];
  return {
    period: isPeriod(v.period) ? v.period : DEFAULT_DISPLAY.period,
    pages,
    remember: typeof v.remember === "boolean" ? v.remember : DEFAULT_DISPLAY.remember,
    hideZero: typeof v.hideZero === "boolean" ? v.hideZero : DEFAULT_DISPLAY.hideZero,
    pageSize: [25, 50, 100].includes(v.pageSize) ? v.pageSize : DEFAULT_DISPLAY.pageSize,
    filtersOpen: typeof v.filtersOpen === "boolean" ? v.filtersOpen : DEFAULT_DISPLAY.filtersOpen,
    autoSearch: typeof v.autoSearch === "boolean" ? v.autoSearch : DEFAULT_DISPLAY.autoSearch,
    decimals: v.decimals === "always" ? "always" : "auto",
    searchMin: v.searchMin === 1 ? 1 : 2,
    print: v.print === "thermal" ? "thermal" : "a4",
    sideTab: typeof v.sideTab === "boolean" ? v.sideTab : DEFAULT_DISPLAY.sideTab,
  };
}

export const pagePeriod = (s: DisplaySettings, page: PageKey): PeriodKey => s.pages[page] ?? s.period;

const day = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.toISOString().slice(0, 10);
};
/** the period as a from / to of Cairo days ("" = open) */
export function periodRange(key: PeriodKey, today: string): { from: string; to: string } {
  const [y, m, d] = today.split("-").map(Number);
  switch (key) {
    case "today": return { from: today, to: today };
    case "yesterday": { const x = day(y, m, d - 1); return { from: x, to: x }; }
    case "last7": return { from: day(y, m, d - 6), to: today };
    case "this_month": return { from: day(y, m, 1), to: today };
    case "last_month": return { from: day(y, m - 1, 1), to: day(y, m, 0) };
    case "this_year": return { from: day(y, 1, 1), to: today };
    default: return { from: "", to: "" };
  }
}

/**
 * What a page opens on: with nothing remembered (or «تذكّر آخر فترة» off) the page's period on its date column,
 * else what this device left.
 */
export function startPeriodState(stored: FilterState, s: DisplaySettings, page: PageKey, column: string, today: string): FilterState {
  if (s.remember && isActive(stored)) return stored;
  const r = periodRange(pagePeriod(s, page), today);
  return withPeriod(stored, column, r.from, r.to);
}

/** the two print sizes, the company's default first */
export const printFormatsFirst = (): ("a4" | "thermal")[] => (getDisplaySettings().print === "thermal" ? ["thermal", "a4"] : ["a4", "thermal"]);

/* ---------------- read / save ---------------- */
const CACHE = "ds:v1";
let current: DisplaySettings | null = null;
const listeners = new Set<(s: DisplaySettings) => void>();

/** the setting now (the device's copy until the company's one arrives) */
export function getDisplaySettings(): DisplaySettings {
  if (current) return current;
  try { current = normDisplay(JSON.parse(localStorage.getItem(CACHE) ?? "null")); } catch { current = DEFAULT_DISPLAY; }
  setAmountDecimals(current.decimals);
  return current;
}
function put(s: DisplaySettings) {
  current = s;
  setAmountDecimals(s.decimals);
  try { localStorage.setItem(CACHE, JSON.stringify(s)); } catch { /* private mode */ }
  listeners.forEach((f) => f(s));
}
let loading: Promise<DisplaySettings> | null = null;
export function loadDisplaySettings(): Promise<DisplaySettings> {
  loading ??= Promise.resolve(supabase.from("settings").select("value").eq("key", "display_settings").maybeSingle())
    .then(({ data }) => { const s = normDisplay((data as any)?.value); put(s); return s; })
    .catch(() => getDisplaySettings());
  return loading;
}
export async function saveDisplaySettings(s: DisplaySettings, userId?: string | null) {
  await saveCompanySetting("display_settings", s, userId);
  put(normDisplay(s));
}
/** the setting, kept up to date on this screen */
export function useDisplaySettings(): DisplaySettings {
  const [s, setS] = useState(getDisplaySettings);
  useEffect(() => {
    listeners.add(setS);
    loadDisplaySettings().then(setS);
    return () => { listeners.delete(setS); };
  }, []);
  return s;
}
