import { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { PermButton, PermNeed, PermRoutePage, textOfNode, usePermCustomize } from "@/contexts/PermCustomize";
import { useAuth } from "@/contexts/AuthContext";
import { AppRole } from "@/lib/roles";
import { Loader2 } from "lucide-react";

export function ProtectedRoute({
  children,
  roles,
  adminOnly,
  superAdminOnly,
  ownerOnly,
  perm,
  orPerms,
}: {
  children: ReactNode;
  roles?: AppRole[];
  adminOnly?: boolean;
  superAdminOnly?: boolean;
  ownerOnly?: boolean;
  /** Optional permission key (e.g. "sales.view"). When provided, takes precedence over `roles`. */
  perm?: string;
  /** Any of these keys also opens the page (OR-ed with `perm`): an edit page opens for whoever the owner gave the edit
   *  («تعديل بموافقة المالك» — doc_edit_*.update / .direct) even without the create key (owner 2026-12-05). */
  orPerms?: string[];
}) {
  const { user, loading, ctxReady, isAdmin, isSuperAdmin, isOwner, isViewer, hasRole, tenant, signOut, can, branches } = useAuth();
  const loc = useLocation();

  if (loading || (user && !ctxReady)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user) return <Navigate to="/login" state={{ from: loc }} replace />;

  if (tenant?.is_suspended && !isSuperAdmin) {
    signOut();
    return <Navigate to={`/suspended?slug=${tenant.slug}`} replace />;
  }

  // «/setup-wizard» is for the platform owner only (creating a company = bootstrap-tenant, super admin only, owner
  // 2026-11-19 «نفذ»): a company admin is never sent there — it could not finish it and was locked in a loop.

  // Bulk-created logins must change their password before using the system.
  if (
    (user as any)?.user_metadata?.must_change_password === true &&
    !loc.pathname.startsWith("/profile")
  ) {
    return <Navigate to="/profile" replace state={{ mustChangePassword: true }} />;
  }

  // المراقب: قراءة فقط — ممنوع من شاشات الإعدادات وترحيل/زرع البيانات، وممنوع من مسارات الشركاء/السوبر أدمن
  // الشريك يملك رؤية مركزية (قراءة فقط) لكل الفروع + بوابته الخاصة؛ لا يُمنع من /partner حتى لو معه دور المراقب.
  const isPartner = hasRole("partner");
  const VIEWER_BLOCKED = [
    "/admin/settings",
    ...(isPartner ? [] : ["/partner"]), "/super",
  ];
  const centralRead = isViewer || isPartner;
  const viewerOnly = centralRead && !isAdmin && !isSuperAdmin;
  if (viewerOnly && VIEWER_BLOCKED.some((p) => loc.pathname.startsWith(p))) {
    return <Navigate to="/" replace />;
  }
  // Branch URL guard: a user may only open /branch/<id>/* for branches assigned to them (by branch_id).
  // Admins / super admins / the tenant owner / viewers / partners (read-only) keep access to every branch.
  const branchMatch = loc.pathname.match(/^\/branch\/([^/]+)/);
  if (branchMatch && !isAdmin && !isSuperAdmin && !isOwner && !centralRead) {
    const allowed = branches.some((b) => b.id === branchMatch[1]);
    if (!allowed) return <Navigate to="/" replace />;
  }

  // المراقب: استثناء محدود — قراءة فقط لشاشات الإدارة/الفروع المصرح بها (مش كل مسار في النظام)
  const VIEWER_ALLOWED_PREFIXES = ["/admin", "/branch", "/profile", "/guide"];
  const viewerRead =
    viewerOnly && (loc.pathname === "/" || VIEWER_ALLOWED_PREFIXES.some((p) => loc.pathname.startsWith(p)));

  // Gates are OR-ed: an explicitly granted permission can unlock a page that is
  // otherwise owner/admin/role gated.
  const gates: boolean[] = [];
  if (ownerOnly) gates.push(isOwner || isSuperAdmin || viewerRead);
  if (superAdminOnly) gates.push(isSuperAdmin);
  if (adminOnly) gates.push(isAdmin || viewerRead);
  if (roles) gates.push(isAdmin || viewerRead || roles.some((r) => hasRole(r)));
  if (perm) gates.push(can(perm) || viewerRead || (orPerms ?? []).some((k) => can(k)));
  if (gates.length > 0 && !gates.some(Boolean)) return <Navigate to="/" replace />;
  // A page the owner closed for a manager / viewer / partner (migration 0114) stays closed even though their
  // role would normally open it. Only «.view» keys: write keys keep the old read-only rules for viewers.
  if (perm && perm.endsWith(".view") && !isOwner && !isSuperAdmin && (isAdmin || viewerOnly) && !can(perm)) {
    return <Navigate to="/" replace />;
  }


  // every page under a route knows its catalogue page (its «<page>.<action>» key) — so cards / tabs / columns of a
  // document or a sub-page (e.g. /branch/x/sales/123) are switchable too (permissions 0114)
  return <PermRoutePage perm={perm}>{children}</PermRoutePage>;
}

/**
 * Inline permission gate for buttons / sections inside pages. Hides children when the permission is missing
 * (`branch` given → that branch's rule, like canInBranch).
 * In «افتح الصفحة وظبطها» (owner 2026-12-04 «اي صلاحية اختارها … اظهرها او اخفيها حتى لو مش من اختصاصه تتفعله»):
 * the button is always drawn with its own switch, linked to `perm` — showing it to an employee who lacks the
 * permission («مقفول عليه — فعّلها له») opens that permission for him; hiding it hides only the button.
 */
/** `bare`: the children already carry their own switch (a <PermPart>) — only link it to `perm` */
export function PermGate({ perm, branch, label, bare, fallback = null, children }: { perm: string; branch?: string | null; label?: string; bare?: boolean; fallback?: ReactNode; children: ReactNode }) {
  const { can, canInBranch } = useAuth();
  const c = usePermCustomize();
  if (c.active && perm) {
    const text = (label ?? textOfNode(children)).replace(/\s+/g, " ").trim();
    return <PermNeed perm={perm}>{text && !bare ? <PermButton label={text}>{children}</PermButton> : children}</PermNeed>;
  }
  const ok = !perm || (branch !== undefined ? canInBranch(perm, branch ?? null) : can(perm));
  return ok ? <>{children}</> : <>{fallback}</>;
}
