// Server / browser errors in English → an Arabic sentence that says what to do (owner 2026-11-16).
// Used by rpcErrorText and by the global toast.error wrapper (installFriendlyToasts in main.tsx), so every
// `toast.error(error.message)` across the app shows Arabic without touching each screen.
// Messages already written in Arabic (our own RAISE EXCEPTION texts) pass through unchanged.

type Rule = { test: RegExp; codes?: string[]; text: string };

const RULES: Rule[] = [
  { test: /statement timeout|canceling statement|upstream request timeout|gateway time-?out|\b504\b/i, codes: ["57014"],
    text: "العملية أخدت وقت أطول من المسموح لأن السيرفر مشغول. انتظر دقيقة وجرّب مرة أخرى، ولو تقرير كبير صغّر الفترة أو اختر فرع واحد." },
  { test: /failed to fetch|networkerror|network request failed|load failed|fetch failed|err_internet_disconnected|err_network/i,
    text: "لا يوجد اتصال بالخادم. تأكد من الاتصال بالإنترنت وحاول مرة أخرى — ما كتبته ما زال موجوداً." },
  { test: /jwt expired|invalid jwt|jwt.*(malformed|invalid)|refresh.?token|session.*(expired|missing|not found)|auth session missing/i, codes: ["PGRST301", "PGRST303"],
    text: "الجلسة انتهت. حدّث الصفحة، ولو الرسالة تم تكرارها أنشئ خروج ودخول مرة أخرى." },
  { test: /permission denied|row-level security|not authori[sz]ed|forbidden|insufficient.?privilege/i, codes: ["42501"],
    text: "ليس لديك صلاحية للعملية هذه. اطلب من المالك أو المدير يديك الصلاحية." },
  { test: /duplicate key value|already exists|unique constraint/i, codes: ["23505"],
    text: "هذا البيان مسجَّل من قبل (مكرر). غيّر الرقم أو الاسم وجرّب مرة أخرى." },
  { test: /foreign key constraint|still referenced/i, codes: ["23503"],
    text: "لا يمكن حذف هذا أو تغييره لأنه مستخدم في أشياء أخرى (فواتير أو حركات). أرشفه أو أغلقه بدل المسح." },
  { test: /not-null constraint|null value in column/i, codes: ["23502"],
    text: "توجد خانة مطلوبة فارغة. كمّل البيانات وجرّب مرة أخرى." },
  { test: /check constraint/i, codes: ["23514"],
    text: "توجد قيمة غير مقبولة (مثل رقم سالب أو صفر). راجع الأرقام وجرّب مرة أخرى." },
  { test: /deadlock detected|could not serialize|lock timeout|could not obtain lock/i, codes: ["40P01", "40001", "55P03"],
    text: "توجد عملية أخرى تعدّل نفس البيانات في نفس اللحظة. حاول مرة أخرى بعد ثواني." },
  { test: /invalid input syntax|invalid input value|out of range|numeric field overflow/i, codes: ["22P02", "22003", "22007", "22008"],
    text: "توجد قيمة مكتوبة بشكل خطأ (رقم أو تاريخ). راجعها وجرّب مرة أخرى." },
  { test: /value too long/i, codes: ["22001"], text: "يوجد نص أطول من المسموح. قصّره وجرّب مرة أخرى." },
  { test: /multiple \(or no\) rows|contains 0 rows|no rows returned/i, codes: ["PGRST116"],
    text: "هذا البيان غير موجود أو تم حذفه. حدّث الصفحة وجرّب مرة أخرى." },
  { test: /too many requests|rate limit|\b429\b/i, text: "طلبات كثير في وقت قصير. انتظر دقيقة وجرّب مرة أخرى." },
  { test: /invalid login credentials/i, text: "البريد الإلكتروني أو كلمة السر خطأ." },
  { test: /email not confirmed/i, text: "لم يتم تأكيد البريد الإلكتروني بعد. افتح رسالة التأكيد التي وصلتك أولاً." },
  { test: /edge function returned a non-2xx|functionshttperror|functionsfetcherror/i,
    text: "الخدمة أعادت خطأ. حاول مرة أخرى بعد قليلاً، ولو تم تكراره بلّغ المدير." },
  { test: /payload too large|request entity too large|\b413\b/i, text: "الملف أو البيانات أكبر من المسموح. صغّرها وجرّب مرة أخرى." },
  { test: /internal server error|\b50[023]\b|service unavailable|bad gateway/i,
    text: "السيرفر لا يردّ الآن. انتظر دقيقة وجرّب مرة أخرى." },
];

const ARABIC = /[؀-ۿ]/;
const LATIN = /[A-Za-z]/;

/** Arabic text for an error message (and optional Postgres / PostgREST code). Arabic messages pass through. */
export function friendlyError(message: string | null | undefined, code?: string | null): string {
  const msg = (message ?? "").trim();
  if (!msg && !code) return "حصل خطأ غير متوقع. حاول مرة أخرى.";
  const rule = RULES.find((r) => (code && r.codes?.includes(code)) || r.test.test(msg));
  const firstLatin = msg.search(LATIN);
  // «فشل الحفظ: canceling statement …» → keep our Arabic lead-in, translate the server part
  const lead = firstLatin > 0 && ARABIC.test(msg.slice(0, firstLatin)) ? msg.slice(0, firstLatin).trimEnd() : "";
  if (rule) return lead ? `${lead.replace(/[:：-]\s*$/, "")}: ${rule.text}` : rule.text;
  if (!LATIN.test(msg) || (ARABIC.test(msg) && !lead)) return msg; // our own Arabic message
  if (lead) return msg;                                                // Arabic lead-in + unknown detail: keep as is
  return `حصل خطأ غير متوقع. حاول مرة أخرى، ولو تم تكراره صوّر هذه الرسالة وابعتها للأدمن: ${msg}`;
}

/** toast.error everywhere shows friendlyError() text. Call once at start-up. */
export function installFriendlyToasts(toast: { error: (...a: any[]) => any }) {
  const orig = toast.error;
  if ((orig as any).__friendly) return;
  const wrapped = (msg: unknown, opts?: any) => {
    const m = typeof msg === "string" ? friendlyError(msg) : msg;
    const o = opts && typeof opts.description === "string" && LATIN.test(opts.description) && !ARABIC.test(opts.description)
      ? { ...opts, description: friendlyError(opts.description) } : opts;
    return orig(m, o);
  };
  (wrapped as any).__friendly = true;
  toast.error = wrapped;
}
