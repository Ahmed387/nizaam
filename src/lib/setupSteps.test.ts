import { describe, it, expect } from "vitest";
import { SETUP_STEPS, nextStep, setupPercent, showSetupCard, type SetupProgress } from "./setupSteps";

const p = (done: boolean[], dismissed = false): SetupProgress => {
  const keys = ["owner", "telegram", "branches", "users", "eta", "first_doc"].slice(0, done.length);
  return { steps: keys.map((key, i) => ({ key, done: done[i] })), done: done.filter(Boolean).length, total: done.length, dismissed };
};

describe("«جهّز شركتك»", () => {
  it("every server step has a name", () => {
    for (const k of ["owner", "telegram", "branches", "users", "eta", "first_doc"]) expect(SETUP_STEPS[k]?.label).toBeTruthy();
  });
  it("shows while a step is left, hides when done or hidden", () => {
    expect(showSetupCard(p([true, false, true]))).toBe(true);
    expect(showSetupCard(p([true, true, true]))).toBe(false);
    expect(showSetupCard(p([false, false], true))).toBe(false);
    expect(showSetupCard(null)).toBe(false);
  });
  it("points at the first step not done and counts the percent", () => {
    expect(nextStep(p([true, false, false]))).toBe("telegram");
    expect(setupPercent(p([true, true, false, false]))).toBe(50);
  });
});
