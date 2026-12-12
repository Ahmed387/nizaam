import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

// owner 2026-12-04: «تسوية الوعاء» and «تحويل بين الأوعية» need their own «ظاهر / مخفي» switch on the till page
const hiddenParts = new Set<string>();
const auth = {
  isAdmin: false, isOwner: false, tenantId: "t1", branches: [] as any[], user: { id: "u1" }, roleLabel: (r: string) => r,
  hasRole: () => false,
  canInBranch: () => false,
  can: (k: string) => ![...hiddenParts].some((p) => k.endsWith(`.${p}.view`)),
};
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth, useAuthMaybe: () => auth }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => ({ select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }) }), rpc: vi.fn() } }));
vi.mock("@/components/payments/VesselAccountSelect", () => ({ useHasVesselAccounts: () => false, VesselAccountSelect: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

import { PermCustomizeProvider, autoPartId } from "@/contexts/PermCustomize";
import { VesselTransferButton } from "./VesselTransfers";
import { VesselCountButton } from "./VesselCounts";

const board = { can_count: true, is_owner: true, mode: "owner", vessels: [], counts: [] } as any;
const show = () => render(
  <MemoryRouter initialEntries={["/branch/b1/treasury"]}><PermCustomizeProvider>
    <VesselTransferButton branchId="b1" />
    <VesselCountButton branchId="b1" board={board} />
  </PermCustomizeProvider></MemoryRouter>,
);

describe("till header buttons have their own show / hide switch", () => {
  beforeEach(() => { hiddenParts.clear(); sessionStorage.clear(); });

  it("both buttons show when nothing hides them", () => {
    show();
    expect(screen.getByRole("button", { name: /تحويل بين الأوعية/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /تسوية الوعاء/ })).toBeInTheDocument();
  });

  it("hiding «تحويل بين الأوعية» hides only it", () => {
    hiddenParts.add(autoPartId("btn", "تحويل بين الأوعية"));
    show();
    expect(screen.queryByRole("button", { name: /تحويل بين الأوعية/ })).toBeNull();
    expect(screen.getByRole("button", { name: /تسوية الوعاء/ })).toBeInTheDocument();
  });

  it("hiding «تسوية الوعاء» hides only it", () => {
    hiddenParts.add(autoPartId("btn", "تسوية الوعاء"));
    show();
    expect(screen.queryByRole("button", { name: /تسوية الوعاء/ })).toBeNull();
    expect(screen.getByRole("button", { name: /تحويل بين الأوعية/ })).toBeInTheDocument();
  });
});
