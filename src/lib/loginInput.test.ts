import { describe, it, expect } from "vitest";
import { loginKind, loginToSend, normalizeEgPhone } from "./loginInput";

describe("one sign-in field: email or mobile (owner 2026-11-29)", () => {
  it("reads Egyptian numbers in any form", () => {
    expect(normalizeEgPhone("٠١٠١٢٣٤٥٦٧٨")).toBe("01012345678");
    expect(normalizeEgPhone("+20 101 234 5678")).toBe("01012345678");
    expect(normalizeEgPhone("00201012345678")).toBe("01012345678");
    expect(normalizeEgPhone("1012345678")).toBe("01012345678");
  });
  it("tells an email from a number", () => {
    expect(loginKind("Ahmed@Gmail.com")).toBe("email");
    expect(loginKind("01012345678")).toBe("phone");
    expect(loginKind("٠١٠١٢٣٤٥٦٧٨")).toBe("phone");
    expect(loginKind("")).toBe("empty");
    expect(loginKind("ahmed")).toBe("bad");
    expect(loginKind("0101234")).toBe("bad");
    expect(loginKind("a@b")).toBe("bad");
  });
  it("sends a lower-case email or the normalised number", () => {
    expect(loginToSend(" Ahmed@Gmail.com ")).toBe("ahmed@gmail.com");
    expect(loginToSend("٠١٠ ١٢٣٤ ٥٦٧٨")).toBe("01012345678");
  });
});
