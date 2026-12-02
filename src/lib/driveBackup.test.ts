import { describe, expect, it } from "vitest";
import { backupPlace, driveCard, driveReturn } from "./driveBackup";
import { expiredFolders, FOLDER_MIME, emailFromIdToken } from "../../supabase/functions/_shared/googleDrive.ts";

describe("backupPlace", () => {
  it("drive only after the upload removed the system copy", () => {
    expect(backupPlace({ status: "success", storage_path: "t/backup-1/", drive_uploaded_at: "x", storage_deleted_at: "y" })).toBe("drive");
  });
  it("system while waiting for Drive", () => {
    expect(backupPlace({ status: "success", storage_path: "t/backup-1/" })).toBe("system");
  });
  it("both when pulled back from Drive", () => {
    expect(backupPlace({ status: "success", storage_path: "t/backup-1/", drive_uploaded_at: "x" })).toBe("both");
  });
  it("a failed backup is nowhere", () => {
    expect(backupPlace({ status: "failed", storage_path: null })).toBe("none");
  });
});

describe("driveCard", () => {
  it("not linked asks for the one step and says 7 days", () => {
    const c = driveCard(null);
    expect(c.state).toBe("off");
    expect(c.lines.join(" ")).toContain("7 أيام");
  });
  it("linked shows the account and folder", () => {
    const c = driveCard({ drive_connected: true, drive_email: "owner@gmail.com", drive_folder_name: "Nizam — A&N" });
    expect(c.state).toBe("ok");
    expect(c.lines[0]).toContain("owner@gmail.com");
  });
  it("a linked company with an error is a problem, error first", () => {
    const c = driveCard({ drive_connected: true, last_error: "Google شال الإذن" });
    expect(c.state).toBe("problem");
    expect(c.lines[0]).toBe("Google شال الإذن");
  });
  it("old gateway companies see the re-link message", () => {
    const c = driveCard({ drive_connected: false, last_error: "طريقة الربط اتغيرت" });
    expect(c.state).toBe("off");
    expect(c.lines).toContain("طريقة الربط اتغيرت");
  });
});

describe("driveReturn", () => {
  it("reads the result Google's redirect brings back", () => {
    expect(driveReturn("?tab=backup&drive=connected")).toEqual({ kind: "connected" });
    expect(driveReturn("?drive=error&drive_msg=x")).toEqual({ kind: "error", message: "x" });
    expect(driveReturn("?tab=backup")).toBeNull();
  });
});

describe("expiredFolders (7-day rotation)", () => {
  const now = new Date("2026-12-10T02:00:00Z");
  const f = (name: string, created: string, mimeType = FOLDER_MIME) => ({ id: name, name, createdTime: created, mimeType });
  it("deletes backup folders older than the days kept, never other files", () => {
    const items = [
      f("nizam-backup-2026-12-01", "2026-12-01T01:50:00Z"),
      f("nizam-backup-2026-12-03", "2026-12-03T01:50:00Z"),
      f("nizam-backup-2026-12-09", "2026-12-09T01:50:00Z"),
      f("صور العيلة", "2026-01-01T00:00:00Z"),
      f("nizam-backup-old.json", "2026-01-01T00:00:00Z", "application/json"),
    ];
    expect(expiredFolders(items, 7, now).map((x) => x.name)).toEqual(["nizam-backup-2026-12-01", "nizam-backup-2026-12-03"]);
  });
});

describe("emailFromIdToken", () => {
  it("reads the e-mail of the id_token payload", () => {
    const payload = btoa(JSON.stringify({ email: "owner@gmail.com" })).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
    expect(emailFromIdToken(`h.${payload}.s`)).toBe("owner@gmail.com");
    expect(emailFromIdToken("bad")).toBeNull();
  });
});
