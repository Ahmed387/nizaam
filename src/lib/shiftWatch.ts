import { supabase } from "@/integrations/supabase/client";
import { deviceKind, deviceToken } from "@/lib/devices";

/**
 * «متابعة الورديات» (migration 0369, owner 2026-12-11): every shift setting of a branch (the closing-time message, the
 * auto-close, «هل أنت موجود؟», the branch's place on the map), the presence question and the device / location report.
 */

export interface ShiftSettings {
  branch_id: string;
  name: string;
  auto_close_hours: number;
  long_alert_enabled: boolean;
  long_alert_repeat_minutes: number;
  alert_lead_minutes: number;
  alert_audience: "cashier" | "all";
  presence_enabled: boolean;
  presence_every_minutes: number;
  presence_reply_minutes: number;
  presence_close_minutes: number;
  geo_lat: number | null;
  geo_lng: number | null;
  geo_radius_m: number;
}

export async function fetchShiftSettings(): Promise<ShiftSettings[]> {
  const { data, error } = await (supabase.rpc as any)("shift_settings_get");
  if (error) throw error;
  return (data ?? []) as ShiftSettings[];
}

export async function saveShiftSettings(branchId: string, patch: Partial<ShiftSettings>): Promise<ShiftSettings> {
  const { branch_id: _b, name: _n, ...rest } = patch as any;
  const { data, error } = await (supabase.rpc as any)("shift_settings_save", { p_branch: branchId, p: rest });
  if (error) throw error;
  return data as ShiftSettings;
}

/** what is wrong with the form before saving (null = fine) */
export function settingsProblem(s: Partial<ShiftSettings>): string | null {
  const between = (v: unknown, lo: number, hi: number) => Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi;
  if (!between(s.auto_close_hours, 1, 72)) return "القفل التلقائي بين ساعة و72 ساعة";
  if (!between(s.long_alert_repeat_minutes, 5, 1440)) return "تكرار الرسالة بين 5 دقائق و24 ساعة";
  if (!between(s.alert_lead_minutes, 0, 1440)) return "ظهور الرسالة قبل القفل بين 0 و1440 دقيقة";
  if (!between(s.presence_every_minutes, 10, 720)) return "السؤال كل 10 دقائق إلى 12 ساعة";
  if (!between(s.presence_reply_minutes, 1, 60)) return "مهلة الرد الأولى بين دقيقة و60 دقيقة";
  if (!between(s.presence_close_minutes, 1, 120)) return "مهلة القفل بعد الجرس بين دقيقة و120 دقيقة";
  if ((s.geo_lat == null) !== (s.geo_lng == null)) return "اكتب خط العرض وخط الطول معًا";
  if (s.geo_lat != null && (!between(s.geo_lat, -90, 90) || !between(s.geo_lng, -180, 180))) return "إحداثيات غير صحيحة";
  if (!between(s.geo_radius_m, 20, 20000)) return "نطاق الفرع بين 20 متر و20 كيلو";
  return null;
}

/* ───────── «هل أنت موجود؟» ───────── */

export type PresenceStage = "off" | "ok" | "ask" | "warn" | "closing";

/** where the cashier stands: ask after «every», the bell after «reply» more, the server closes after «close» more */
export function presenceStage(lastSeenMs: number, nowMs: number, s: Pick<ShiftSettings, "presence_enabled" | "presence_every_minutes" | "presence_reply_minutes" | "presence_close_minutes">): PresenceStage {
  if (!s.presence_enabled) return "off";
  const min = (nowMs - lastSeenMs) / 60000;
  if (min < s.presence_every_minutes) return "ok";
  if (min < s.presence_every_minutes + s.presence_reply_minutes) return "ask";
  if (min < s.presence_every_minutes + s.presence_reply_minutes + s.presence_close_minutes) return "warn";
  return "closing";
}

/** minutes left before the shift is closed (for the second message) */
export function minutesToPresenceClose(lastSeenMs: number, nowMs: number, s: Pick<ShiftSettings, "presence_every_minutes" | "presence_reply_minutes" | "presence_close_minutes">) {
  const end = lastSeenMs + (s.presence_every_minutes + s.presence_reply_minutes + s.presence_close_minutes) * 60000;
  return Math.max(0, Math.ceil((end - nowMs) / 60000));
}

export interface PresenceState { status: string; reason: string | null; last_seen_at: string; opened_at: string; settings: ShiftSettings }

export async function presence(shiftId: string, answered: boolean): Promise<PresenceState> {
  const { data, error } = await (supabase.rpc as any)("shift_presence", { p_shift: shiftId, p_answered: answered });
  if (error) throw error;
  return data as PresenceState;
}

export interface PresenceQuestion { q: string; options: string[]; answer: number; why?: string }

/** useful questions: the system itself and general knowledge (owner «اسئلة عامة او اسئلة داخل السيستم») */
export const PRESENCE_QUESTIONS: PresenceQuestion[] = [
  { q: "عميل يريد إرجاع جهاز اشتراه. من أين تسجّل المرتجع؟", options: ["مرتجعات البيع", "فاتورة بيع جديدة", "سند صرف", "الخزينة"], answer: 0, why: "المرتجع يُسجَّل من «مرتجعات البيع» على فاتورته." },
  { q: "دفعت مبلغًا من الدرج لشراء مياه للمعرض. ماذا تسجّل؟", options: ["سند صرف «نثريات»", "فاتورة شراء", "لا شيء", "سند قبض"], answer: 0, why: "أي مبلغ يخرج من الدرج يُسجَّل بسند صرف." },
  { q: "العميل دفع بتحويل إنستاباي. ما طريقة الدفع في الفاتورة؟", options: ["إنستاباي", "نقدي", "آجل", "بنك"], answer: 0, why: "اختر نفس الوعاء الذي وصلت عليه الأموال حتى يطابق الدرج." },
  { q: "متى تعدّ الدرج؟", options: ["عند فتح الوردية وعند قفلها", "آخر الشهر فقط", "عند طلب المالك فقط", "لا داعي"], answer: 0, why: "العدّ عند الفتح والقفل يحميك من أي فرق." },
  { q: "وجدت في الدرج مبلغًا أقل من المسجّل. ماذا تفعل؟", options: ["تكتب ما عددته فعلًا", "تكتب الرقم المتوقع", "تترك الخانة فاضية", "تكمّل من جيبك"], answer: 0, why: "اكتب الحقيقة دائمًا، والمالك يقرر في الفرق." },
  { q: "زميلك يريد يأخذ الوردية منك. ما الصحيح؟", options: ["يعدّ الدرج ويستلم الوردية", "يكمل على ورديتك", "تقفل بدون عدّ", "تعطيه كلمة السر"], answer: 0, why: "الاستلام بعدّ الدرج، ولكل واحد ورديته." },
  { q: "تحويل بضاعة لفرع آخر لم يُرد عليه بعد. هل يدخل في درج ورديتك؟", options: ["لا، يظهر منفصلًا حتى يُرد عليه", "نعم", "يُخصم من الدرج", "يُلغى تلقائيًا"], answer: 0 },
  { q: "كم دقيقة في الساعة؟", options: ["60", "100", "30", "45"], answer: 0 },
  { q: "كم يومًا في الأسبوع؟", options: ["7", "5", "6", "8"], answer: 0 },
  { q: "ما ناتج 15 + 25؟", options: ["40", "35", "45", "30"], answer: 0 },
  { q: "ما ناتج 9 × 6؟", options: ["54", "56", "48", "63"], answer: 0 },
  { q: "عاصمة مصر؟", options: ["القاهرة", "الإسكندرية", "أسيوط", "الجيزة"], answer: 0 },
  { q: "خصم 10% على جهاز سعره 5,000. كم يدفع العميل؟", options: ["4,500", "4,000", "4,900", "5,500"], answer: 0 },
  { q: "العميل اشترى بـ 3,200 ودفع 4,000 نقدًا. كم الباقي له؟", options: ["800", "700", "1,200", "900"], answer: 0 },
];

/** a question with its options shuffled (the right answer is not always first) */
export function pickQuestion(rand: () => number = Math.random, list = PRESENCE_QUESTIONS): PresenceQuestion {
  const base = list[Math.floor(rand() * list.length) % list.length];
  const order = base.options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  return { ...base, options: order.map((i) => base.options[i]), answer: order.indexOf(base.answer) };
}

/* ───────── device + location ───────── */

export interface DeviceInfo {
  device_token: string; device_kind: string; ua: string; platform: string; screen: string; lang: string; tz: string;
  geo_status: "ok" | "denied" | "unavailable"; lat?: number; lng?: number; accuracy?: number;
}

export function getLocation(timeoutMs = 8000): Promise<Pick<DeviceInfo, "geo_status" | "lat" | "lng" | "accuracy">> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve({ geo_status: "unavailable" });
    let done = false;
    const t = setTimeout(() => { if (!done) { done = true; resolve({ geo_status: "unavailable" }); } }, timeoutMs + 500);
    navigator.geolocation.getCurrentPosition(
      (p) => { if (done) return; done = true; clearTimeout(t); resolve({ geo_status: "ok", lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }); },
      (e) => { if (done) return; done = true; clearTimeout(t); resolve({ geo_status: e.code === 1 ? "denied" : "unavailable" }); },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60000 },
    );
  });
}

export async function collectDevice(): Promise<DeviceInfo> {
  const nav = navigator as any;
  const geo = await getLocation();
  let token = "";
  try { token = deviceToken(); } catch { /* storage blocked */ }
  return {
    device_token: token,
    device_kind: deviceKind(nav),
    ua: nav.userAgent ?? "",
    platform: nav.userAgentData?.platform || nav.platform || "",
    screen: typeof screen !== "undefined" ? `${screen.width}×${screen.height}` : "",
    lang: nav.language ?? "",
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone ?? "",
    ...geo,
  };
}

/** after a shift opens / closes; never throws. Pass the info collected when the screen opened so nobody waits. */
export async function reportShiftDevice(shiftId: string, kind: "open" | "close", pending?: Promise<DeviceInfo>) {
  try {
    const info = await (pending ?? collectDevice());
    await (supabase.rpc as any)("shift_device_report", { p_shift: shiftId, p_kind: kind, p: info });
  } catch { /* the shift itself is already saved */ }
}

export interface ShiftDeviceRow {
  kind: "open" | "close"; at: string; by: string | null; device_kind: string | null; user_agent: string | null; platform: string | null;
  screen: string | null; lang: string | null; time_zone: string | null; ip: string | null; geo_status: string;
  lat: number | null; lng: number | null; accuracy_m: number | null; distance_m: number | null; outside: boolean | null; device_token: string | null;
}

export async function fetchShiftDevices(shiftId: string): Promise<ShiftDeviceRow[]> {
  const { data, error } = await (supabase.rpc as any)("shift_devices", { p_shift: shiftId });
  if (error) throw error;
  return (data ?? []) as ShiftDeviceRow[];
}

/** «ويندوز — كروم» from a user agent */
export function deviceLabel(ua: string | null | undefined): string {
  const u = ua ?? "";
  const os = /Windows/i.test(u) ? "ويندوز" : /Android/i.test(u) ? "أندرويد" : /iPhone|iPad|iOS/i.test(u) ? "آيفون / آيباد" : /Mac OS/i.test(u) ? "ماك" : /Linux/i.test(u) ? "لينكس" : "جهاز غير معروف";
  const br = /Edg\//.test(u) ? "إيدج" : /OPR\//.test(u) ? "أوبرا" : /Chrome\//.test(u) ? "كروم" : /Firefox\//.test(u) ? "فايرفوكس" : /Safari\//.test(u) ? "سفاري" : "متصفح";
  return `${os} — ${br}`;
}

export interface UncountedShift { id: string; cashier_id: string; cashier_name: string | null; opened_at: string; closed_at: string; reason: string | null; expected: number; mine: boolean }

export async function fetchLastUncounted(branchId: string): Promise<UncountedShift | null> {
  const { data, error } = await (supabase.rpc as any)("shift_last_uncounted", { p_branch: branchId });
  if (error) throw error;
  return data ? ({ ...(data as any), expected: Number((data as any).expected ?? 0) } as UncountedShift) : null;
}

export const autoCloseWhy = (reason: string | null | undefined) =>
  reason === "presence" ? "لم يُرد على سؤال «هل أنت موجود؟» أو أُغلق الجهاز" : "مرّت مدة القفل التلقائي";

/** 0370: the cashier says what the drawer held when his shift closed «بدون عدّ» */
export async function settleUncounted(shiftId: string, count: number): Promise<{ variance: number; state: string }> {
  const { data, error } = await (supabase.rpc as any)("shift_settle_uncounted", { p_shift: shiftId, p_count: count });
  if (error) throw error;
  return { variance: Number((data as any)?.variance ?? 0), state: (data as any)?.state ?? "none" };
}
