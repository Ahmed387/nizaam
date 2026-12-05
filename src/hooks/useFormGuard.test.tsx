import { describe, it, expect, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useFormGuard, formSnapshot } from "./useUnsavedChanges";
import { leaveBlocked, __resetLeaveGuards } from "@/lib/leaveGuard";

// owner 2026-12-05 «كل الشاشات … اي شئ فيه ملئ بيانات»: a page form that saves and stays asks before leaving
describe("useFormGuard", () => {
  beforeEach(() => __resetLeaveGuards());

  it("not dirty while loading, nor with the loaded values; dirty once a value changes", () => {
    const { result, rerender } = renderHook(({ v, ready }) => useFormGuard(v, ready), { initialProps: { v: { name: "" }, ready: false } });
    expect(result.current.dirty).toBe(false);
    rerender({ v: { name: "A & N" }, ready: true });
    rerender({ v: { name: "A & N" }, ready: true });
    expect(result.current.dirty).toBe(false);
    expect(leaveBlocked()).toBe(false);
    rerender({ v: { name: "A & N 2" }, ready: true });
    expect(result.current.dirty).toBe(true);
    expect(leaveBlocked()).toBe(true);
  });

  it("markSaved makes the current value the baseline", () => {
    const { result, rerender } = renderHook(({ v }) => useFormGuard(v, true), { initialProps: { v: { x: "1" } } });
    rerender({ v: { x: "1" } });
    rerender({ v: { x: "2" } });
    expect(result.current.dirty).toBe(true);
    act(() => result.current.markSaved());
    rerender({ v: { x: "2" } });
    expect(result.current.dirty).toBe(false);
    expect(leaveBlocked()).toBe(false);
    rerender({ v: { x: "3" } });
    expect(result.current.dirty).toBe(true);
  });

  it("a reload (ready false → true) takes a new baseline", () => {
    const { result, rerender } = renderHook(({ v, ready }) => useFormGuard(v, ready), { initialProps: { v: { a: "1" }, ready: true } });
    rerender({ v: { a: "1" }, ready: true });
    rerender({ v: { a: "9" }, ready: true });
    expect(result.current.dirty).toBe(true);
    rerender({ v: { a: "9" }, ready: false });
    rerender({ v: { a: "9" }, ready: true });
    rerender({ v: { a: "9" }, ready: true });
    expect(result.current.dirty).toBe(false);
  });

  it("an emptied field equals one never filled", () => {
    expect(formSnapshot({ a: "", b: null, c: { d: "" } })).toBe(formSnapshot({ c: {} }));
    expect(formSnapshot({ a: "0" })).not.toBe(formSnapshot({}));
  });
});
