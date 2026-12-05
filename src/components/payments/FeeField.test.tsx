import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { FeeField } from "./FeeField";
import { bearerOf, feeOf, feeQuestionMissing, feeQuestionProblem, FEE_QUESTION_MISSING } from "@/lib/paymentFee";

describe("«العمولة علينا ولا على العميل/المورد؟» (owner 2026-12-05)", () => {
  it("asks who carries the fee first; the known three choices only after «علينا»", () => {
    const onChange = vi.fn();
    const { rerender } = render(<FeeField method="instapay" amount={10000} mode={undefined} value="" onChange={onChange} direction="in" vesselLabel="انستاباي" />);
    expect(screen.getByText("العمولة علينا ولا على العميل؟")).toBeTruthy();
    expect(screen.queryByText("عمولة ثابتة")).toBeNull();
    expect(screen.getByText("اختر قبل الحفظ")).toBeTruthy();
    fireEvent.click(screen.getByTestId("fee-bearer-us"));
    expect(onChange).toHaveBeenLastCalledWith("none", "");
    rerender(<FeeField method="instapay" amount={10000} mode="none" value="" onChange={onChange} direction="in" vesselLabel="انستاباي" />);
    expect(screen.getByText("لا يوجد عمولة")).toBeTruthy();
    expect(screen.getByText("عمولة ثابتة")).toBeTruthy();
    expect(screen.getByText("عمولة بنسبة %")).toBeTruthy();
  });

  it("«على المورد» shows no fee screen and says nothing is recorded", () => {
    const onChange = vi.fn();
    const { rerender } = render(<FeeField method="vodafone" amount={5000} mode={undefined} value="" onChange={onChange} direction="out" vesselLabel="فودافون كاش" />);
    expect(screen.getByText("العمولة علينا ولا على المورد؟")).toBeTruthy();
    fireEvent.click(screen.getByTestId("fee-bearer-other"));
    expect(onChange).toHaveBeenLastCalledWith("other", "");
    rerender(<FeeField method="vodafone" amount={5000} mode="other" value="" onChange={onChange} direction="out" vesselLabel="فودافون كاش" />);
    expect(screen.queryByText("عمولة ثابتة")).toBeNull();
    expect(screen.getByTestId("fee-hint").textContent).toContain("لا يُسجَّل عندنا أي عمولة");
  });

  it("an employee payment names the employee; a transfer between our branches does not ask", () => {
    render(<FeeField method="instapay" amount={100} mode={undefined} value="" onChange={() => {}} direction="out" otherSide="الموظف" vesselLabel="انستاباي" />);
    expect(screen.getByText("العمولة علينا ولا على الموظف؟")).toBeTruthy();
  });

  it("between two of our branches the fee is ours: no question", () => {
    render(<FeeField method="instapay" amount={100} mode={undefined} value="" onChange={() => {}} direction="both" vesselLabel="انستاباي" />);
    expect(screen.queryByTestId("fee-bearer")).toBeNull();
    expect(screen.getByText("عمولة ثابتة")).toBeTruthy();
  });

  it("cash has no fee box", () => {
    const { container } = render(<FeeField method="cash" amount={100} mode={undefined} value="" onChange={() => {}} direction="in" vesselLabel="نقدي" />);
    expect(container.innerHTML).toBe("");
  });

  it("helpers", () => {
    expect(bearerOf(undefined)).toBeUndefined();
    expect(bearerOf("other")).toBe("other");
    expect(bearerOf("percent")).toBe("us");
    expect(feeOf("instapay", 1000, "other", "5")).toBe(0);
    expect(feeQuestionMissing("instapay", undefined)).toBe(true);
    expect(feeQuestionMissing("cash", undefined)).toBe(false);
    expect(feeQuestionMissing("discounts", undefined, (m) => m === "discounts")).toBe(false);
    expect(feeQuestionMissing("instapay", "none")).toBe(false);
    expect(feeQuestionProblem([{ method: "cash" }, { method: "vodafone", mode: "other" }])).toBeNull();
    expect(feeQuestionProblem([{ method: "vodafone" }])).toBe(FEE_QUESTION_MISSING);
    expect(feeQuestionProblem([{ method: "vodafone", amount: 0 }])).toBeNull();
  });
});
