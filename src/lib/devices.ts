/**
 * «الأجهزة» (migration 0325, owner 2026-12-04): a company opens the system only on its own devices. A device = this
 * browser, known by a random secret kept on it (the server stores its sha256 only). Computer or laptop = «كمبيوتر»;
 * phone or tablet = «موبايل» (owner: «التابلت يتحسب جهاز موب»).
 */
export type DeviceKind = "pc" | "mobile";
export type DeviceState = "ok" | "pending" | "blocked";
export type DeviceCheck = { state: DeviceState; mode?: string; reason?: "owner_first" | "full" | "rejected"; kind?: DeviceKind; limit?: number; registered?: boolean; device?: string };

export const DEVICE_KEY = "nizam.device.v1";

type NavLike = { userAgent: string; maxTouchPoints?: number; userAgentData?: { mobile?: boolean } };

/** phone / tablet → mobile (an iPad says «Macintosh» but has a touch screen); everything else → pc */
export function deviceKind(nav: NavLike): DeviceKind {
  if (nav.userAgentData?.mobile === true) return "mobile";
  const ua = nav.userAgent || "";
  if (/Android|iPhone|iPad|iPod|Mobile|Tablet|Silk|Kindle|PlayBook|BlackBerry|Opera Mini|IEMobile/i.test(ua)) return "mobile";
  if (/Macintosh/i.test(ua) && (nav.maxTouchPoints ?? 0) > 1) return "mobile";
  return "pc";
}

export const kindLabel = (k: DeviceKind | string | null | undefined) => (k === "pc" ? "كمبيوتر" : "موبايل");

/** «ويندوز — كروم» from the browser's user agent (shown next to a device so the owner knows which one it is) */
export function deviceLabel(ua: string | null | undefined): string {
  const s = ua || "";
  const os = /iPad/i.test(s) ? "آيباد" : /iPhone|iPod/i.test(s) ? "آيفون" : /Android/i.test(s) ? "أندرويد"
    : /Windows/i.test(s) ? "ويندوز" : /CrOS/i.test(s) ? "كروم بوك" : /Macintosh|Mac OS/i.test(s) ? "ماك" : /Linux/i.test(s) ? "لينكس" : "";
  const br = /Edg\//i.test(s) ? "إيدج" : /OPR\/|Opera/i.test(s) ? "أوبرا" : /SamsungBrowser/i.test(s) ? "متصفح سامسونج"
    : /Firefox|FxiOS/i.test(s) ? "فايرفوكس" : /Chrome|CriOS/i.test(s) ? "كروم" : /Safari/i.test(s) ? "سفاري" : "";
  return [os, br].filter(Boolean).join(" — ") || "جهاز";
}

const randomToken = (): string => {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
};

/** this browser's secret (made once and kept) */
export function deviceToken(store: Pick<Storage, "getItem" | "setItem"> = localStorage): string {
  let t: string | null = null;
  try { t = store.getItem(DEVICE_KEY); } catch { /* private mode */ }
  if (!t || !/^[0-9a-f]{64}$/.test(t)) {
    t = randomToken();
    try { store.setItem(DEVICE_KEY, t); } catch { /* the check still works for this visit */ }
  }
  return t;
}

/** a new secret = a new device (after a refusal, to ask again) */
export function resetDeviceToken(store: Pick<Storage, "setItem"> = localStorage): string {
  const t = randomToken();
  try { store.setItem(DEVICE_KEY, t); } catch { /* ignore */ }
  return t;
}

/** what the locked screen says */
export function deviceLockText(c: DeviceCheck): { title: string; body: string; canAskAgain: boolean } {
  if (c.state === "pending") return {
    title: "هذا الجهاز بانتظار موافقة صاحب الشركة",
    body: `أُرسل طلب إلى صاحب الشركة لتسجيل هذا الجهاز (${kindLabel(c.kind)}). بعد موافقته اضغط «إعادة المحاولة».`,
    canAskAgain: false,
  };
  switch (c.reason) {
    case "owner_first": return {
      title: "يجب أن يفتح صاحب الشركة النظام أولاً",
      body: "أول جهاز في الشركة يُسجَّل لصاحبها. بعد أن يفتح النظام من جهازه، افتح أنت وسيصله طلب بتسجيل جهازك.",
      canAskAgain: false,
    };
    case "full": return {
      title: "هذا الجهاز ليس من أجهزة الشركة",
      body: `أجهزة ال${kindLabel(c.kind)} في الشركة مكتملة${c.limit != null ? ` (${c.limit})` : ""}. يمكن لصاحب الشركة طلب استبدال جهاز أو زيادة العدد من صاحب المنصة.`,
      canAskAgain: false,
    };
    case "rejected": return {
      title: "رفض صاحب الشركة هذا الجهاز",
      body: "إذا كان ذلك خطأً، اطلب مرة أخرى وسيصل لصاحب الشركة طلب جديد.",
      canAskAgain: true,
    };
    default: return { title: "هذا الجهاز ليس من أجهزة الشركة", body: "افتح النظام من جهاز مسجَّل للشركة.", canAskAgain: false };
  }
}

/** «2 من 3» / «بلا حد» for a kind */
export function usedText(used: number, limit: number | null | undefined): string {
  return limit == null ? `${used} — بلا حد` : `${used} من ${limit}`;
}
