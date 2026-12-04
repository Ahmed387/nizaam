/**
 * «الإصدار للمنظومة» (migration 0326, owner 2026-12-04): e-receipts and e-invoices SENT to the tax system.
 * Words, groups and small rules shared by the settings page, the outbox, the inbox section and the printout.
 */
import { receiptQr } from "../../supabase/functions/_shared/eta/receipt";
export { receiptQr };

export type EtaStatus = "waiting_owner" | "review" | "queued" | "sending" | "signing" | "signed" | "submitted"
  | "valid" | "invalid" | "rejected" | "error" | "declined" | "skipped";
export type EtaKind = "receipt" | "return_receipt" | "invoice" | "credit_note";
export type EtaMode = "auto" | "review" | "ask";
export type EtaGroup = "ask" | "review" | "sending" | "done" | "problems" | "not_sent";

export const ETA_STATUS_LABEL: Record<EtaStatus, string> = {
  waiting_owner: "ينتظر موافقة المالك",
  review: "للمراجعة",
  queued: "في الطريق للمنظومة",
  sending: "جارٍ الإرسال",
  signing: "ينتظر التوقيع",
  signed: "موقَّع — جارٍ الإرسال",
  submitted: "وصل للمنظومة — ينتظر الفحص",
  valid: "مقبول",
  invalid: "غير صالح",
  rejected: "مرفوض",
  error: "فيه مشكلة",
  declined: "لن يُرفع",
  skipped: "لم يُرفع",
};
export const ETA_STATUS_TONE: Record<EtaStatus, "ok" | "warn" | "bad" | "muted" | "info"> = {
  waiting_owner: "warn", review: "warn", queued: "info", sending: "info", signing: "info", signed: "info",
  submitted: "info", valid: "ok", invalid: "bad", rejected: "bad", error: "bad", declined: "muted", skipped: "muted",
};
export const ETA_KIND_LABEL: Record<EtaKind, string> = {
  receipt: "إيصال بيع", return_receipt: "إيصال مرتجع", invoice: "فاتورة", credit_note: "إشعار دائن",
};
export const ETA_MODE_OPTIONS: { value: EtaMode; label: string; hint: string }[] = [
  { value: "auto", label: "أوتوماتيك", hint: "يُرفع المستند أول ما يُحفظ، من غير سؤال." },
  { value: "review", label: "بمراجعة المالك", hint: "يدخل قائمة «للمراجعة» وتختار أنت ما يُرفع وتضغط «ارفع»." },
  { value: "ask", label: "سؤال في صندوق الوارد", hint: "يصلك كل مستند في صندوق الوارد: «قبول» يرفعه و«رفض» لا يرفعه." },
];
export const ETA_GROUPS: { key: EtaGroup; label: string; statuses: EtaStatus[] }[] = [
  { key: "ask", label: "تنتظر موافقتك", statuses: ["waiting_owner"] },
  { key: "review", label: "للمراجعة", statuses: ["review"] },
  { key: "sending", label: "في الطريق", statuses: ["queued", "sending", "signing", "signed", "submitted"] },
  { key: "done", label: "مقبولة", statuses: ["valid"] },
  { key: "problems", label: "فيها مشكلة", statuses: ["invalid", "rejected", "error"] },
  { key: "not_sent", label: "لن تُرفع", statuses: ["declined", "skipped"] },
];
export const groupCount = (counts: Partial<Record<EtaStatus, number>> | null | undefined, g: EtaGroup) =>
  (ETA_GROUPS.find((x) => x.key === g)?.statuses ?? []).reduce((s, st) => s + (counts?.[st] ?? 0), 0);

/** which statuses the owner may send / decline from */
export const canSend = (s: EtaStatus) => ["waiting_owner", "review", "declined", "invalid", "rejected", "error"].includes(s);
export const canDecline = (s: EtaStatus) => ["waiting_owner", "review", "invalid", "rejected", "error"].includes(s);

/** «متبقٍ 3 س 20 د» / «انتهت المهلة من ساعتين» — the 24 hours of a receipt */
export function deadlineText(dueAt: string | null | undefined, now: Date = new Date()): { text: string; tone: "ok" | "warn" | "bad" } | null {
  if (!dueAt) return null;
  const ms = new Date(dueAt).getTime() - now.getTime();
  const abs = Math.abs(ms);
  const h = Math.floor(abs / 3_600_000);
  const m = Math.floor((abs % 3_600_000) / 60_000);
  const span = h > 0 ? `${h} س ${m} د` : `${m} د`;
  if (ms <= 0) return { text: `انتهت المهلة منذ ${span}`, tone: "bad" };
  return { text: `متبقٍ ${span}`, tone: ms < 3 * 3_600_000 ? "warn" : "ok" };
}

/** ETA payment method codes (sdk: codes/payment-methods) */
export const ETA_PAYMENT_CODES: { code: string; label: string }[] = [
  { code: "C", label: "نقدي (C)" }, { code: "V", label: "فيزا / كارت (V)" }, { code: "CC", label: "نقدي مع مقاول (CC)" },
  { code: "VC", label: "فيزا مع مقاول (VC)" }, { code: "VO", label: "قسائم (VO)" }, { code: "PR", label: "عرض ترويجي (PR)" },
  { code: "GC", label: "كارت هدية (GC)" }, { code: "P", label: "نقاط (P)" }, { code: "O", label: "أخرى (O)" },
];
/** the default code of one of our vessels (the owner may change it in the settings) */
export const defaultPaymentCode = (method: string) => (method === "cash" ? "C" : method === "bank" || method === "card" ? "V" : "O");

/** a product's EGS code as the portal expects it: EG-<rin>-<our code> */
export const suggestEgsCode = (rin: string, sku: string) => `EG-${rin.trim()}-${sku.trim()}`.replace(/\s+/g, "");

/** the portal's bulk-upload sheet for EGS codes (one row per product code) */
export function egsUploadRows(rin: string, rows: { sku: string; name: string; item_code?: string | null }[]) {
  return rows.map((r) => ({
    "Code Type": "EGS",
    "Parent Code": "",
    "Item Code": r.item_code || suggestEgsCode(rin, r.sku),
    "Code Name": r.name,
    "Code Name Arabic": r.name,
    "Active From": new Date().toISOString().slice(0, 10),
    "Description": r.name,
    "Description Arabic": r.name,
  }));
}

/** a sale is late for the 24-hour window when it is dated more than a day before now */
export const isLateReceipt = (issuedAt: string, now: Date = new Date()) => now.getTime() - new Date(issuedAt).getTime() > 24 * 3_600_000;
