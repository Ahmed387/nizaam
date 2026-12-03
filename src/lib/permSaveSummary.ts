/**
 * «افتح الصفحة وظبطها» (owner 2026-12-03 «اللي احدده من هنا او اظهره او اخفيه هو اللي يظهر او يختفي»):
 * - `linkedToggle`: a box that also needs a page permission (the treasury balance cards need
 *   «أرصدة الخزينة والأوعية» = treasury_balances.view) has ONE switch: showing it opens the permission too,
 *   hiding it hides only that box. No second switch somewhere else.
 * - `saveSummary`: what the owner confirms before «حفظ»: the boxes of this page shown / hidden for the person,
 *   and every change since the last save (before → after), also changes made on other pages.
 * Pure (no React, no Supabase) — tested in permSaveSummary.test.ts.
 */
import { Overrides, RolePerms, effective, keyLabel, parseKey, setOverride } from "@/lib/permissionModel";
import { branchKey } from "@/lib/roles";

export type SummaryPart = { key: string; label: string; need?: string };
export type SummaryChange = { label: string; from: boolean; to: boolean; branch: string | null };

/** Shown for the person: the box AND the permission it needs. */
export function partShown(roles: string[], rolePerms: RolePerms, o: Overrides, key: string, need: string | undefined, branch: string | null): boolean {
  return effective(roles, rolePerms, o, key, branch) && (!need || effective(roles, rolePerms, o, need, branch));
}

/**
 * `siblings`: the other boxes of the page that need the same permission. When this click opens the permission, they
 * stay hidden (each gets its own «مخفي») — only the box the owner clicked appears.
 */
export function linkedToggle(a: {
  roles: string[]; rolePerms: RolePerms; draft: Overrides; key: string; need?: string; branch: string | null; writeBranch: string | null;
  siblings?: string[];
}): Overrides {
  const { roles, rolePerms, key, need, branch, writeBranch } = a;
  let d: Overrides = { ...a.draft };
  const set = (k: string, v: boolean) => {
    d = setOverride(roles, rolePerms, d, k, v, writeBranch);
    // «كل الفروع» on a branch page: a branch-only rule for this key would still win here, so it goes
    if (!writeBranch && branch) { d = { ...d }; delete d[branchKey(k, branch)]; }
  };
  if (partShown(roles, rolePerms, d, key, need, branch)) {
    set(key, false);
    return d;
  }
  if (need && !effective(roles, rolePerms, d, need, branch)) {
    // before: every sibling was hidden by the closed permission — keep it so
    (a.siblings ?? []).filter((k) => k !== key && effective(roles, rolePerms, d, k, branch)).forEach((k) => set(k, false));
    set(need, true);
  }
  if (!effective(roles, rolePerms, d, key, branch)) set(key, true);
  return d;
}

export function saveSummary(a: {
  roles: string[]; rolePerms: RolePerms; saved: Overrides; draft: Overrides; branch: string | null;
  parts: SummaryPart[]; labelOf?: (key: string) => string;
}): { show: string[]; hide: string[]; changed: SummaryChange[] } {
  const { roles, rolePerms, saved, draft, branch, parts } = a;
  const show: string[] = [];
  const hide: string[] = [];
  parts.forEach((p) => (partShown(roles, rolePerms, draft, p.key, p.need, branch) ? show : hide).push(p.label));
  const byKey = new Map(parts.map((p) => [p.key, p.label]));
  const label = (k: string) => byKey.get(k) ?? a.labelOf?.(k) ?? keyLabel(k);
  const changed: SummaryChange[] = [];
  const seen = new Set<string>();
  [...Object.keys(draft), ...Object.keys(saved)].forEach((k) => {
    if (seen.has(k)) return;
    seen.add(k);
    const { key, branch: b } = parseKey(k);
    const from = effective(roles, rolePerms, saved, key, b);
    const to = effective(roles, rolePerms, draft, key, b);
    if (from !== to) changed.push({ label: label(key), from, to, branch: b });
  });
  return { show, hide, changed };
}
