// Google Drive through the company's own OAuth link (migration 0309, owner 2026-11-30 «النسخة تترفع على Google Drive
// الأونر … بعد أسبوع تتمسح» + «الربط سهل على العميل من خطوة واحدة» for every company).
// One Google OAuth app for the whole platform: its Client ID / Secret live only in the function secrets
// GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET (set once by the platform owner, never typed in the app).
// Each company keeps its own refresh token in public.backup_drive_tokens (service role only).
// Scope drive.file: the app sees ONLY the folders / files it created — never the rest of the owner's Drive.

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
export const FOLDER_MIME = "application/vnd.google-apps.folder";

// read through globalThis so the pure helpers below can also be unit-tested from the app (vitest has no Deno)
const env = (k: string): string => ((globalThis as any).Deno?.env?.get(k) as string | undefined) ?? "";

export function oauthClient(): { id: string; secret: string } | null {
  const id = env("GOOGLE_OAUTH_CLIENT_ID");
  const secret = env("GOOGLE_OAUTH_CLIENT_SECRET");
  return id && secret ? { id, secret } : null;
}

export function callbackUrl(): string {
  return `${env("SUPABASE_URL").replace(/\/$/, "")}/functions/v1/drive-connect`;
}

export class DriveError extends Error {
  constructor(message: string, readonly status = 0, readonly revoked = false) { super(message); }
}

async function googleError(res: Response, what: string): Promise<DriveError> {
  const text = await res.text().catch(() => "");
  let msg = text.slice(0, 300);
  try { const j = JSON.parse(text); msg = j?.error?.message ?? j?.error_description ?? j?.error ?? msg; } catch { /* keep raw */ }
  return new DriveError(`${what} [${res.status}]: ${msg}`, res.status, /invalid_grant/i.test(text));
}

/** Exchange the one-time code from the consent screen. */
export async function exchangeCode(code: string): Promise<{ refresh_token?: string; access_token: string; id_token?: string }> {
  const c = oauthClient();
  if (!c) throw new DriveError("ربط Google Drive غير مُجهَّز على المنصة");
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: c.id, client_secret: c.secret, redirect_uri: callbackUrl(), grant_type: "authorization_code" }),
  });
  if (!res.ok) throw await googleError(res, "Google token");
  return await res.json();
}

/** A fresh access token (1 hour) from the stored refresh token. `revoked` = the owner removed the access. */
export async function accessToken(refreshToken: string): Promise<string> {
  const c = oauthClient();
  if (!c) throw new DriveError("ربط Google Drive غير مُجهَّز على المنصة");
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ refresh_token: refreshToken, client_id: c.id, client_secret: c.secret, grant_type: "refresh_token" }),
  });
  if (!res.ok) throw await googleError(res, "Google token");
  return (await res.json()).access_token;
}

export async function revokeToken(token: string): Promise<void> {
  await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: "POST" }).catch(() => {});
}

/** E-mail inside the id_token (it came straight from Google over TLS, so no signature check is needed here). */
export function emailFromIdToken(idToken?: string): string | null {
  if (!idToken) return null;
  try {
    const part = idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = JSON.parse(atob(part + "===".slice((part.length + 3) % 4)));
    return typeof json.email === "string" ? json.email : null;
  } catch { return null; }
}

export async function createFolder(token: string, name: string, parent?: string | null): Promise<string> {
  const res = await fetch(`${API}/files?fields=id`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME, ...(parent ? { parents: [parent] } : {}) }),
  });
  if (!res.ok) throw await googleError(res, "إنشاء فولدر على Drive");
  return (await res.json()).id;
}

/** true when the folder still exists and is not in the trash. */
export async function folderAlive(token: string, id: string): Promise<boolean> {
  const res = await fetch(`${API}/files/${encodeURIComponent(id)}?fields=id,trashed`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 404) return false;
  if (!res.ok) throw await googleError(res, "قراءة فولدر Drive");
  return !(await res.json()).trashed;
}

export type DriveItem = { id: string; name: string; size?: string; createdTime: string; mimeType: string };

export async function listChildren(token: string, parent: string, onlyFolders = false): Promise<DriveItem[]> {
  const out: DriveItem[] = [];
  let pageToken = "";
  const q = `'${parent}' in parents and trashed = false${onlyFolders ? ` and mimeType = '${FOLDER_MIME}'` : ""}`;
  do {
    const u = new URL(`${API}/files`);
    u.searchParams.set("q", q);
    u.searchParams.set("fields", "nextPageToken, files(id, name, size, createdTime, mimeType)");
    u.searchParams.set("pageSize", "1000");
    if (pageToken) u.searchParams.set("pageToken", pageToken);
    const res = await fetch(u, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw await googleError(res, "قراءة محتوى Drive");
    const j = await res.json();
    out.push(...(j.files ?? []));
    pageToken = j.nextPageToken ?? "";
  } while (pageToken);
  return out;
}

/** Resumable upload (works for any size up to the Drive limit) — two calls: open the session, send the bytes. */
export async function uploadFile(token: string, parent: string, name: string, bytes: Uint8Array, mime: string): Promise<string> {
  const open = await fetch(`${UPLOAD}/files?uploadType=resumable&fields=id`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": mime, "X-Upload-Content-Length": String(bytes.byteLength),
    },
    body: JSON.stringify({ name, parents: [parent] }),
  });
  if (!open.ok) throw await googleError(open, `رفع ${name}`);
  const session = open.headers.get("Location");
  if (!session) throw new DriveError(`رفع ${name}: لم يُرجع Google رابط الرفع`);
  const put = await fetch(session, { method: "PUT", headers: { "Content-Type": mime }, body: bytes });
  if (!put.ok) throw await googleError(put, `رفع ${name}`);
  return (await put.json()).id;
}

export async function downloadFile(token: string, id: string): Promise<Uint8Array> {
  const res = await fetch(`${API}/files/${encodeURIComponent(id)}?alt=media`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw await googleError(res, "تنزيل من Drive");
  return new Uint8Array(await res.arrayBuffer());
}

export async function deleteFile(token: string, id: string): Promise<void> {
  const res = await fetch(`${API}/files/${encodeURIComponent(id)}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok && res.status !== 404) throw await googleError(res, "الحذف من Drive");
}

/** Folders older than `days` days (by Drive's createdTime) — the 7-day rotation. Pure, so it is unit-tested. */
export function expiredFolders(items: Pick<DriveItem, "id" | "name" | "createdTime" | "mimeType">[], days: number, now = new Date()) {
  const limit = now.getTime() - days * 86_400_000;
  return items.filter((f) => f.mimeType === FOLDER_MIME && /^nizam-backup-/.test(f.name) && Date.parse(f.createdTime) < limit);
}
