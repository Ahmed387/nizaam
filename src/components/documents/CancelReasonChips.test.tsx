import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { CancelReasonChips } from "./CancelReasonChips";

function Box() {
  const [v, setV] = useState("");
  return (<><CancelReasonChips value={v} onChange={setV} /><textarea aria-label="سبب" value={v} onChange={(e) => setV(e.target.value)} /></>);
}

describe("CancelReasonChips", () => {
  it("a click fills the reason, a second chip swaps it, typed details stay", () => {
    render(<Box />);
    const box = screen.getByLabelText("سبب") as HTMLTextAreaElement;
    fireEvent.click(screen.getByText("تسجيل مكرر"));
    expect(box.value).toBe("تسجيل مكرر");
    fireEvent.change(box, { target: { value: "تسجيل مكرر — نفس الفاتورة مرتين" } });
    fireEvent.click(screen.getByText("خطأ في المبلغ"));
    expect(box.value).toBe("خطأ في المبلغ — نفس الفاتورة مرتين");
    expect(screen.getByText("خطأ في المبلغ").getAttribute("aria-pressed")).toBe("true");
  });
});
