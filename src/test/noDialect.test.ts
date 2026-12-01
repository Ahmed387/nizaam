// حارس اللغة: يمنع عودة الألفاظ العامية إلى النصوص الظاهرة للمستخدم.
// يفحص ملفات المصدر (دون التعليقات) ويستثني ملفات الاستيراد لأنها تطابق بيانات الملفات المرفوعة بالعامية.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const AR = "ء-ي";
const BANNED = [
  "النهاردة", "النهارده", "امبارح", "إمبارح", "دلوقتي", "دلوقت", "ازاي", "إزاي", "عشان", "علشان",
  "مفيش", "لسه", "الحاجات", "بتاع", "بتاعت", "الخزنة", "الأدمن", "الادمن", "السيستم", "الباسورد",
  "الإيميل", "الايميل", "الجروب", "الضرايب", "الكاشير", "الأونر", "الاونر", "متسجل", "هتلاقي", "هتشوف",
];
const RX = new RegExp(`(?<![${AR}])(${BANNED.join("|")})(?![${AR}])`);
const SKIP = [
  "historicalExcelImporter", "sahl-import", "parse-price-list", "CsvImportPanel", "ExcelImportDialog",
  "sahlArchive", "noDialect.test",
];

function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(f) && !/\.test\./.test(f) && !SKIP.some((s) => p.includes(s))) out.push(p);
  }
  return out;
}

function codeLines(text: string): { n: number; line: string }[] {
  const res: { n: number; line: string }[] = [];
  let block = false;
  text.split("\n").forEach((raw, i) => {
    const s = raw.trim();
    if (block) { if (s.includes("*/")) block = false; return; }
    if (s.startsWith("/*")) { if (!s.includes("*/")) block = true; return; }
    if (s.startsWith("//") || s.startsWith("*")) return;
    if (raw.includes("legacy-data")) return;
    res.push({ n: i + 1, line: raw.replace(/\s\/\/.*$/, "") });
  });
  return res;
}

describe("لا عامية في واجهة النظام", () => {
  it("لا توجد ألفاظ عامية في نصوص src وأوامر الخادم", () => {
    const hits: string[] = [];
    for (const root of ["src", "supabase/functions"]) {
      for (const p of walk(root)) {
        for (const { n, line } of codeLines(readFileSync(p, "utf8"))) {
          const m = RX.exec(line);
          if (m) hits.push(`${p}:${n} «${m[1]}»`);
        }
      }
    }
    expect(hits).toEqual([]);
  });
});
