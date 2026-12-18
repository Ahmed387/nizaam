// «أي تعديل يفتح الشاشة الأصلية ساعة إنشائها» (owner 2026-12-12): an edit is the create screen / window opened with the
// saved data — never a separate «تعديل …» window. This test fails when a NEW separate edit window appears.
// The old ones still waiting to move onto their create window are listed in BEFORE; the list only shrinks.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const BEFORE: Record<string, string> = {
  PriceEditDialog: "تعديل سعر صنف من «كل الفروع» — ينتقل إلى نافذة الصنف",
  ReturnEditDialog: "تاريخ / ملاحظات المرتجع — ينتقل إلى شاشة «تعديل المرتجع»",
};
// windows that answer a request, change many selected documents at once (no create window), or belong to screens the
// owner keeps apart (historical archive). CountEditDialog: an approved stocktake has no create window — the owner approved
// this separate «تعديل بعد الاعتماد» window in the phase 5 spec (2026-12-17).
const NOT_AN_EDIT = /^(Decide\w+|BulkEditDialog|HistoricalInvoiceEditDialog|CountEditDialog)$/;
const WINDOW = /(Dialog|Sheet|Modal|Window|Drawer)$/;

function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx$/.test(f) && !/\.test\./.test(f)) out.push(p);
  }
  return out;
}

function editWindows(): string[] {
  const found = new Set<string>();
  for (const file of walk("src")) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/(?:function|const)\s+([A-Z]\w*)/g)) {
      const name = m[1];
      if (!WINDOW.test(name) || NOT_AN_EDIT.test(name)) continue;
      if (/^Edit[A-Z]/.test(name) || /Edit(Dialog|Sheet|Modal|Window|Drawer)$/.test(name)) found.add(name);
    }
  }
  return [...found].sort();
}

describe("every edit opens the create window", () => {
  it("no new separate edit window", () => {
    const extra = editWindows().filter((n) => !(n in BEFORE));
    expect(extra, `نافذة تعديل منفصلة جديدة: ${extra.join("، ")} — افتح نافذة الإنشاء نفسها بالبيانات المحفوظة (AGENTS.md)`).toEqual([]);
  });
  it("the old list only shrinks (drop a name once it moved)", () => {
    const now = editWindows();
    const gone = Object.keys(BEFORE).filter((n) => !now.includes(n));
    expect(gone, `انقلت — احذفها من BEFORE: ${gone.join("، ")}`).toEqual([]);
  });
});
