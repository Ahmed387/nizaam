import { toast } from "sonner";

/**
 * «اكشف حساب» (owner 2026-12-19, migration 0423): while the owner looks through an employee's eyes the server runs
 * every request of his READ ONLY, so a click that would write is refused with SQLSTATE 25006. This module turns that
 * refusal into words («محمد يقدر يعمل الخطوة دي — ماتنفذتش لأنك في وضع الكشف»), and blocks in the browser what does not
 * go through the database API (edge functions, file uploads).
 */
let viewing: string | null = null;
let lastInput = 0;
let lastToast = 0;

export const VIEW_AS_READ_ONLY = "25006";

export function viewAsName(): string | null {
  return viewing;
}

export function viewAsBlockedText(name: string | null = viewing): string {
  return `«${name ?? "الموظف"}» يقدر يعمل الخطوة دي (الزرار ظاهر عنده) — ماتنفذتش لأنك في وضع «اكشف حساب» للمشاهدة بس`;
}

/** A database / API answer that is the view-as lock (read only transaction). */
export function isViewAsBlocked(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === VIEW_AS_READ_ONLY || /read-only transaction/i.test(error.message ?? "");
}

/** Says it once per click — background writes (presence, «seen» marks) stay quiet. */
function tell() {
  const asked = Date.now();
  if (asked - lastInput > 4000) return;
  // the screen usually shows the refusal itself (as an error with our words) — then once is enough
  window.setTimeout(() => {
    if (lastToast >= asked) return;
    lastToast = Date.now();
    toast.info(viewAsBlockedText(), { duration: 6000 });
  }, 700);
}

const isApi = (url: string) => /\/(rest|functions|storage)\/v1\//.test(url);
const READ = new Set(["GET", "HEAD", "OPTIONS"]);

let installed = false;
function install() {
  if (installed || typeof window === "undefined" || typeof window.fetch !== "function") return;
  installed = true;
  const mark = () => { lastInput = Date.now(); };
  window.addEventListener("pointerdown", mark, true);
  window.addEventListener("keydown", mark, true);
  // a screen's own «فشل…» with the view-as words reads as information, not as a failure
  const err = toast.error;
  toast.error = ((msg: unknown, opts?: any) => {
    if (viewing && typeof msg === "string" && msg.includes("وضع «اكشف حساب»")) {
      lastToast = Date.now();
      return toast.info(viewAsBlockedText(), { ...opts, duration: 6000 });
    }
    return err(msg as any, opts);
  }) as typeof toast.error;
  const orig = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!viewing) return orig(input, init);
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (!isApi(url)) return orig(input, init);
    // edge functions and uploads write with the server's own rights — never from the view-as mode
    if (!READ.has(method) && /\/(functions|storage)\/v1\//.test(url) && !/\/storage\/v1\/object\/sign\//.test(url)) {
      tell();
      const body = JSON.stringify({ code: VIEW_AS_READ_ONLY, message: viewAsBlockedText(), error: viewAsBlockedText() });
      return new Response(body, { status: 403, headers: { "Content-Type": "application/json" } });
    }
    const res = await orig(input, init);
    if (res.ok || !/\/rest\/v1\//.test(url)) return res;
    try {
      const j = await res.clone().json();
      if (isViewAsBlocked(j)) {
        tell();
        const body = JSON.stringify({ ...j, message: viewAsBlockedText(), hint: null, details: null });
        return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
      }
    } catch { /* not JSON */ }
    return res;
  };
}

/** AuthContext calls it with the employee's name while «اكشف حساب» runs, null after. */
export function setViewAsGuard(name: string | null) {
  viewing = name;
  if (name) install();
}
