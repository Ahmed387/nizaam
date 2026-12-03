import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EyeOff, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { fetchVoucherCategories } from "@/lib/vouchers";
import { readHiddenIds, saveHiddenAccountCategories } from "@/lib/voucherAccountHide";

/** Settings ← تصنيفات السندات: the categories whose vouchers show «—» in «اسم الحساب» (owner 2026-12-03). */
export function HideAccountCategoriesCard() {
  const { user, isAdmin } = useAuth();
  const [cats, setCats] = useState<{ id: string; name: string; type: string; is_active?: boolean }[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [saved, setSaved] = useState<string>("");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([fetchVoucherCategories(), readHiddenIds()]).then(([c, ids]) => {
      setCats((c as any[]).filter((x) => x.is_active !== false));
      setChosen(new Set(ids)); setSaved([...ids].sort().join(","));
    }).catch((e) => toast.error(e.message));
  }, []);

  const shown = useMemo(() => cats.filter((c) => !q.trim() || c.name.includes(q.trim())), [cats, q]);
  const dirty = [...chosen].sort().join(",") !== saved;
  const toggle = (id: string) => setChosen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const save = async () => {
    setBusy(true);
    try {
      const ids = [...chosen];
      await saveHiddenAccountCategories(ids, user?.id);
      setSaved(ids.sort().join(","));
      toast.success(ids.length ? `تم الحفظ — ${ids.length} تصنيف لا يظهر فيه اسم الحساب` : "تم الحفظ — اسم الحساب يظهر في كل التصنيفات");
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };

  const group = (type: string, title: string) => {
    const list = shown.filter((c) => c.type === type);
    if (!list.length) return null;
    return (
      <div>
        <div className="text-xs font-bold text-muted-foreground mb-1.5">{title}</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
          {list.map((c) => (
            <label key={c.id} className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-sm cursor-pointer ${chosen.has(c.id) ? "border-primary bg-primary/5" : ""}`}>
              <input type="checkbox" checked={chosen.has(c.id)} onChange={() => toggle(c.id)} disabled={!isAdmin} aria-label={`إخفاء اسم الحساب في ${c.name}`} />
              <span className="truncate">{c.name}</span>
            </label>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="card-elevated p-5 mt-4 space-y-3" data-testid="hide-account-categories">
      <div className="flex flex-wrap items-center gap-2">
        <EyeOff className="w-5 h-5 text-primary" />
        <div className="font-extrabold">تصنيفات لا يظهر فيها اسم الحساب</div>
        <span className="text-xs text-muted-foreground">سندات هذه التصنيفات تظهر بدون «اسم الحساب» في جداول الخزينة والسندات والطباعة والإكسيل. السند نفسه يحتفظ بالاسم.</span>
      </div>
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث عن تصنيف…" className="max-w-xs" aria-label="بحث في التصنيفات" />
      {group("payment", "سندات الصرف")}
      {group("receipt", "سندات القبض")}
      {isAdmin && (
        <div className="flex items-center gap-2">
          <Button onClick={save} disabled={busy || !dirty}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "حفظ"}</Button>
          <span className="text-xs text-muted-foreground">{chosen.size} تصنيف مختار</span>
        </div>
      )}
    </div>
  );
}
