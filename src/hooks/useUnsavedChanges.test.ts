import { describe, it, expect, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useDirtySnapshot, useUnsavedChanges } from "./useUnsavedChanges";
import { leaveBlocked, __resetLeaveGuards } from "@/lib/leaveGuard";

beforeEach(() => __resetLeaveGuards());

describe("useDirtySnapshot — an edit screen opens filled in", () => {
  it("not dirty while loading, nor right after the document loaded", () => {
    const { result, rerender } = renderHook(({ v, ready }) => useDirtySnapshot(v, ready), { initialProps: { v: { items: [] as number[] }, ready: false } });
    expect(result.current).toBe(false);
    rerender({ v: { items: [1, 2] }, ready: true });
    expect(result.current).toBe(false);
  });
  it("dirty once a value changes, clean again when it is put back", () => {
    const { result, rerender } = renderHook(({ v, ready }) => useDirtySnapshot(v, ready), { initialProps: { v: { q: 1 }, ready: true } });
    rerender({ v: { q: 1 }, ready: true });
    expect(result.current).toBe(false);
    rerender({ v: { q: 2 }, ready: true });
    expect(result.current).toBe(true);
    rerender({ v: { q: 1 }, ready: true });
    expect(result.current).toBe(false);
  });
});

describe("useUnsavedChanges", () => {
  it("guards while dirty, releases on markClean, arms again on a new change, stops on unmount", () => {
    const { result, rerender, unmount } = renderHook(({ d }) => useUnsavedChanges(d, "m"), { initialProps: { d: false } });
    expect(leaveBlocked()).toBe(false);
    rerender({ d: true });
    expect(leaveBlocked()).toBe(true);
    act(() => result.current.markClean());
    expect(leaveBlocked()).toBe(false);          // the move after a save never asks
    rerender({ d: false }); rerender({ d: true });
    expect(leaveBlocked()).toBe(true);           // a new document on the same screen asks again
    unmount();
    expect(leaveBlocked()).toBe(false);
  });
});
