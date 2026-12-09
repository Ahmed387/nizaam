import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HINTS } from "./optionHintTexts";

function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out); else if (/\.tsx$/.test(f) && !/\.test\./.test(f)) out.push(p);
  }
  return out;
}

describe("option hints (owner 2026-12-09 «ضيفها في كله»)", () => {
  it("every hint has a title, a text and an example with a number", () => {
    for (const [k, h] of Object.entries(HINTS)) {
      expect(h.title.length, k).toBeGreaterThan(3);
      expect(h.text.length, k).toBeGreaterThan(20);
      expect(/\d/.test(h.example), k).toBe(true);
    }
  });
  it("every hint is shown on a screen", () => {
    const src = walk("src").map((p) => readFileSync(p, "utf8")).join("\n");
    for (const k of Object.keys(HINTS)) expect(src.includes(`{...HINTS.${k}}`), k).toBe(true);
  });
});
