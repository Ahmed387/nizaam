import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";

const answers: boolean[] = [];
const asked: any[] = [];
vi.mock("@/components/ConfirmDialog", () => ({
  confirmAlert: (o: any) => { asked.push(o); return Promise.resolve(answers.shift() ?? false); },
}));

import {
  registerLeaveGuard, confirmLeave, leaveBlocked, installLeaveGuard, snapshotOf, __resetLeaveGuards,
  LEAVE_TITLE, LEAVE_STAY, LEAVE_GO,
} from "./leaveGuard";

const tick = () => new Promise((r) => setTimeout(r, 0));

beforeAll(() => installLeaveGuard(window));
beforeEach(() => { __resetLeaveGuards(); answers.length = 0; asked.length = 0; document.body.innerHTML = ""; });

describe("leave guard — «هل تريد مغادرة الصفحة؟»", () => {
  it("a clean screen never asks", async () => {
    registerLeaveGuard(() => false, "x");
    expect(leaveBlocked()).toBe(false);
    expect(await confirmLeave()).toBe(true);
    expect(asked).toHaveLength(0);
  });

  it("asks in Arabic with «البقاء في الصفحة» / «المغادرة دون حفظ» and the screen's own message", async () => {
    registerLeaveGuard(() => true, "لديك فاتورة بيع غير محفوظة.");
    answers.push(false);
    expect(await confirmLeave()).toBe(false);
    expect(asked[0]).toMatchObject({ title: LEAVE_TITLE, description: "لديك فاتورة بيع غير محفوظة.", cancelLabel: LEAVE_STAY, confirmLabel: LEAVE_GO });
    expect(LEAVE_TITLE).toBe("هل تريد مغادرة الصفحة؟");
  });

  it("«البقاء» keeps the guard; «المغادرة» releases it (no second question on the same move)", async () => {
    registerLeaveGuard(() => true, "m");
    answers.push(false);
    expect(await confirmLeave()).toBe(false);
    expect(leaveBlocked()).toBe(true);
    answers.push(true);
    expect(await confirmLeave()).toBe(true);
    expect(leaveBlocked()).toBe(false);
  });

  it("after a save (release) nothing asks; a new change arms it again", async () => {
    const g = registerLeaveGuard(() => true, "m");
    g.release();
    expect(await confirmLeave()).toBe(true);
    g.arm();
    expect(leaveBlocked()).toBe(true);
  });

  it("an unmounted screen stops guarding", () => {
    const g = registerLeaveGuard(() => true, "m");
    g.unregister();
    expect(leaveBlocked()).toBe(false);
  });

  it("one question at a time", async () => {
    registerLeaveGuard(() => true, "m");
    answers.push(true);
    const [a, b] = await Promise.all([confirmLeave(), confirmLeave()]);
    expect(a).toBe(true); expect(b).toBe(true);
    expect(asked).toHaveLength(1);
  });

  it("a link click on a dirty screen is stopped and asks; «البقاء» stays", async () => {
    registerLeaveGuard(() => true, "m");
    const a = document.createElement("a"); a.href = "/admin/dashboard"; a.textContent = "x"; document.body.appendChild(a);
    const seen = vi.fn();
    document.addEventListener("click", seen);
    answers.push(false);
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    a.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(seen).not.toHaveBeenCalled();               // React Router never saw it
    await tick();
    expect(asked).toHaveLength(1);
    document.removeEventListener("click", seen);
  });

  it("«المغادرة» re-clicks the link once, without asking again", async () => {
    registerLeaveGuard(() => true, "m");
    const a = document.createElement("a"); a.href = "/admin/dashboard"; document.body.appendChild(a);
    const seen = vi.fn((e: Event) => e.preventDefault());
    document.addEventListener("click", seen);
    answers.push(true);
    a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    await tick(); await tick();
    expect(seen).toHaveBeenCalledTimes(1);
    expect(asked).toHaveLength(1);
    document.removeEventListener("click", seen);
  });

  it("new-tab clicks, same-page links, external links and «#» are left alone", async () => {
    registerLeaveGuard(() => true, "m");
    const mk = (href: string, attrs: Record<string, string> = {}) => {
      const a = document.createElement("a"); a.setAttribute("href", href);
      for (const [k, v] of Object.entries(attrs)) a.setAttribute(k, v);
      document.body.appendChild(a); return a;
    };
    const click = (el: Element, init: MouseEventInit = {}) => {
      const ev = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init });
      el.dispatchEvent(ev); return ev.defaultPrevented;
    };
    expect(click(mk("/x"), { ctrlKey: true })).toBe(false);
    expect(click(mk("/x", { target: "_blank" }))).toBe(false);
    expect(click(mk("#top"))).toBe(false);
    expect(click(mk("https://example.com/a"))).toBe(false);
    expect(click(mk(window.location.pathname))).toBe(false);
    await tick();
    expect(asked).toHaveLength(0);
  });

  it("closing the tab / refresh: the browser's own question only while dirty", () => {
    let dirty = false;
    registerLeaveGuard(() => dirty, "m");
    const e1 = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e1);
    expect(e1.defaultPrevented).toBe(false);
    dirty = true;
    const e2 = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e2);
    expect(e2.defaultPrevented).toBe(true);
  });

  // browser back / forward (stay / leave) is checked in a real browser: e2e/leave-page.ui.cjs (jsdom's history traversal
  // shares its queue between tests and replays entries of earlier tests)

  it("snapshotOf: same values in any key order are equal; a change is not", () => {
    expect(snapshotOf({ a: 1, b: [{ x: 1, y: 2 }] })).toBe(snapshotOf({ b: [{ y: 2, x: 1 }], a: 1 }));
    expect(snapshotOf({ a: 1 })).not.toBe(snapshotOf({ a: 2 }));
  });
});
