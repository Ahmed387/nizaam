import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const auth: any = { viewAs: null, stopViewAs: vi.fn() };
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth }));
import { ViewAsBar } from "./ViewAsBar";

const show = (url: string) => render(<MemoryRouter initialEntries={[url]}><ViewAsBar /></MemoryRouter>);

describe("ViewAsBar", () => {
  it("shows nothing on his own account", () => {
    auth.viewAs = null;
    show("/");
    expect(screen.queryByTestId("view-as-bar")).toBeNull();
  });

  it("names the employee; «ظبط الصفحة دي» opens the same page in «افتح الصفحة وظبطها»; «خروج» ends it", () => {
    auth.viewAs = { id: "u2", name: "ا/محمد طه", expiresAt: null };
    show("/branch/b1/inventory");
    expect(screen.getByText(/بعين «ا\/محمد طه»/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /ظبط الصفحة دي/ }));
    expect(auth.stopViewAs).toHaveBeenCalledWith("/branch/b1/inventory?perm_for=u2&perm_scope=branch");
    fireEvent.click(screen.getByRole("button", { name: /خروج/ }));
    expect(auth.stopViewAs).toHaveBeenLastCalledWith();
  });
});
