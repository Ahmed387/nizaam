// One backup folder → the company owner's Google Drive (migration 0309, owner 2026-11-30: «النسخة تترفع على Google
// Drive الأونر»، «بعد اسبوع تتمسح»، no copy kept on Supabase).
// Callers: cron «nizam-drive-sync» (x-cron-secret = system_cron_tokens 'backup-to-drive') or the company owner
// («ارفعها على Drive دلوقتي»). Body { backup_id }.
//   1. sub-folder «nizam-backup-<stamp>» under the company folder (made again if the owner deleted it)
//   2. every file of the Supabase backup folder, one by one; a file already there with the same size is skipped, so a
//      call that ran out of time is simply sent again and continues
//   3. all files there → `drive_uploaded_at`, then the Supabase copy is deleted (`storage_deleted_at`)
//   4. Drive folders older than `drive_keep_days` (7) are deleted, with their `system_backups` rows
// A failure keeps the Supabase copy and writes `system_backups.drive_error` + `backup_settings.last_error`; the owner
// is alerted by «مهام أوتوماتيك وقفت» (background_jobs_status → notify_job_failures) and by a notification here.
import { createClient } from "npm:@supabase/supabase-js@2";
import { isCronCall } from "../_shared/cron.ts";
import {
  DriveError, FOLDER_MIME, accessToken, createFolder, deleteFile, downloadFile, expiredFolders, folderAlive, listChildren,
  uploadFile,
} from "../_shared/googleDrive.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const BUCKET = "system-backups";
const TIME_BUDGET_MS = 110_000; // stop before the edge worker's limit; the next call continues

async function listStorage(admin: any, dir: string): Promise<{ name: string; size: number }[]> {
  const out: { name: string; size: number }[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await admin.storage.from(BUCKET).list(dir, { limit: 1000, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw error;
    for (const f of data ?? []) if (f.id) out.push({ name: f.name, size: Number((f as any).metadata?.size ?? 0) });
    if (!data || data.length < 1000) break;
  }
  return out;
}

async function notifyOwners(admin: any, tenantId: string, title: string, body: string) {
  try {
    const { data: owners } = await admin.from("user_roles").select("user_id").eq("tenant_id", tenantId).in("role", ["owner", "admin"]);
    const ids = [...new Set((owners ?? []).map((r: any) => r.user_id))];
    if (ids.length) await admin.from("notifications").insert(ids.map((uid) => ({
      user_id: uid, tenant_id: tenantId, title, body, type: "general", link: "/admin/settings?tab=backup", related_entity: "system_backups",
    })));
  } catch (e) { console.warn("notify", e); }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const started = Date.now();
  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const body = await req.json().catch(() => ({}));
  const backupId = String(body?.backup_id ?? "");
  if (!/^[0-9a-f-]{36}$/.test(backupId)) return json({ error: "backup_id مطلوب" }, 400);

  // ---- who: the cron job, or the owner of that backup's company
  const byCron = await isCronCall(req, admin, "backup-to-drive");
  const { data: bk } = await admin.from("system_backups").select("*").eq("id", backupId).maybeSingle();
  if (!bk) return json({ error: "النسخة غير موجودة" }, 404);
  if (!byCron) {
    const auth = req.headers.get("Authorization");
    if (!auth) return json({ error: "Unauthorized" }, 401);
    const authClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
    const { data: claims } = await authClient.auth.getClaims(auth.replace("Bearer ", ""));
    const uid = claims?.claims?.sub as string | undefined;
    if (!uid) return json({ error: "Unauthorized" }, 401);
    const { data: roles } = await admin.from("user_roles").select("tenant_id").eq("user_id", uid).eq("role", "owner").eq("tenant_id", bk.tenant_id);
    if (!roles?.length) return json({ error: "رفع النسخة إلى Drive لصاحب الشركة فقط" }, 403);
  }
  const tenantId = bk.tenant_id as string;

  const fail = async (message: string, revoked = false) => {
    await admin.from("system_backups").update({ drive_error: message }).eq("id", backupId);
    await admin.from("backup_settings").update({
      last_error: revoked ? "سحب Google الإذن — اضغط «اربط Google Drive» مرة أخرى" : message,
      ...(revoked ? { drive_connected: false } : {}),
    }).eq("tenant_id", tenantId);
    if (revoked || (bk.drive_tries ?? 0) >= 3 || !byCron) {
      await notifyOwners(admin, tenantId, "❌ لم تُرفع النسخة الاحتياطية إلى Google Drive",
        revoked ? "سُحب الإذن من حساب Google — افتح «النسخ الاحتياطي» واضغط «اربط Google Drive»"
          : `النسخة ما زالت محفوظة على النظام. السبب: ${message.slice(0, 160)}`);
    }
    return json({ ok: false, error: message }, 500);
  };

  try {
    if (bk.status !== "success" || !String(bk.storage_path ?? "").endsWith("/")) return json({ error: "هذه النسخة ليست مجلدًا مكتملًا" }, 400);
    const pull = body?.action === "pull";
    if (pull && byCron) return json({ error: "التنزيل من Drive لصاحب الشركة فقط" }, 403);
    if (!pull && bk.drive_uploaded_at) return json({ ok: true, already: true });
    const { data: settings } = await admin.from("backup_settings").select("*").eq("tenant_id", tenantId).maybeSingle();
    const { data: tok } = await admin.from("backup_drive_tokens").select("refresh_token").eq("tenant_id", tenantId).maybeSingle();
    if (!settings?.drive_connected || !tok?.refresh_token) return json({ error: "Google Drive غير مربوط" }, 400);

    let token: string;
    try { token = await accessToken(tok.refresh_token); }
    catch (e: any) { return await fail(e?.message ?? String(e), e instanceof DriveError && e.revoked); }

    // «نزّلها من Drive»: the folder comes back to Supabase so «فحص» / «تنزيل» / «استعادة» work on it again
    if (pull) {
      if (!bk.drive_folder_id || !bk.drive_uploaded_at) return json({ error: "هذه النسخة ليست على Drive" }, 400);
      if (!(await folderAlive(token, bk.drive_folder_id))) return json({ error: "حُذف مجلدها من Drive" }, 404);
      const dir = String(bk.storage_path).replace(/\/$/, "");
      const items = (await listChildren(token, bk.drive_folder_id)).filter((f) => f.mimeType !== FOLDER_MIME);
      for (const f of items) {
        const bytes = await downloadFile(token, f.id);
        const { error } = await admin.storage.from(BUCKET).upload(`${dir}/${f.name}`, bytes, {
          contentType: f.name.endsWith(".json") ? "application/json" : "application/gzip", upsert: true,
        });
        if (error) throw new Error(`حفظ ${f.name}: ${error.message}`);
      }
      await admin.from("system_backups").update({ storage_deleted_at: null }).eq("id", backupId);
      return json({ ok: true, pulled: items.length });
    }

    // 1) company folder, then this backup's folder
    let root = settings.drive_folder_id as string | null;
    if (!root || !(await folderAlive(token, root))) {
      const { data: tenant } = await admin.from("tenants").select("name").eq("id", tenantId).maybeSingle();
      const name = `Nizam — ${tenant?.name ?? "الشركة"}`;
      root = await createFolder(token, name);
      await admin.from("backup_settings").update({ drive_folder_id: root, drive_folder_name: name }).eq("tenant_id", tenantId);
    }
    let sub = bk.drive_folder_id as string | null;
    if (!sub || !(await folderAlive(token, sub))) {
      sub = await createFolder(token, `nizam-${bk.filename}`, root);
      await admin.from("system_backups").update({ drive_folder_id: sub }).eq("id", backupId);
    }

    // 2) the files
    const dir = String(bk.storage_path).replace(/\/$/, "");
    const files = await listStorage(admin, dir);
    if (!files.length) return await fail("ملفات النسخة غير موجودة على النظام");
    const there = new Map((await listChildren(token, sub)).map((f) => [f.name, Number(f.size ?? -1)]));
    let sent = 0;
    for (const f of files) {
      if (there.get(f.name) === f.size) continue;
      if (Date.now() - started > TIME_BUDGET_MS) {
        // let the cron send it again soon: the next call skips what is already there
        await admin.from("system_backups").update({ drive_sent_at: null, drive_tries: Math.max(0, (bk.drive_tries ?? 1) - 1) }).eq("id", backupId);
        return json({ ok: true, partial: true, sent, left: files.length - there.size - sent });
      }
      const { data: blob, error } = await admin.storage.from(BUCKET).download(`${dir}/${f.name}`);
      if (error || !blob) throw new Error(`قراءة ${f.name}: ${error?.message ?? "فارغ"}`);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await uploadFile(token, sub, f.name, bytes, f.name.endsWith(".json") ? "application/json" : "application/gzip");
      sent++;
    }

    // 3) everything is on Drive: check, then drop the Supabase copy
    const after = new Map((await listChildren(token, sub)).map((f) => [f.name, Number(f.size ?? -1)]));
    const missing = files.filter((f) => after.get(f.name) !== f.size);
    if (missing.length) return await fail(`${missing.length} ملف لم تُرفع بشكل صحيح (${missing[0].name})`);
    const now = new Date().toISOString();
    await admin.from("system_backups").update({ drive_uploaded_at: now, drive_error: null }).eq("id", backupId);
    await admin.from("backup_settings").update({ last_synced_at: now, last_error: null }).eq("tenant_id", tenantId);
    for (let i = 0; i < files.length; i += 100) {
      await admin.storage.from(BUCKET).remove(files.slice(i, i + 100).map((f) => `${dir}/${f.name}`));
    }
    await admin.from("system_backups").update({ storage_deleted_at: new Date().toISOString() }).eq("id", backupId);
    // older copies on Supabase go too — the owner keeps backups on his Drive only (one pulled back for a restore
    // stays listed: its Drive copy is still there)
    const { data: older } = await admin.from("system_backups").select("id, storage_path, drive_uploaded_at")
      .eq("tenant_id", tenantId).eq("status", "success").is("storage_deleted_at", null).lt("created_at", bk.created_at);
    for (const o of older ?? []) {
      const sp = String(o.storage_path ?? "");
      if (sp.endsWith("/")) {
        const old = await listStorage(admin, sp.slice(0, -1)).catch(() => []);
        for (let i = 0; i < old.length; i += 100) await admin.storage.from(BUCKET).remove(old.slice(i, i + 100).map((f) => `${sp}${f.name}`));
      } else if (sp) {
        await admin.storage.from(BUCKET).remove([sp]);
      }
      if (o.drive_uploaded_at) await admin.from("system_backups").update({ storage_deleted_at: new Date().toISOString() }).eq("id", o.id);
      else await admin.from("system_backups").delete().eq("id", o.id);
    }

    // 4) the 7-day rotation on Drive
    const keep = Number(settings.drive_keep_days ?? 7);
    const old = expiredFolders(await listChildren(token, root, true), keep);
    for (const f of old) {
      await deleteFile(token, f.id);
      await admin.from("system_backups").delete().eq("tenant_id", tenantId).eq("drive_folder_id", f.id).not("storage_deleted_at", "is", null);
    }
    return json({ ok: true, files: files.length, sent, deleted_old: old.length });
  } catch (e: any) {
    return await fail(e?.message ?? String(e), e instanceof DriveError && e.revoked);
  }
});
