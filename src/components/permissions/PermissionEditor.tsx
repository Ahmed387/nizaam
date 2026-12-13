import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Lock, Search, MousePointerClick, RotateCcw, CheckCheck, ChevronDown, ShieldCheck } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { actionLabel, CatalogPage, type PermAction } from "@/lib/permissionCatalog";
import { CARD_TABS, PERM_CARDS, cardKeys, cardMatches, rowLabel, type CardTab, type PermCard } from "@/lib/permissionCards";
import { choiceKeys, choiceMode, choicesOf, isChoiceKey } from "@/lib/ownerChoice";

export interface EditorBinding {
  get: (key: string) => boolean;
  /** true when the key differs from the template (person mode) / the role default (template mode) */
  changed: (key: string) => boolean;
  set: (key: string, value: boolean) => void;
  /** 2026-12-04: a card holds several pages — reset / allow them together (one state update) */
  resetPage: (pages: CatalogPage[]) => void;
  allowAll: (pages: CatalogPage[]) => void;
  /** «افتح الصفحة وظبطها» link (the real page with show / hide on every box), when the page can be opened */
  customizeHref?: (page: CatalogPage) => string | null;
  /** word used on the «back to …» buttons: «القالب» (person) or «الافتراضي» (template) */
  resetWord: string;
  /** shown on top of the list, e.g. «في فرع سكة تلة بس» */
  scopeNote?: string;
  /** a key that can't be opened here and why (e.g. «الشريك عرض بس»), shown locked and off */
  locked?: (key: string) => string | null;
}

export const pageOnKey = (p: CatalogPage) => `${p.key}.${p.actions.includes("view") ? "view" : p.actions[0]}`;

/** 0315 / 0323 (owner 2026-12-04): every «تعديل بموافقة المالك» edit is one choice of three, not a switch */
function OwnerChoice({ bind, page, label }: { bind: EditorBinding; page: string; label: string }) {
  const mode = choiceMode(page, bind.get);
  const keys = Object.keys(choiceKeys(page, "off"));
  const why = keys.map((k) => bind.locked?.(k) ?? null).find(Boolean) ?? null;
  const changed = keys.some((k) => bind.changed(k));
  return (
    <div role="radiogroup" aria-label={label} className={`flex flex-wrap gap-1.5 ${changed ? "rounded-lg ring-2 ring-warning/30 p-0.5" : ""}`}>
      {choicesOf(page).map((c) => {
        const sel = c.mode === mode;
        return (
          <button key={c.mode} type="button" role="radio" aria-checked={sel} disabled={!!why} title={why ?? c.help}
            onClick={() => Object.entries(choiceKeys(page, c.mode)).forEach(([k, v]) => { if (bind.get(k) !== v) bind.set(k, v); })}
            className={`min-h-[40px] rounded-lg px-3 py-1 text-xs font-bold border text-right transition-colors ${sel ? "bg-primary text-primary-foreground border-primary" : "bg-background text-muted-foreground hover:border-primary/50"} ${why ? "opacity-60 cursor-not-allowed" : ""}`}>
            <span className="block">{c.label}</span>
            <span className={`block font-normal text-[11px] ${sel ? "opacity-90" : ""}`}>{c.help}</span>
          </button>
        );
      })}
    </div>
  );
}

export function PermissionEditor({ bind }: { bind: EditorBinding; personalNote?: React.ReactNode }) {
  const [tab, setTab] = useState<CardTab>("branch");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const searching = !!q.trim();
  const cards = useMemo(() => (searching ? PERM_CARDS.filter((c) => cardMatches(c, q)) : PERM_CARDS.filter((c) => c.tab === tab)), [q, tab, searching]);
  const onCount = (c: PermCard) => cardKeys(c).filter((k) => bind.get(k)).length;
  const tabCount = (t: CardTab) => { const cs = PERM_CARDS.filter((c) => c.tab === t); return `${cs.filter((c) => bind.get(pageOnKey(c.pages[0]))).length} من ${cs.length} ظاهرين`; };
  const toggleOpen = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  /** one action chip of one page */
  const chip = (p: CatalogPage, a: PermAction) => {
    const k = `${p.key}.${a}`;
    const why = bind.locked?.(k) ?? null;
    const v = !why && bind.get(k);
    return (
      <button key={a} type="button" aria-pressed={v} disabled={!!why} title={why ?? undefined}
        aria-label={why ? `${actionLabel(p, a)} — ${why}` : undefined} onClick={() => bind.set(k, !v)}
        className={`min-h-[34px] rounded-full px-3 text-xs font-bold border transition-colors ${why ? "bg-muted text-muted-foreground border-dashed opacity-70 cursor-not-allowed" : v ? "bg-primary/10 text-primary border-primary/40" : "bg-background text-muted-foreground border-dashed line-through"} ${bind.changed(k) ? "ring-2 ring-warning/40" : ""}`}>
        {why && <Lock className="w-3 h-3 inline ml-1" aria-hidden="true" />}{actionLabel(p, a)}
      </button>
    );
  };

  /** the owner-only keys: three choices each (`OWNER_CHOICE`), else one switch */
  const ownerRow = (p: CatalogPage) => {
    if (isChoiceKey(p.key)) return (
      <div key={p.key} className="space-y-2 py-2">
        <div className="font-bold text-sm">{p.label}</div>
        {p.help && <div className="text-xs text-muted-foreground leading-relaxed">{p.help}</div>}
        <OwnerChoice bind={bind} page={p.key} label={p.label} />
      </div>
    );
    // a key with several parts (e.g. «حوالة بين حسابين»: يعمل حوالة / يوافق على طلب فرع آخر — owner «نفذ» 2026-12-13) = one switch per part
    if (p.actions.filter((a) => a !== "view").length > 1) return (
      <div key={p.key} className="space-y-2 py-2" data-testid={`owner-row-${p.key}`}>
        <div className="font-bold text-sm">{p.label}</div>
        {p.help && <div className="text-xs text-muted-foreground leading-relaxed">{p.help}</div>}
        {p.actions.filter((a) => a !== "view").map((a) => {
          const ka = `${p.key}.${a}`;
          const whyA = bind.locked?.(ka) ?? null;
          const va = !whyA && bind.get(ka);
          return (
            <div key={a} className="flex items-center gap-3 pr-1">
              <Switch checked={va} disabled={!!whyA} onCheckedChange={(x) => bind.set(ka, x)} aria-label={`${va ? "إقفال" : "فتح"} ${p.label} — ${actionLabel(p, a)}`} data-testid={`owner-switch-${ka}`} />
              <span className="text-sm font-semibold">{actionLabel(p, a)}</span>
              {bind.changed(ka) && <span className="text-[11px] font-bold rounded-full px-2 py-0.5 bg-warning/15 text-warning">متعدّل عن {bind.resetWord}</span>}
              {whyA && <span className="text-xs text-muted-foreground">{whyA}</span>}
            </div>
          );
        })}
      </div>
    );
    const k = pageOnKey(p);
    const why = bind.locked?.(k) ?? null;
    const v = !why && bind.get(k);
    return (
      <div key={p.key} className="flex items-start gap-3 py-2">
        <Switch checked={v} disabled={!!why} onCheckedChange={(x) => bind.set(k, x)} aria-label={`${v ? "إقفال" : "فتح"} ${p.label}`} />
        <div className="min-w-0">
          <div className="font-bold text-sm flex flex-wrap items-center gap-2">{p.label}
            {bind.changed(k) && <span className="text-[11px] font-bold rounded-full px-2 py-0.5 bg-warning/15 text-warning">متعدّل عن {bind.resetWord}</span>}</div>
          {(why || p.help) && <div className="text-xs text-muted-foreground leading-relaxed">{why ?? p.help}</div>}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="w-4 h-4 absolute top-3 right-3 text-muted-foreground" aria-hidden="true" />
        <label htmlFor="perm-search" className="sr-only">بحث في الصلاحيات</label>
        <Input id="perm-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث عن صفحة… (مثلاً: الخزينة، صافي الربح)" className="pr-9" />
      </div>

      {!searching && (
        <div role="tablist" aria-label="أقسام الصلاحيات" className="grid grid-cols-3 gap-2">
          {CARD_TABS.map((t) => {
            const sel = t.id === tab;
            return (
              <button key={t.id} type="button" role="tab" aria-selected={sel} onClick={() => setTab(t.id)}
                className={`flex flex-col items-center gap-0.5 rounded-xl border px-2 py-2.5 min-h-[60px] transition-colors ${sel ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:border-primary/50"}`}>
                <span className="font-extrabold">{t.label}</span>
                <span className="text-xs opacity-85">{t.id === "owner" ? t.help : tabCount(t.id)}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-extrabold">{searching ? `نتائج البحث (${cards.length})` : CARD_TABS.find((t) => t.id === tab)!.label}</span>
        {bind.scopeNote && <span className="rounded-full bg-primary/10 text-primary px-2 py-0.5 text-xs font-bold">{bind.scopeNote}</span>}
        <span className="text-muted-foreground text-xs">كل صفحة كارت فيه كل ما يخصها · المفتاح يُظهر الصفحة أو يُخفيها · افتح الكارت لترى ما يستطيع فعله</span>
      </div>
      {searching && !cards.length && <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground text-center">لا توجد صفحة بالاسم هذا.</div>}

      {cards.map((card) => {
        const main = card.pages[0];
        const isOwner = card.tab === "owner";
        const onKey = pageOnKey(main);
        const on = isOwner || bind.get(onKey);
        const keys = cardKeys(card);
        const changed = keys.some((k) => bind.changed(k));
        const expanded = searching || isOwner || open.has(card.id);
        const href = !isOwner ? bind.customizeHref?.(main) : null;
        return (
          <section key={card.id} aria-label={card.label} data-testid={`perm-card-${card.id}`}
            className={`rounded-xl border bg-card overflow-hidden ${isOwner ? "border-warning/50" : ""}`}>
            <div className="flex flex-wrap items-center gap-3 px-4 py-3">
              {isOwner ? <ShieldCheck className="w-5 h-5 text-warning" aria-hidden="true" />
                : <Switch checked={on} onCheckedChange={(v) => bind.set(onKey, v)} aria-label={`${on ? "إخفاء" : "إظهار"} ${card.label}`} />}
              <button type="button" onClick={() => !isOwner && toggleOpen(card.id)} aria-expanded={expanded} aria-label={`تفاصيل ${card.label}`}
                className="flex-1 min-w-[180px] flex items-center gap-2 text-right">
                {!isOwner && <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform ${expanded ? "rotate-180" : ""}`} aria-hidden="true" />}
                <span className="font-extrabold">{card.label}</span>
                <span className="text-xs text-muted-foreground">{isOwner ? "لكل تعديل: غير مسموح · مباشرة + إشعار لك · ينتظر موافقتك" : `${onCount(card)} من ${keys.length} مسموح`}</span>
                {changed && <span className="text-[11px] font-bold rounded-full px-2 py-0.5 bg-warning/15 text-warning">متعدّل عن {bind.resetWord}</span>}
              </button>
              <div className="flex flex-wrap gap-1.5">
                {changed && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => bind.resetPage(card.pages)} className="h-9 text-xs">
                    <RotateCcw className="w-3.5 h-3.5 ml-1" /> أعدها لـ{bind.resetWord}
                  </Button>
                )}
                {!isOwner && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => bind.allowAll(card.pages)} className="h-9 text-xs">
                    <CheckCheck className="w-3.5 h-3.5 ml-1" /> الكل مسموح
                  </Button>
                )}
                {on && href && (
                  <Button asChild size="sm" className="h-9 text-xs">
                    <Link to={href}><MousePointerClick className="w-3.5 h-3.5 ml-1" /> افتح الصفحة واضبطها</Link>
                  </Button>
                )}
              </div>
            </div>
            {expanded && (
              <div className="border-t px-4 py-2 divide-y">
                {isOwner ? card.pages.map(ownerRow) : card.pages.map((p) => {
                  const acts = p === main ? p.actions.filter((a) => `${p.key}.${a}` !== onKey) : p.actions;
                  if (!acts.length && !p.children.length) return null;
                  return (
                    <div key={p.key} className="py-2 space-y-1.5" data-testid={`perm-row-${p.key}`}>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="min-w-[150px] text-sm font-bold" title={p.help}>{rowLabel(card, p)}</span>
                        {acts.length > 0 && <div role="group" aria-label={`${p.label}: يقدر يعمل ماذا`} className="flex flex-wrap gap-1.5">{acts.map((a) => chip(p, a))}</div>}
                      </div>
                      {p.children.length > 0 && (
                        <div role="group" aria-label={`التابات داخل ${p.label}`} className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs text-muted-foreground ml-1">التابات:</span>
                          {p.children.map((c) => {
                            const k = `${c.key}.view`;
                            const v = bind.get(k);
                            return (
                              <button key={c.key} type="button" aria-pressed={v} onClick={() => bind.set(k, !v)} title={c.help}
                                className={`min-h-[32px] rounded-full px-3 text-xs font-bold border ${v ? "bg-primary/10 text-primary border-primary/40" : "bg-background text-muted-foreground border-dashed line-through"} ${bind.changed(k) ? "ring-2 ring-warning/40" : ""}`}>
                                {c.label}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
