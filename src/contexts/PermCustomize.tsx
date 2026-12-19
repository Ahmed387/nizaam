import { cloneElement, createContext, Fragment, isValidElement, ReactElement, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Button, setButtonWrap } from "@/components/ui/button";
import { useInRouterContext, useLocation, useNavigate } from "react-router-dom";
import { Eye, EyeOff, Lock, Loader2, Save, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { AppRole, DEFAULT_ROLE_PERMISSIONS, ROLE_LABELS } from "@/lib/roles";
import { PERMISSION_CATALOG, PagePart, pageForPath, partKey } from "@/lib/permissionCatalog";
import { Overrides, RolePerms, effective, fromRows, keyLabel, toRows } from "@/lib/permissionModel";
import { linkedToggle, partShown, saveSummary } from "@/lib/permSaveSummary";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { rpcErrorText } from "@/lib/rpcError";
import { CompanyRole, isTplRole, tplId, withCompanyRole } from "@/lib/companyRoles";

/**
 * «افتح الصفحة وظبطها» (owner decision 2026-10-24): any page opened with `?perm_for=<user id>` shows, on every
 * <PermPart>, a «ظاهر / مخفي» button for THAT person. On a branch page the change is for that branch only
 * («الفرع ده بس») or for every branch («كل الفروع»). «اعرضها كما يراها» shows the page as he will see it.
 * Owner / manager only; saving goes through save_user_permissions (migration 0114).
 */
type Meta = { page: string; part: string; info?: PagePart; label?: string; need?: string };
interface Customize {
  active: boolean;
  preview: boolean;
  targetName: string;
  isVisible: (key: string, need?: string) => boolean;
  /** 2026-12-04: is the permission a box needs open for him (else its switch reads «مقفول عليه — فعّلها له») */
  needOpen: (need?: string) => boolean;
  toggle: (key: string, need?: string) => void;
  register: (key: string, meta: Meta) => () => void;
}

const Ctx = createContext<Customize>({ active: false, preview: false, targetName: "", isVisible: () => true, needOpen: () => true, toggle: () => {}, register: () => () => {} });
export const usePermCustomize = () => useContext(Ctx);

const partInfo = (page: string, part: string) =>
  PERMISSION_CATALOG.flatMap((s) => s.pages).find((p) => p.key === page)?.parts.find((x) => x.id === part);

export function PermCustomizeProvider({ children }: { children: ReactNode }) {
  const { isAdmin, isOwner, tenantId, roleLabel, branches } = useAuth();
  const loc = useLocation();
  const nav = useNavigate();
  const qs = new URLSearchParams(loc.search);
  // who is being set up: a person (?perm_for=<user id>) or a role (?perm_role=<ready role | tpl:<id>>).
  // It stays on while moving between pages (sidebar links drop the query) until «خروج» (owner 2026-10-25).
  type Tgt = { kind: "user" | "role"; id: string };
  const urlUser = qs.get("perm_for");
  const urlRole = qs.get("perm_role");
  const [sticky, setSticky] = useState<Tgt | null>(() => {
    try { const v = sessionStorage.getItem("perm_customize"); return v ? (JSON.parse(v) as Tgt) : null; } catch { return null; }
  });
  useEffect(() => {
    const t: Tgt | null = urlUser ? { kind: "user", id: urlUser } : urlRole ? { kind: "role", id: urlRole } : null;
    if (!t) return;
    setSticky(t);
    try { sessionStorage.setItem("perm_customize", JSON.stringify(t)); } catch { /* private mode */ }
  }, [urlUser, urlRole]);
  const tgt: Tgt | null = urlUser ? { kind: "user", id: urlUser } : urlRole ? { kind: "role", id: urlRole } : sticky;
  const target = tgt?.id ?? null;
  const targetKey = tgt ? `${tgt.kind}:${tgt.id}` : null;
  const roleMode = tgt?.kind === "role";
  const allowed = !!tgt && (isAdmin || isOwner);
  const urlBranch = /^\/branch\/([^/]+)/.exec(loc.pathname)?.[1] ?? null;
  const [scopeBranch, setScopeBranch] = useState(qs.get("perm_scope") === "branch");
  // the provider lives above the routes: follow «perm_scope» each time a page is opened from the permissions screen
  const urlScope = qs.get("perm_scope") === "branch";
  useEffect(() => { if (urlUser) setScopeBranch(urlScope); }, [urlScope, urlUser, loc.pathname]);
  const [state, setState] = useState<{
    key: string; uid: string; name: string; roles: string[]; roleNames: string[]; rolePerms: RolePerms; saved: Overrides; draft: Overrides;
    role?: { id: string; base: RolePerms; tpl: CompanyRole | null };
  } | null>(null);
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const registry = useRef(new Map<string, Meta>());
  const [, bump] = useState(0);

  const loadRolePerms = async () => {
    const { data } = await supabase.from("role_permissions" as any).select("role, permission_key, allowed").eq("tenant_id", tenantId!);
    const pmap: RolePerms = {};
    ((data ?? []) as any[]).forEach((r) => ((pmap[r.role] = pmap[r.role] ?? {})[r.permission_key] = !!r.allowed));
    Object.entries(DEFAULT_ROLE_PERMISSIONS).forEach(([r, d]) => { if (!pmap[r]) pmap[r] = { ...d }; });
    return pmap;
  };

  useEffect(() => {
    if (!allowed || !tenantId || !tgt || state?.key === targetKey) return;
    (async () => {
      if (tgt.kind === "role") {
        // a role: what everyone on it sees (changes are saved into the role itself)
        const pmap = await loadRolePerms();
        let tpl: CompanyRole | null = null;
        if (isTplRole(tgt.id)) {
          const { data } = await supabase.from("permission_templates" as any).select("id, name, base_role, perms").eq("id", tplId(tgt.id)).maybeSingle();
          if (data) tpl = { ...(data as any), perms: (data as any).perms ?? {} };
        }
        const eff = tpl ? withCompanyRole([tpl.base_role], pmap, tpl) : { roles: [tgt.id], permsByRole: pmap };
        setState({ key: targetKey!, uid: tgt.id, name: tpl ? tpl.name : roleLabel(tgt.id), roles: eff.roles, rolePerms: eff.permsByRole, roleNames: [], saved: {}, draft: {}, role: { id: tgt.id, base: pmap, tpl } });
        return;
      }
      const [prof, roles, pmap, ups, cr] = await Promise.all([
        supabase.from("profiles").select("name, username").eq("id", tgt.id).maybeSingle(),
        supabase.from("user_roles").select("role").eq("user_id", tgt.id),
        loadRolePerms(),
        supabase.from("user_permissions" as any).select("permission_key, allowed, branch_id").eq("user_id", tgt.id),
        supabase.from("user_company_roles" as any).select("permission_templates(id, name, base_role, perms)").eq("user_id", tgt.id).maybeSingle(),
      ]);
      const rs0 = ((roles.data ?? []) as any[]).map((r) => r.role as string).filter((r) => r !== "owner");
      // on a company role (migration 0115): resolve like the server — his role's differences over its ready role
      const tpl = (cr as any)?.data?.permission_templates;
      const eff = withCompanyRole(rs0, pmap, tpl ? { id: tpl.id, name: tpl.name, base_role: tpl.base_role, perms: tpl.perms ?? {} } : null);
      const o = fromRows((ups.data ?? []) as any[]);
      setState({ key: targetKey!, uid: tgt.id, name: (prof.data as any)?.name || (prof.data as any)?.username || "الموظف", roles: eff.roles, rolePerms: eff.permsByRole, roleNames: tpl ? [tpl.name] : rs0, saved: o, draft: o });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, targetKey, tenantId, state?.key]);

  const active = allowed && !!state && state.key === targetKey;
  const writeBranch = !roleMode && scopeBranch && urlBranch ? urlBranch : null;
  // a box inside <PermNeed perm> is shown only when that permission is open too — ONE switch for both (2026-12-03)
  const isVisible = useCallback((key: string, need?: string) => (state ? partShown(state.roles, state.rolePerms, state.draft, key, need, urlBranch) : true), [state, urlBranch]);
  const needOpen = useCallback((need?: string) => (!need || !state ? true : effective(state.roles, state.rolePerms, state.draft, need, urlBranch)), [state, urlBranch]);
  const siblingsOf = (need?: string) => (need ? Array.from(registry.current.entries()).filter(([, m]) => m.need === need).map(([k]) => k) : []);
  const toggle = useCallback((key: string, need?: string) => setState((s) =>
    (s ? { ...s, draft: linkedToggle({ roles: s.roles, rolePerms: s.rolePerms, draft: s.draft, key, need, branch: urlBranch, writeBranch, siblings: siblingsOf(need) }) } : s)), [urlBranch, writeBranch]);
  // names of every box met while setting him up (also on pages left since), for the summary before saving
  const labels = useRef(new Map<string, string>());
  const register = useCallback((key: string, meta: Meta) => {
    registry.current.set(key, meta);
    labels.current.set(key, meta.info?.label ?? meta.label ?? meta.part);
    bump((n) => n + 1);
    return () => { registry.current.delete(key); bump((n) => n + 1); };
  }, []);

  const parts = Array.from(registry.current.entries());
  const hiddenCount = parts.filter(([k, m]) => !isVisible(k, m.need)).length;
  const dirty = !!state && JSON.stringify(state.draft) !== JSON.stringify(state.saved);

  const exit = () => {
    setSticky(null);
    try { sessionStorage.removeItem("perm_customize"); } catch { /* ignore */ }
    if (roleMode) nav(`/admin/settings?tab=permissions&role=${encodeURIComponent(target ?? "")}`);
    else nav(`/admin/settings?tab=user-permissions&user=${target}${writeBranch ? `&branch=${writeBranch}` : ""}`);
  };
  const save = async (andExit: boolean) => {
    if (!state) return;
    setSaving(true);
    let error: any = null;
    if (state.role) {
      const { id, base, tpl } = state.role;
      if (tpl) {
        // company role: its differences over its ready role, nothing stored that the ready role already gives
        const perms: Record<string, boolean> = { ...tpl.perms, ...state.draft };
        Object.keys(perms).forEach((k) => { if (effective([tpl.base_role], base, {}, k) === perms[k]) delete perms[k]; });
        ({ error } = await supabase.from("permission_templates" as any).update({ perms, updated_at: new Date().toISOString() } as any).eq("id", tpl.id));
        if (!error) {
          const nt = { ...tpl, perms };
          const eff = withCompanyRole([tpl.base_role], base, nt);
          setState({ ...state, rolePerms: eff.permsByRole, roles: eff.roles, saved: {}, draft: {}, role: { id, base, tpl: nt } });
        }
      } else {
        const rows = Object.entries(state.draft).map(([k, v]) => ({ tenant_id: tenantId, role: id, permission_key: k, allowed: v }));
        ({ error } = rows.length ? await supabase.from("role_permissions" as any).upsert(rows, { onConflict: "tenant_id,role,permission_key" }) : { error: null });
        if (!error) {
          const nb = { ...base, [id]: { ...(base[id] ?? {}), ...state.draft } };
          setState({ ...state, rolePerms: nb, saved: {}, draft: {}, role: { id, base: nb, tpl: null } });
        }
      }
    } else {
      ({ error } = await supabase.rpc("save_user_permissions" as any, { p_user: state.uid, p_rows: toRows(state.draft) } as any));
      if (!error) setState({ ...state, saved: state.draft });
    }
    setSaving(false);
    if (error) return toast.error(rpcErrorText(error, "حفظ الصلاحيات"));
    toast.success(state.role ? `تم حفظ دور «${state.name}» — وصل لكل ما عليه` : `تم حفظ ما يظهر لـ ${state.name}`);
    if (andExit) exit();
  };
  const setAll = (visible: boolean | null) => setState((s) => {
    if (!s) return s;
    let d = { ...s.draft };
    parts.forEach(([k, m]) => {
      if (visible === null) {
        [k, m.need].forEach((x) => { if (!x) return; delete d[x]; if (urlBranch) delete d[`${x}@${urlBranch}`]; });
      } else if (!partShown(s.roles, s.rolePerms, d, k, m.need, urlBranch)) {
        d = linkedToggle({ roles: s.roles, rolePerms: s.rolePerms, draft: d, key: k, need: m.need, branch: urlBranch, writeBranch, siblings: siblingsOf(m.need) });
      }
    });
    return { ...s, draft: d };
  });
  // «حفظ» first shows what he will see (owner 2026-12-03 «يظهر شاشة يقول انت هتظهر للموظف كذا»)
  const [confirm, setConfirm] = useState<null | { andExit: boolean }>(null);
  const summary = state && confirm ? saveSummary({
    roles: state.roles, rolePerms: state.rolePerms, saved: state.saved, draft: state.draft, branch: urlBranch,
    parts: parts.map(([k, m]) => ({ key: k, label: m.info?.label ?? m.label ?? m.part, need: m.need })),
    labelOf: (k) => labels.current.get(k) ?? keyLabel(k),
  }) : null;
  const branchName = (id: string | null) => (id ? branches.find((b: any) => b.id === id)?.name ?? "فرع" : null);

  const value = useMemo<Customize>(() => ({ active, preview, targetName: state?.name ?? "", isVisible, needOpen, toggle, register }), [active, preview, state?.name, isVisible, needOpen, toggle, register]);
  const pages = PERMISSION_CATALOG.flatMap((s) => s.pages.map((p) => ({ ...p, section: s.label }))).filter((p) => p.route);
  const goTo = (key: string) => {
    const p = pages.find((x) => x.key === key);
    if (!p) return;
    // a branch page opened from a company page goes to the first branch
    const b = urlBranch ?? branches[0]?.id ?? null;
    const to = p.route!.includes(":branch") ? (b ? p.route!.replace(":branch", b) : null) : p.route!;
    if (!to) return toast.message("لا يوجد فرع تفتح فيه هذه الصفحة");
    nav(`${to}?${roleMode ? `perm_role=${encodeURIComponent(target ?? "")}` : `perm_for=${target}${scopeBranch ? "&perm_scope=branch" : ""}`}`);
  };
  const offscreen = parts.filter(([, m]) => m.info?.offscreen);

  return (
    <Ctx.Provider value={value}>
      {active && (
        <div dir="rtl" role="region" aria-label="شريط ضبط الصفحة" className="sticky top-0 z-[60] bg-slate-900 text-white">
          <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
            <span className="flex items-center gap-2 font-extrabold"><Eye className="w-4 h-4" aria-hidden="true" /> {roleMode ? <>تضبط دور «{state!.name}» — يُطبَّق على كل الموظفين الذين لهم هذا الدور</> : <>تضبط ما يظهر لـ {state!.name} ({state!.roleNames.map((r) => roleLabel(r)).join("، ") || "بدون دور"})</>}</span>
            <span className="text-slate-300">{parts.length ? `${hiddenCount} مخفي من ${parts.length} في هذه الصفحة` : "لا توجد في هذه الصفحة أجزاء قابلة للضبط بعد"}</span>
            {urlBranch && !roleMode && (
              <span role="radiogroup" aria-label="التغيير لمن" className="flex rounded-lg border border-slate-500 overflow-hidden">
                <button type="button" role="radio" aria-checked={scopeBranch} onClick={() => setScopeBranch(true)} className={`min-h-[34px] px-3 font-bold ${scopeBranch ? "bg-white text-slate-900" : ""}`}>هذا الفرع فقط</button>
                <button type="button" role="radio" aria-checked={!scopeBranch} onClick={() => setScopeBranch(false)} className={`min-h-[34px] px-3 font-bold ${!scopeBranch ? "bg-white text-slate-900" : ""}`}>كل الفروع</button>
              </span>
            )}
            <label className="sr-only" htmlFor="perm-page">صفحة أخرى</label>
            <select id="perm-page" value="" onChange={(e) => goTo(e.target.value)} className="min-h-[34px] rounded-lg bg-slate-800 border border-slate-500 px-2 text-white">
              <option value="">انتقل لصفحة أخرى…</option>
              {pages.map((p) => <option key={p.key} value={p.key}>{p.section} ← {p.label}</option>)}
            </select>
            <span className="flex-1" />
            <button type="button" aria-pressed={preview} onClick={() => setPreview((v) => !v)} className="min-h-[34px] rounded-lg border border-slate-500 px-3 font-bold hover:bg-slate-800">{preview ? "أعد الأزرار" : "اعرضها كما يراها"}</button>
            <button type="button" onClick={() => setAll(true)} className="min-h-[34px] rounded-lg border border-slate-500 px-3 font-bold hover:bg-slate-800">أظهر الكل</button>
            <button type="button" onClick={() => setAll(null)} className="min-h-[34px] rounded-lg border border-slate-500 px-3 font-bold hover:bg-slate-800"><RotateCcw className="w-3.5 h-3.5 inline ml-1" aria-hidden="true" />أعده للقالب</button>
            <button type="button" disabled={saving || !dirty} onClick={() => setConfirm({ andExit: false })} className="min-h-[34px] rounded-lg border border-slate-500 px-3 font-bold hover:bg-slate-800 disabled:opacity-50">حفظ</button>
            <button type="button" disabled={saving} onClick={() => (dirty ? setConfirm({ andExit: true }) : exit())} className="min-h-[34px] rounded-lg bg-white text-slate-900 px-3 font-extrabold disabled:opacity-50">
              {saving ? <Loader2 className="w-4 h-4 animate-spin inline" /> : <Save className="w-4 h-4 inline ml-1" aria-hidden="true" />} {dirty ? "حفظ وخروج" : "خروج"}
            </button>
          </div>
          {!preview && offscreen.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 px-4 pb-2.5 text-xs">
              <span className="text-slate-300">أجزاء غير باينة الآن:</span>
              {offscreen.map(([k, m]) => {
                const v = isVisible(k, m.need);
                return (
                  <button key={k} type="button" aria-pressed={v} onClick={() => toggle(k, m.need)}
                    className={`min-h-[32px] rounded-full px-3 font-bold border ${v ? "bg-emerald-500/20 border-emerald-400 text-emerald-100" : "bg-transparent border-rose-400 text-rose-200"}`}>
                    {m.info ? `${m.info.kind}: ${m.info.label}` : (m.label ?? m.part)} — {v ? "ظاهر ✓" : "مخفي"}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
      {summary && (
        <Dialog open onOpenChange={(o) => { if (!o) setConfirm(null); }}>
          <DialogContent dir="rtl" overlayClassName="z-[70]" className="z-[70] max-w-lg max-h-[85vh] overflow-y-auto" data-testid="perm-save-summary">
            <DialogHeader>
              <DialogTitle>{roleMode ? <>حفظ دور «{state!.name}»</> : <>حفظ ما سيظهر لـ {state!.name}</>}</DialogTitle>
              <DialogDescription>
                {roleMode ? "يُطبَّق على كل الموظفين الذين لهم هذا الدور." : writeBranch ? `في ${branchName(writeBranch)} فقط.` : "في كل الفروع."} راجع القائمة قبل التأكيد.
              </DialogDescription>
            </DialogHeader>
            {summary.changed.length > 0 && (
              <section aria-label="ما تغير" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
                <h3 className="font-extrabold mb-1">ما تغير منذ آخر حفظ ({summary.changed.length})</h3>
                <ul className="space-y-1">
                  {summary.changed.map((c, i) => (
                    <li key={i}>✏️ {c.label}{c.branch ? ` — ${branchName(c.branch)}` : ""}: <b>{c.from ? "ظاهر" : "مخفي"}</b> ← <b className={c.to ? "text-emerald-700" : "text-rose-700"}>{c.to ? "ظاهر" : "مخفي"}</b></li>
                  ))}
                </ul>
              </section>
            )}
            {parts.length > 0 && (
              <div className="grid gap-3 sm:grid-cols-2 text-sm">
                <section aria-label="سيظهر" className="rounded-lg border border-emerald-300 bg-emerald-50 p-3">
                  <h3 className="font-extrabold mb-1 text-emerald-800">✅ سيظهر في هذه الصفحة ({summary.show.length})</h3>
                  {summary.show.length ? <ul className="space-y-0.5">{summary.show.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="text-muted-foreground">لا شيء</p>}
                </section>
                <section aria-label="سيختفي" className="rounded-lg border border-rose-300 bg-rose-50 p-3">
                  <h3 className="font-extrabold mb-1 text-rose-800">🚫 سيختفي في هذه الصفحة ({summary.hide.length})</h3>
                  {summary.hide.length ? <ul className="space-y-0.5">{summary.hide.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="text-muted-foreground">لا شيء</p>}
                </section>
              </div>
            )}
            <DialogFooter className="gap-2 sm:gap-2">
              <button type="button" onClick={() => setConfirm(null)} className="min-h-[40px] rounded-lg border px-4 font-bold">الرجوع للتعديل</button>
              <button type="button" disabled={saving} onClick={async () => { const x = confirm!.andExit; setConfirm(null); await save(x); }}
                className="min-h-[40px] rounded-lg bg-primary text-primary-foreground px-4 font-extrabold disabled:opacity-50">تأكيد الحفظ</button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {children}
    </Ctx.Provider>
  );
}

/**
 * A box of a page (card, table, column, button, dialog) the owner can show or hide per person and per branch.
 * Normal use: renders the children only when `can("part.<page>.<part>.view")` (follows the page when unset).
 * In customize mode: adds a «ظاهر / مخفي» button for the person being set up. Every PermPart must be listed in
 * PAGE_PARTS (permissionCatalog.ts) — a test fails otherwise.
 */
/** true inside a PermPart, so a card / table that tags itself automatically doesn't get a second switch. */
const InPart = createContext(false);

/** The permission the boxes inside need (treasury balances → «أرصدة الخزينة والأوعية»): their switch opens it too. */
const NeedCtx = createContext<string | undefined>(undefined);
/** `perm` left out: the boxes inside need nothing more (e.g. the till filters drawn inside the balance grid). */
export function PermNeed({ perm, children }: { perm?: string; children: ReactNode }) {
  return <NeedCtx.Provider value={perm}>{children}</NeedCtx.Provider>;
}

/** `compact`: a small button — its switch is an eye on its corner (the words «مخفي — أظهره» covered the buttons beside it) */
export function PermPart({ page, part, label, auto, group, compact, children, className }: { page: string; part: string; label?: string; auto?: boolean; group?: boolean; compact?: boolean; children: ReactNode; className?: string }) {
  const { can } = useAuth();
  // a hand-tagged box covers the cards inside it; an automatic one (a Card by its title) lets them keep their own switch
  const parentInside = useContext(InPart);
  // `group`: a box of several cards — the box has a switch AND every card inside keeps its own
  const inside = auto || group ? parentInside : true;
  const c = usePermCustomize();
  const key = partKey(page, part);
  const info = partInfo(page, part);
  const name = info?.label ?? label ?? part;
  const need = useContext(NeedCtx);
  const { register, active } = c;
  useEffect(() => (active ? register(key, { page, part, info, label, need }) : undefined), [active, register, key, page, part, info, label, need]);
  if (!c.active) return can(key) ? <InPart.Provider value={inside}>{children}</InPart.Provider> : null;
  const visible = c.isVisible(key, need);
  if (c.preview || info?.offscreen) return visible ? <InPart.Provider value={inside}>{children}</InPart.Provider> : null;
  // a button behind a permission closed for him keeps the words «مقفول عليه — فعّلها له»: that click opens the permission
  const small = !!compact && !(need && !c.needOpen(need));
  return (
    <div className={`relative rounded-xl ${visible ? "ring-2 ring-emerald-400/60" : "ring-2 ring-dashed ring-rose-400/70"} ${className ?? ""}`} data-perm-part={key}>
      <div className={visible ? "" : "opacity-40 pointer-events-none select-none"} aria-hidden={!visible}><InPart.Provider value={inside}>{children}</InPart.Provider></div>
      <button type="button" data-am-skip="" aria-pressed={visible} aria-label={`${visible ? "إخفاء" : need && !c.needOpen(need) ? "فعّل" : "إظهار"} ${name} عن ${c.targetName}`} onClick={() => c.toggle(key, need)}
        title={need ? `مربوط بصلاحية «${keyLabel(need)}»${!c.needOpen(need) ? " — مقفولة عليه، الضغط يفتحها له" : ""}` : small ? (visible ? "ظاهر — اضغط للإخفاء" : `مخفي عن ${c.targetName} — اضغط للإظهار`) : undefined}
        className={small
          ? `absolute -top-3 -left-2 z-10 flex items-center justify-center w-7 h-7 rounded-full shadow ${visible ? "bg-emerald-50 text-emerald-800 border border-emerald-300" : "bg-rose-600 text-white border border-rose-600"}`
          : `absolute -top-3 left-3 z-10 flex items-center gap-1 min-h-[32px] rounded-full px-3 text-xs font-extrabold shadow ${visible ? "bg-emerald-50 text-emerald-800 border border-emerald-300" : "bg-white text-rose-700 border border-rose-300"}`}>
        {visible ? <Eye className="w-3.5 h-3.5" aria-hidden="true" /> : <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />}
        {!small && (visible ? "ظاهر" : need && !c.needOpen(need) ? "مقفول عليه — فعّلها له" : "مخفي — أظهره")}
        {!small && info?.sensitive && <Lock className="w-3 h-3" aria-label="رقم حساس" />}
      </button>
      {!visible && !small && <span className="absolute bottom-2 left-2 z-10 rounded-full bg-rose-600 text-white text-[11px] font-extrabold px-2 py-0.5">مخفي عن {c.targetName}</span>}
    </div>
  );
}

/**
 * For things that must not carry their own overlay (a tab button whose content is already a PermPart):
 * normal mode → can(part key); customize mode → always shown, the toggle lives on the content.
 * Returns a checker for one page: `const on = usePartVisible("reports"); on("tab_charts")`.
 */
export function usePartVisible(page: string): (part: string) => boolean {
  const { can } = useAuth();
  const c = usePermCustomize();
  return (part: string) => (c.active ? true : can(partKey(page, part)));
}

/** Short stable id from a label: «صافي الربح» → «a1b2c3» (djb2, base 36) — part ids must be [a-z0-9_]. */
export function autoPartId(prefix: string, label: string): string {
  let h = 5381;
  for (let i = 0; i < label.length; i++) h = ((h << 5) + h + label.charCodeAt(i)) >>> 0;
  return `${prefix}_${h.toString(36)}`;
}

/** The catalogue page of the current route (null outside a router or on a page that isn't in the catalogue). */
const RoutePage = createContext<string | null>(null);
const PAGE_KEYS = new Set(PERMISSION_CATALOG.flatMap((s) => s.pages.map((p) => p.key)));
/** Set by ProtectedRoute from its `perm` («sales.view» → «sales») when that page is in the catalogue. */
export function PermRoutePage({ perm, children }: { perm?: string; children: ReactNode }) {
  const page = perm ? perm.replace(/\.[^.]+$/, "") : null;
  return <RoutePage.Provider value={page && PAGE_KEYS.has(page) ? page : null}>{children}</RoutePage.Provider>;
}

export function useCurrentPermPage(): string | null {
  const fromRoute = useContext(RoutePage);
  const inRouter = useInRouterContext();
  // eslint-disable-next-line react-hooks/rules-of-hooks -- inRouter never changes for a mounted tree
  const path = inRouter ? useLocation().pathname : null;
  const fromPath: string | null = path ? (pageForPath(path)?.key ?? null) : null;
  return fromPath ?? fromRoute;
}

/**
 * Every card (StatCard / MetricCardWithHint) tags itself: on a catalogue page, outside any PermPart, it becomes the part
 * «card_<hash of its label>» — so «افتح الصفحة وظبطها» can hide any card on any page without hand-tagging it.
 */
export function AutoPart({ prefix, label, children }: { prefix: string; label: unknown; children: ReactNode }) {
  return <AutoPartInner prefix={prefix} label={label} kind="كارت">{children}</AutoPartInner>;
}

/** Any custom card markup: `<PermCard label="رصيد الخزنة دلوقتي">…</PermCard>` — its own switch on any catalogue page. */
export function PermCard({ label, children }: { label: string; children: ReactNode }) {
  return <AutoPartInner prefix="card" label={label} kind="كارت">{children}</AutoPartInner>;
}

function AutoPartInner({ prefix, label, kind, children }: { prefix: string; label: unknown; kind: string; children: ReactNode }) {
  const inside = useContext(InPart);
  const page = useCurrentPermPage();
  const text = typeof label === "string" || typeof label === "number" ? String(label) : null;
  if (inside || !page || !text) return <>{children}</>;
  return <PermPart page={page} part={autoPartId(prefix, text)} label={`${kind} «${text}»`} auto compact={prefix === "btn"}>{children}</PermPart>;
}

const tabPartId = (value: string) => `tab_${value.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase().replace(/[^a-z0-9_]/g, "_")}`;

/**
 * Every <TabsTrigger> / <TabsContent> on a catalogue page is the part «tab_<value>»: hidden → the tab button and its
 * content both disappear. In «افتح الصفحة وظبطها» the switch sits on the tab button (the content is only shown).
 * `need` (owner 2026-12-19 «اللى عطيتة صلاحية تشتغل عندة او تظهر عنده»): a tab the page also opens only with a permission
 * of its own (<TabsTrigger need="admin_catalog_pricelist.view">) — its eye reads «ظاهر» only when that permission is open
 * for him too, and showing it opens the permission (one switch, like PermNeed). Without it the eye said «ظاهر» while the
 * tab stayed closed for him (قائمة اسعار الشركات for محمد طه).
 */
export function AutoTab({ value, label, as, need, children }: { value: string; label?: unknown; as: "trigger" | "content"; need?: string; children: ReactNode }) {
  const page = useCurrentPermPage();
  if (!page || !value) return <>{children}</>;
  return <AutoTabInner page={page} value={value} label={label} as={as} need={need}>{children}</AutoTabInner>;
}

function AutoTabInner({ page, value, label, as, need, children }: { page: string; value: string; label?: unknown; as: "trigger" | "content"; need?: string; children: ReactNode }) {
  const { can } = useAuth();
  const c = usePermCustomize();
  const part = tabPartId(value);
  const key = partKey(page, part);
  // a tab with an icon has JSX children: read its words, so the owner sees «قائمة الموظفين», never the inner value «list»
  const text = (typeof label === "string" ? label : textOfNode(label as ReactNode)).replace(/\s+/g, " ").trim() || value;
  const visible = c.active ? c.isVisible(key, need) : can(key) && (!need || can(need));
  const { register, active } = c;
  const info = partInfo(page, part);
  const name = info?.label ?? `تبويب «${text}»`;
  useEffect(() => (active && as === "trigger" ? register(key, { page, part, info, label: name, need }) : undefined), [active, as, register, key, page, part, info, name, need]);
  if (as === "trigger" && c.active && !c.preview) {
    // the switch sits NEXT to the tab (not on it), so the owner can still open the tab to set what is inside
    return (
      <span className={`inline-flex items-center gap-0.5 rounded-md ${visible ? "" : "ring-2 ring-dashed ring-rose-400/70"}`} data-perm-part={key}>
        <span className={visible ? "" : "opacity-40"}>{children}</span>
        <button type="button" data-am-skip="" aria-pressed={visible} aria-label={`${visible ? "إخفاء" : need && !c.needOpen(need) ? "فعّل" : "إظهار"} ${name} عن ${c.targetName}`} onClick={() => c.toggle(key, need)}
          title={need ? `مربوط بصلاحية «${keyLabel(need)}»${!c.needOpen(need) ? " — مقفولة عليه، الضغط يفتحها له" : ""}` : undefined}
          className={`inline-flex items-center justify-center w-7 h-7 rounded-full border ${visible ? "bg-emerald-50 text-emerald-700 border-emerald-300" : "bg-white text-rose-600 border-rose-300"}`}>
          {visible ? <Eye className="w-3.5 h-3.5" aria-hidden="true" /> : <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />}
        </button>
      </span>
    );
  }
  return visible || (as === "content" && c.active && !c.preview) ? <>{children}</> : null;
}

/** Plain text of a React node (labels of buttons / cards). */
export function textOfNode(n: ReactNode): string {
  if (n == null || typeof n === "boolean") return "";
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (Array.isArray(n)) return n.map(textOfNode).join(" ");
  if (isValidElement(n)) return textOfNode((n.props as any).children);
  return "";
}

/** A button of any page (Excel, PDF, «موظف جديد» …): its own switch, keyed by its text. */
export function PermButton({ label, children }: { label: string; children: ReactNode }) {
  return <InButton.Provider value={true}><AutoPartInner prefix="btn" label={label} kind="زر">{children}</AutoPartInner></InButton.Provider>;
}

/**
 * Is a button (keyed like PermButton, by its text) shown to the person on this page? For a menu of page actions
 * («⋮ الإجراءات»): an item the owner hid is not listed. While setting a page every item is listed with its switch;
 * «اعرضها كما يراها» lists only what he will see.
 */
export function useButtonShown(): (label: string) => boolean {
  const { can } = useAuth();
  const c = usePermCustomize();
  const page = useCurrentPermPage();
  return (label: string) => {
    if (!page || !label) return true;
    const key = partKey(page, autoPartId("btn", label));
    if (!c.active) return can(key);
    return c.preview ? c.isVisible(key) : true;
  };
}

/** inside a PermButton already (header buttons wrapped by autoButtons): the Button itself adds no second switch */
const InButton = createContext(false);
function SwitchedButton({ label, children }: { label: string; children: ReactNode }) {
  return useContext(InButton) ? <>{children}</> : <PermButton label={label}>{children}</PermButton>;
}
setButtonWrap((label, el) => <SwitchedButton label={label}>{el}</SwitchedButton>);

/**
 * Wraps every <Button> found in a header's actions (through divs, fragments and gates like PermGate) in its own
 * switch — so every page's top buttons can be hidden per person without hand-tagging (owner request 2026-10-25).
 * Hand-tagged <PermPart> buttons are left alone.
 */
export function autoButtons(node: ReactNode, depth = 0): ReactNode {
  if (depth > 4 || node == null || typeof node === "boolean") return node;
  if (Array.isArray(node)) return node.map((n, i) => <Fragment key={i}>{autoButtons(n, depth + 1)}</Fragment>);
  if (!isValidElement(node)) return node;
  const el = node as ReactElement<any>;
  if (el.type === PermPart || el.type === PermButton) return el;
  if (el.type === Button) {
    const label = textOfNode(el.props.children).replace(/\s+/g, " ").trim();
    return label ? <PermButton label={label}>{el}</PermButton> : el;
  }
  const kids = el.props?.children;
  if (kids == null || typeof kids === "string") return el;
  return cloneElement(el, undefined, autoButtons(kids, depth + 1));
}
