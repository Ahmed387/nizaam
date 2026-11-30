import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";

/**
 * Printed HTML (printReport / printHtml / window.open) is a STRING, so a «PermTable» tag inside it is an unknown
 * element: the browser drops thead / tr / td and the printed table comes out as loose text (owner 2026-11-30 «صلحهم»).
 * Print strings write the table tag as <${"table"}> — this test finds any PermTable tag inside a template string.
 */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f) ? [p] : [];
  });
}

/** line numbers of «<PermTable» / «</PermTable» inside template strings (tracks `…${ … }…` nesting) */
export function permTableInStrings(src: string): number[] {
  const out: number[] = [];
  const stack: ("tpl" | "brace")[] = [];
  let inTpl = false, line = 1, i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "\n") line++;
    if (inTpl) {
      if (c === "\\") { i += 2; continue; }
      if (c === "`") inTpl = false;
      else if (src.startsWith("${", i)) { stack.push("tpl"); inTpl = false; i += 2; continue; }
      else if (src.startsWith("<PermTable", i) || src.startsWith("</PermTable", i)) out.push(line);
    } else if (c === "`") inTpl = true;
    else if (c === "{" && stack.length) stack.push("brace");
    else if (c === "}" && stack.length) { if (stack.pop() === "tpl") inTpl = true; }
    else if (src.startsWith("//", i)) { const j = src.indexOf("\n", i); i = j < 0 ? src.length : j; continue; }
    else if (c === '"' || c === "'") {
      const q = c; i++;
      while (i < src.length && src[i] !== q && src[i] !== "\n") { if (src[i] === "\\") i++; i++; }
    }
    i++;
  }
  return out;
}

describe("print HTML never carries a PermTable tag", () => {
  it("the scanner finds one inside a template string and ignores JSX", () => {
    expect(permTableInStrings("const a = `<PermTable><thead></thead></PermTable>`;")).toEqual([1, 1]);
    expect(permTableInStrings("const a = `x ${y ? `<PermTable>` : ''}`;")).toEqual([1]);
    expect(permTableInStrings("return (<PermTable className='w'>\n</PermTable>);")).toEqual([]);
    expect(permTableInStrings('const a = `<${"table"}><thead></thead></${"table"}>`;')).toEqual([]);
  });
  it("no source file prints one", () => {
    const bad = files("src").filter((f) => !f.endsWith("PermTable.tsx"))
      .map((f) => ({ f, lines: permTableInStrings(readFileSync(f, "utf8")) })).filter((x) => x.lines.length);
    expect(bad.map((x) => `${x.f}:${x.lines.join(",")}`)).toEqual([]);
  });
});
