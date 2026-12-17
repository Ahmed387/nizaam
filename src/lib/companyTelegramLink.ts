import { waPhone } from "@/lib/whatsappShare";

/**
 * «QR الشركة» (migration 0402, owner 2026-12-17): ONE link per company — the company owner scans it, presses Start, the
 * bot links him, turns the daily report on and gives him a button that adds the bot to the company's group.
 * The link is one-use and lives 24 hours (owner «24 ساعه»); a new one cancels the old one.
 */
export interface CompanyLink { url: string; expiresAt: string }
export interface CompanyTgState { owner: boolean; group: boolean; docs: boolean; daily: boolean; planDaily?: boolean }

export function companyLinkWhatsappHref(url: string, phone?: string | null): string {
  const text = [
    "اربط تليجرام شركتك بالنظام في خطوة واحدة:",
    "1) افتح الرابط ده من موبايلك واضغط Start",
    "2) البوت هيبعتلك زرار «ضيف البوت لمجموعة الشركة» — اضغطه واختار المجموعة",
    "الرابط صالح 24 ساعة ولمرة واحدة.",
    url,
  ].join("\n");
  const to = waPhone(phone ?? null);
  return `https://wa.me/${to ?? ""}?text=${encodeURIComponent(text)}`;
}

/** «صالح لحد الخميس 24/12 — 10:30 ص» */
export function linkExpiryText(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return "صالح لحد " + d.toLocaleString("ar-EG", { timeZone: "Africa/Cairo", weekday: "long", day: "2-digit", month: "2-digit", hour: "numeric", minute: "2-digit" });
}

/** the four ✓ lines under the QR */
export function companyTgRows(s: CompanyTgState): { key: string; label: string; done: boolean; note?: string }[] {
  return [
    { key: "owner", label: "تليجرام صاحب الشركة", done: s.owner },
    { key: "group", label: "مجموعة الشركة", done: s.group },
    { key: "docs", label: "إرسال المستندات على المجموعة", done: s.docs },
    { key: "daily", label: "التقرير اليومي", done: s.daily, note: s.planDaily === false ? "مش في باقة الشركة" : undefined },
  ];
}

/** what the page waits for after showing the QR */
export function linkWaitingFor(s: CompanyTgState): "owner" | "group" | null {
  if (!s.owner) return "owner";
  if (!s.group) return "group";
  return null;
}
