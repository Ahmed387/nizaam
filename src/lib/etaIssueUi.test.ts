import { describe, expect, it } from "vitest";
import {
  ETA_GROUPS, canDecline, canSend, deadlineText, defaultPaymentCode, egsUploadRows, groupCount, isLateReceipt, suggestEgsCode,
} from "@/lib/etaIssue";
import { etaQrText } from "@/hooks/useEtaQr";
import { inboxVisible, INBOX_CATS } from "@/lib/inbox";

describe("«الإصدار للمنظومة» screen helpers (0326)", () => {
  it("every outbox status is in exactly one group", () => {
    const all = ETA_GROUPS.flatMap((g) => g.statuses);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(13);
  });
  it("group counts add the statuses of the group", () => {
    expect(groupCount({ queued: 2, sending: 1, submitted: 4, valid: 9 }, "sending")).toBe(7);
    expect(groupCount({ invalid: 1, error: 2 }, "problems")).toBe(3);
    expect(groupCount(null, "ask")).toBe(0);
  });
  it("send / decline only where the server allows them", () => {
    expect(canSend("waiting_owner")).toBe(true);
    expect(canSend("declined")).toBe(true);
    expect(canSend("valid")).toBe(false);
    expect(canDecline("declined")).toBe(false);
    expect(canDecline("review")).toBe(true);
  });
  it("the 24-hour window: time left, warning under 3 hours, late after it", () => {
    const now = new Date("2026-12-05T10:00:00Z");
    expect(deadlineText("2026-12-05T20:30:00Z", now)).toEqual({ text: "متبقٍ 10 س 30 د", tone: "ok" });
    expect(deadlineText("2026-12-05T12:15:00Z", now)?.tone).toBe("warn");
    expect(deadlineText("2026-12-05T09:20:00Z", now)).toEqual({ text: "انتهت المهلة منذ 40 د", tone: "bad" });
    expect(deadlineText(null, now)).toBeNull();
    expect(isLateReceipt("2026-12-04T09:00:00Z", now)).toBe(true);
    expect(isLateReceipt("2026-12-04T11:00:00Z", now)).toBe(false);
  });
  it("payment codes and EGS codes", () => {
    expect(defaultPaymentCode("cash")).toBe("C");
    expect(defaultPaymentCode("bank")).toBe("V");
    expect(defaultPaymentCode("vodafone")).toBe("O");
    expect(suggestEgsCode("123456789", " 1105 ")).toBe("EG-123456789-1105");
    const rows = egsUploadRows("123456789", [{ sku: "12", name: "غسالة", item_code: null }, { sku: "13", name: "ثلاجة", item_code: "EG-123456789-X" }]);
    expect(rows[0]["Item Code"]).toBe("EG-123456789-12");
    expect(rows[1]["Item Code"]).toBe("EG-123456789-X");
    expect(rows[0]["Code Type"]).toBe("EGS");
  });
  it("the receipt QR is printed only once the receipt reached the system", () => {
    const d = { status: "valid", kind: "receipt", uuid: "ab".repeat(32), rin: "123456789", env: "prod", issued_at: "2026-12-05T10:00:00Z", total: "1140" };
    const q = etaQrText(d)!;
    expect(q).toContain("ab".repeat(32));
    expect(q).toContain("IssuerRIN:123456789");
    expect(etaQrText({ ...d, status: "review" })).toBeNull();
    expect(etaQrText({ ...d, kind: "invoice" })).toBeNull();
    expect(etaQrText({ ...d, uuid: null })).toBeNull();
    expect(etaQrText(null)).toBeNull();
  });
  it("the inbox has the «eta» kind for the owner and whoever may decide", () => {
    expect(INBOX_CATS.some((c) => c.key === "eta")).toBe(true);
    const base = { isOwner: false, isAdmin: false, isBranchManager: false, stockBranches: [], moneyBranches: [] };
    expect(inboxVisible({ ...base, can: () => false }).eta).toBe(false);
    expect(inboxVisible({ ...base, can: (k) => k === "eta_issue.update" }).eta).toBe(true);
    expect(inboxVisible({ ...base, isOwner: true, can: () => false }).eta).toBe(true);
  });
});
