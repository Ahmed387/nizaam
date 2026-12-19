import { friendlyError } from "./friendlyError";
import { isViewAsBlocked, viewAsBlockedText } from "./viewAs";
/**
 * A function the screen calls doesn't exist in the database the site is connected to
 * (PostgREST PGRST202 "Could not find the function … in the schema cache"): the site's code is newer
 * than that database's migrations. Show the owner what it means instead of the raw message.
 */
export function isMissingRpc(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "PGRST202" || /Could not find the function/i.test(error.message ?? "");
}

export function rpcErrorText(error: { code?: string; message?: string } | null | undefined, what = "هذا التقرير"): string {
  if (!error) return "";
  if (isViewAsBlocked(error)) return viewAsBlockedText();
  if (isMissingRpc(error)) {
    return `${what} غير مُفعَّل بعد في قاعدة البيانات المتصلة بالموقع — يجب تطبيق تحديثات قاعدة البيانات (migrations) الجديدة عليها أولاً. وبقية النظام تعمل بشكل طبيعي.`;
  }
  return friendlyError(error.message, error.code);
}
