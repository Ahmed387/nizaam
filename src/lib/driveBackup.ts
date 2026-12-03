// Google Drive backups on the backup screen (migration 0309, owner 2026-11-30): where each backup lives and what the
// Drive card says. Pure, so the screen and its tests read the same rules.

export type BackupRowLike = {
  status?: string | null;
  storage_path?: string | null;
  drive_uploaded_at?: string | null;
  storage_deleted_at?: string | null;
  drive_error?: string | null;
};

/** where a backup is: on Drive only, on the system only (waiting for Drive or Drive off), both (pulled back), none */
export function backupPlace(row: BackupRowLike): "drive" | "system" | "both" | "none" {
  if (row.status !== "success") return "none";
  const onDrive = !!row.drive_uploaded_at;
  const onSystem = !!row.storage_path && !row.storage_deleted_at;
  if (onDrive && onSystem) return "both";
  if (onDrive) return "drive";
  if (onSystem) return "system";
  return "none";
}

export const PLACE_LABEL: Record<ReturnType<typeof backupPlace>, string> = {
  drive: "على Google Drive",
  system: "على النظام",
  both: "على Drive + النظام",
  none: "—",
};

export type DriveSettingsLike = {
  drive_connected?: boolean | null;
  drive_email?: string | null;
  drive_folder_name?: string | null;
  drive_keep_days?: number | null;
  last_synced_at?: string | null;
  last_error?: string | null;
};

/** the card: not linked / linked and fine / linked with a problem */
export function driveCard(s: DriveSettingsLike | null | undefined): {
  state: "off" | "ok" | "problem";
  title: string;
  lines: string[];
} {
  const keep = s?.drive_keep_days ?? 7;
  if (!s?.drive_connected) {
    return {
      state: "off",
      title: "Google Drive غير مربوط",
      lines: [
        "اضغط «اربط Google Drive» واختر حساب Google الخاص بك — خطوة واحدة.",
        `كل ليلة تُرفع النسخة إلى Drive الخاص بك، وتُحذف كل نسخة تلقائيًا بعد ${keep} أيام.`,
        ...(s?.last_error ? [s.last_error] : []),
      ],
    };
  }
  const lines = [
    `الحساب: ${s.drive_email ?? "—"}`,
    `الفولدر: ${s.drive_folder_name ?? "—"}`,
    `تُحذف كل نسخة من Drive بعد ${keep} أيام، ولا تبقى أي نسخة على النظام.`,
  ];
  if (s.last_error) return { state: "problem", title: "توجد مشكلة في الرفع إلى Drive", lines: [s.last_error, ...lines] };
  return { state: "ok", title: "Google Drive مربوط", lines };
}

/** «?drive=connected» / «?drive=error&drive_msg=…» after Google sends the owner back */
export function driveReturn(search: string): { kind: "connected" | "error"; message?: string } | null {
  const q = new URLSearchParams(search);
  const d = q.get("drive");
  if (d === "connected") return { kind: "connected" };
  if (d === "error") return { kind: "error", message: q.get("drive_msg") ?? undefined };
  return null;
}
