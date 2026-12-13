/**
 * «الوردية قبل أي حاجة» (owner «ب … نفذ» 2026-12-03): every employee of a branch — cashier, branch manager, warehouse —
 * opens a shift (counts the drawer) before any other page. The company owner, the general manager (admin), the super
 * admin and partners / monitoring accounts never do. Before the shift only the shift pages are open (and logging out).
 */
export type GateFlags = { isOwner: boolean; isAdmin: boolean; isSuperAdmin: boolean; isViewer: boolean };
export const mustOpenShift = (f: GateFlags) => !(f.isOwner || f.isAdmin || f.isSuperAdmin || f.isViewer);

/** the pages that stay open before the shift */
export const shiftGateFree = (path: string) => /^\/branch\/[^/]+\/shifts\/(open|close)\/?$/.test(path);

export const shiftOpenPath = (branchId: string) => `/branch/${branchId}/shifts/open`;

// a found open shift is remembered for 3 minutes (one read per page otherwise); opening / closing clears it
const KEY = (user: string, branch: string) => `shiftgate:${user}:${branch}`;
const TTL = 3 * 60 * 1000;
export function rememberedOpen(user: string, branch: string, now = Date.now()): boolean {
  try { const v = Number(sessionStorage.getItem(KEY(user, branch)) ?? 0); return v > 0 && now - v < TTL; } catch { return false; }
}
export function rememberOpen(user: string, branch: string, open: boolean, now = Date.now()) {
  try { if (open) sessionStorage.setItem(KEY(user, branch), String(now)); else sessionStorage.removeItem(KEY(user, branch)); } catch { /* storage off */ }
}

// «مين بيفتح وردية» (0381, owner 2026-12-13): the branches where this person does NOT open a shift (owner's setting per
// branch). Read once per sign-in; a failed read keeps the old rule (he opens a shift).
let exemptCache: { user: string; at: number; branches: string[] } | null = null;
const EXEMPT_TTL = 5 * 60 * 1000;
export async function fetchExemptBranches(user: string, read: () => Promise<string[]>, now = Date.now()): Promise<string[]> {
  if (exemptCache && exemptCache.user === user && now - exemptCache.at < EXEMPT_TTL) return exemptCache.branches;
  try { const b = await read(); exemptCache = { user, at: now, branches: b }; return b; } catch { return []; }
}
export const clearExemptCache = () => { exemptCache = null; };
/** the branches this person must open a shift in */
export const branchesNeedingShift = (mine: string[], exempt: string[]) => mine.filter((b) => !exempt.includes(b));
