// The words of «راجع قبل التنفيذ» (owner 2026-12-11). Pure, so every screen builds its page the same way and tests read it.
import type { ReactNode } from "react";

export type ReviewRow = { label: string; value: ReactNode; testId?: string };
export type ReviewEffect = { label: string; before?: ReactNode; after?: ReactNode; warn?: boolean };
export type ReviewSpec = {
  title: string;
  rows: (ReviewRow | null | false | undefined)[];
  amount?: ReactNode;
  amountLabel?: string;
  effects?: ReviewEffect[];
  effectsNode?: ReactNode;
  note?: string;
  confirmLabel?: string;
  /** the document's day (YYYY-MM-DD): an earlier day adds the «بتاريخ قديم» explanation */
  day?: string | null;
  /** a page with tables (e.g. «تسوية جماعية»): the review opens wide (owner 2026-12-19 «الشاشة تكون مناسبة وعريضة») */
  wide?: boolean;
};

/** drops rows with nothing in them (an empty field is not shown on the page) */
export function cleanRows(rows: ReviewSpec["rows"]): ReviewRow[] {
  return rows.filter((r): r is ReviewRow => {
    if (!r) return false;
    const v = r.value;
    if (v === null || v === undefined || v === false) return false;
    if (typeof v === "string" && v.trim() === "") return false;
    return true;
  });
}

const AR_DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

/** «الجمعة 11/12/2026 — 9:42 م»; an empty hour = «الآن» on today, «آخر اليوم» on an old day */
export function momentText(day: string, time?: string | null, today?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day || "");
  if (!m) return day || "";
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  const dayPart = `${AR_DAYS[d.getUTCDay()]} ${m[3]}/${m[2]}/${m[1]}`;
  const t = /^(\d{1,2}):(\d{2})/.exec(time || "");
  if (!t) return `${dayPart} — ${today && day !== today ? "بساعة نهاية اليوم" : "ساعة الحفظ"}`;
  const h = +t[1];
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${dayPart} — ${h12}:${t[2]} ${h < 12 ? "ص" : "م"}`;
}

/** «before ← after» of a balance that goes down / up by an amount */
export function balanceEffect(label: string, before: number | null | undefined, delta: number): ReviewEffect | null {
  if (before === null || before === undefined || !Number.isFinite(before)) return null;
  const after = Math.round((before + delta) * 100) / 100;
  return { label, before, after, warn: after < 0 };
}
