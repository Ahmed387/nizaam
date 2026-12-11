import { describe, expect, it } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import { EnterNavigator } from "./EnterNavigator";

describe("Enter moves to the next field, then presses the main button", () => {
  it("field → field → main button; a text area keeps its Enter", () => {
    let pressed = 0;
    const { getByTestId } = render(
      <div>
        <EnterNavigator />
        <div role="dialog">
          <input data-testid="a" />
          <textarea data-testid="t" />
          <input data-testid="b" />
          <button data-primary="" onClick={() => pressed++}>حفظ</button>
        </div>
      </div>,
    );
    // jsdom has no layout: make every field "visible"
    document.querySelectorAll("input, textarea").forEach((el) => Object.defineProperty(el, "offsetParent", { get: () => document.body }));
    const a = getByTestId("a"), b = getByTestId("b"), t = getByTestId("t");
    a.focus(); fireEvent.keyDown(a, { key: "Enter" });
    expect(document.activeElement).toBe(b);
    fireEvent.keyDown(t, { key: "Enter" });
    expect(pressed).toBe(0);
    fireEvent.keyDown(b, { key: "Enter" });
    expect(pressed).toBe(1);
  });
});
