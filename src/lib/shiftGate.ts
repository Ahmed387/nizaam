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
