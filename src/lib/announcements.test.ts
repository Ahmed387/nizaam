import { describe, it, expect } from "vitest";
import { dismissIds, readDismissed, visibleAnnouncements, type Announcement } from "./announcements";

const A = (id: number): Announcement => ({ id, title: "t" + id, body: null, level: "info" });

describe("announcements", () => {
  it("hides the ones closed on this device", () => {
    expect(visibleAnnouncements([A(1), A(2)], [1]).map((a) => a.id)).toEqual([2]);
  });
  it("forgets closed ids that are no longer showing", () => {
    expect(dismissIds([A(3), A(4)], [1, 3], 4)).toEqual([3, 4]);
  });
  it("reads a broken store as empty", () => {
    expect(readDismissed({ getItem: () => "{bad" })).toEqual([]);
    expect(readDismissed({ getItem: () => "[1,\"x\",2]" })).toEqual([1, 2]);
    expect(readDismissed(null)).toEqual([]);
  });
});
