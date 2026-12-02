import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FilterExportButtons } from "./FilterExportButtons";

describe("FilterExportButtons", () => {
  it("بيشغّل مصدّر الصفحة الكامل", async () => {
    const excel = vi.fn(); const pdf = vi.fn();
    render(<FilterExportButtons title="x" excel={excel} pdf={pdf} />);
    fireEvent.click(screen.getByTestId("uf-export-excel"));
    await waitFor(() => expect(excel).toHaveBeenCalled());
    await waitFor(() => expect((screen.getByTestId("uf-export-pdf") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("uf-export-pdf"));
    await waitFor(() => expect(pdf).toHaveBeenCalled());
  });
  it("false يخفي الزر", () => {
    render(<FilterExportButtons title="x" excel={false} />);
    expect(screen.queryByTestId("uf-export-excel")).toBeNull();
    expect(screen.getByTestId("uf-export-pdf")).toBeTruthy();
  });
});
