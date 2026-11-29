import { describe, it, expect } from "vitest";
import { flatten, parseColor, rgbText } from "./opaqueBg";

describe("the colour a striped row really shows", () => {
  it("reads rgb / rgba", () => {
    expect(parseColor("rgb(1, 2, 3)")).toEqual({ r: 1, g: 2, b: 3, a: 1 });
    expect(parseColor("rgba(10, 20, 30, 0.3)")).toEqual({ r: 10, g: 20, b: 30, a: 0.3 });
    expect(parseColor("rgba(0, 0, 0, 0)")).toEqual({ r: 0, g: 0, b: 0, a: 0 });
  });
  it("a 30% grey row over a white card = a light grey, opaque", () => {
    expect(rgbText(flatten([parseColor("rgba(0, 0, 0, 0.3)"), parseColor("rgb(255, 255, 255)")]))).toBe("rgb(179, 179, 179)");
  });
  it("an opaque row is itself; transparent layers are skipped; nothing opaque → white", () => {
    expect(rgbText(flatten([parseColor("rgb(10, 20, 30)"), parseColor("rgb(255, 0, 0)")]))).toBe("rgb(10, 20, 30)");
    expect(rgbText(flatten([parseColor("rgba(0, 0, 0, 0)"), parseColor("rgb(1, 1, 1)")]))).toBe("rgb(1, 1, 1)");
    expect(rgbText(flatten([parseColor("rgba(0, 0, 0, 0.5)")]))).toBe("rgb(128, 128, 128)");
  });
});
