/**
 * The platform owner's Telegram setup of ONE company (migration 0273, owner 2026-11-19 «4 خطوات بعلامة ✓»):
 * 1 the company's group, 2 the company owner's own Telegram (link sent on WhatsApp), 3 every document to the group,
 * 4 the daily report to the owner. One bot for every company; each company has its own group and owner chat.
 */
export interface TgSetupState {
  bot_ready: boolean;
  group_linked: boolean; group_title: string | null;
  tg_linked: boolean; tg_username: string | null;
  docs_enabled: boolean; daily_report_enabled: boolean;
  owner_phone: string | null; plan_daily_report: boolean;
}

export type TgStepKey = "group" | "owner" | "docs" | "daily";
export interface TgStep {
  key: TgStepKey; title: string; done: boolean;
  /** what is true now, once done */
  detail: string;
  /** why it can't be done yet, else null */
  blocked: string | null;
  /** a short line under the step */
  hint: string;
}

const NO_BOT = "جهّز البوت الأول من «نظرة عامة»";

export function tgSetupSteps(s: TgSetupState): TgStep[] {
  return [
    {
      key: "group", title: "اربط مجموعة الشركة", done: s.group_linked,
      detail: s.group_linked ? `مربوط: «${s.group_title ?? "المجموعة"}»` : "غير مربوط",
      blocked: s.bot_ready ? null : NO_BOT,
      hint: "أنشئ مجموعة على تليجرام وضيف فيه صاحب الشركة، وبعدين أنشئ الكود وصوّر الـQR بموبايلك واختار المجموعة.",
    },
    {
      key: "owner", title: "اربط تليجرام صاحب الشركة", done: s.tg_linked,
      detail: s.tg_linked ? `تم ربط${s.tg_username ? ` @${s.tg_username}` : ""}` : "غير مربوط",
      blocked: s.bot_ready ? null : NO_BOT,
      hint: s.owner_phone
        ? `أنشئ الرابط وابعته واتساب على ${s.owner_phone} — هو يفتحه ويدوس Start، والكارت سيكتب «تم ربط» تلقائياً.`
        : "لا يوجد موبايل مسجَّل لصاحب الشركة — الواتساب سيسألك تبعته لمين (أو سجّل موبايله من إعدادات الشركة).",
    },
    {
      key: "docs", title: "أرسل كل المستندات على المجموعة", done: s.docs_enabled,
      detail: s.docs_enabled ? "نشط" : "مغلق",
      blocked: s.group_linked ? null : "اربط المجموعة الأول",
      hint: "كل فاتورة ومردود وسند ينقص في المجموعة PDF في خلال دقيقة أو اثنان، والإلغاء ينقص «تم إلغاء».",
    },
    {
      key: "daily", title: "التقرير اليومي لصاحب الشركة", done: s.daily_report_enabled,
      detail: s.daily_report_enabled ? "نشط (11:15 بالليل)" : "مغلق",
      blocked: !s.tg_linked ? "اربط تليجرام صاحب الشركة الأول" : !s.plan_daily_report ? "باقة الشركة ليس فيها التقرير اليومي" : null,
      hint: "ملف PDF بما أنجزه كل موظف — لصاحب الشركة فقط، ولا يُرسل إذا لم يوجد نشاط.",
    },
  ];
}

export const tgSetupDone = (s: TgSetupState): number => tgSetupSteps(s).filter((x) => x.done).length;
