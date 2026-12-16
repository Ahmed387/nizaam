import { describe, expect, it } from "vitest";
import { isPlatformOwnerOnly, notificationTarget } from "./NotificationBell";

describe("notificationTarget", () => {
  it("an e-invoice notification opens that invoice's page", () => {
    expect(notificationTarget({ link: "/admin/eta-invoices", related_entity: "eta_documents", related_entity_id: "d-1" }))
      .toBe("/admin/eta-invoices/d-1");
  });
  it("other notifications keep their link", () => {
    expect(notificationTarget({ link: "/admin/approvals", related_entity: "approval_requests", related_entity_id: "x" })).toBe("/admin/approvals");
    expect(notificationTarget({ link: null })).toBeNull();
  });
  it("an e-invoice notification without an id falls back to the page", () => {
    expect(notificationTarget({ link: "/admin/eta-invoices", related_entity: "eta_documents", related_entity_id: null })).toBe("/admin/eta-invoices");
  });
});

describe("platform owner (0391)", () => {
  it("never opens a company page", () => {
    expect(notificationTarget({ link: "/admin/executive-insights" }, { platformOwner: true })).toBeNull();
    expect(notificationTarget({ link: "/admin/eta-invoices", related_entity: "eta_documents", related_entity_id: "d-1" }, { platformOwner: true })).toBeNull();
  });
  it("still opens platform pages", () => {
    expect(notificationTarget({ link: "/super/branch-requests" }, { platformOwner: true })).toBe("/super/branch-requests");
  });
  it("only a super admin with no company role counts", () => {
    expect(isPlatformOwnerOnly(["super_admin"])).toBe(true);
    expect(isPlatformOwnerOnly(["super_admin", "owner"])).toBe(false);
    expect(isPlatformOwnerOnly(["admin"])).toBe(false);
    expect(isPlatformOwnerOnly([])).toBe(false);
  });
});
