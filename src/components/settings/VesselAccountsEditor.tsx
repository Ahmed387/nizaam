import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { Plus, Trash2, Users } from "lucide-react";
import { formatEGP } from "@/lib/format";
import { loadVesselAccounts, type VesselAccount } from "@/lib/vesselAccounts";
import { rpcErrorText } from "@/lib/rpcError";
import { OptionHint } from "@/components/ui/OptionHint";

type Employee = { id: string; name: string; phone: string | null };
type Bal = { vessel_account_id: string | null; balance: number; movements: number };

/**
 * «حسابات الوعاء» (0244) on a vessel card in الإعدادات ← طرق الدفع: the numbers / accounts the money lands on —
 * an employee of the company or an outside number. Only the company owner adds / edits them. Once a vessel has an
 * active account, choosing one is required in every payment with it.
 */
export function VesselAccountsEditor({ method }: { method: string }) {
  const { tenantId, isOwner, isSuperAdmin } = useAuth() as any;
  const canEdit = !!(isOwner || isSuperAdmin);
  const [rows, setRows] = useState<VesselAccount[]>([]);
  const [bal, setBal] = useState<Record<string, Bal>>({});
  const [emps, setEmps] = useState<Employee[]>([]);
  const [adding, setAdding] = useState(false);
  const [who, setWho] = useState<string>("");          // employee id or "other"
  const [name, setName] = useState("");
  const [number, setNumber] = useState("");
  const [daily, setDaily] = useState("");
  const [monthly, setMonthly] = useState("");
  const [busy, setBusy] = useState(false);
  /** 0339: «مشترك لكل الفروع» ("shared") or a branch id; required when adding (owner: «يتحدد من الإعدادات») */
  const [scope, setScope] = useState<string>("");
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [eDaily, setEDaily] = useState("");
  const [eMonthly, setEMonthly] = useState("");
  const lim = (v: string) => (Number(v) > 0 ? Number(v) : null);

  const load = async () => {
    const all = await loadVesselAccounts(true);
    setRows(all.filter((a) => a.payment_method === method));
    const { data } = await (supabase.rpc as any)("vessel_account_balances", { p_branch: null });
    const m: Record<string, Bal> = {};
    for (const r of (data ?? []) as any[]) if (r.vessel_account_id) m[r.vessel_account_id] = r;
    setBal(m);
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [method]);
  useEffect(() => {
    (supabase.from("branches") as any).select("id,name").eq("is_active", true).eq("is_system", false).order("name")
      .then(({ data }: any) => setBranches(((data ?? []) as any[]).map((b) => ({ id: b.id, name: String(b.name).trim() }))));
  }, []);
  const branchName = (id?: string | null) => branches.find((b) => b.id === id)?.name ?? "فرع";
  const setScopeOf = async (a: VesselAccount, v: string) => {
    const to = v === "shared" ? null : v;
    if ((a.branch_id ?? null) === to) return;
    const msg = to
      ? `تخصص «${a.holder_name} — ${a.account_number}» لفرع ${branchName(to)}؟ لن يظهر في الفروع الأخرى ولن تستطيع استخدامه، وتبقى حركاتها القديمة كما هي.`
      : `تجعل «${a.holder_name} — ${a.account_number}» مشتركًا لكل الفروع؟ سيظهر رصيده وحركته في كل الفروع.`;
    if (!window.confirm(msg)) return;
    const { error } = await (supabase.from as any)("vessel_accounts").update({ branch_id: to, updated_at: new Date().toISOString() }).eq("id", a.id);
    if (error) return toast.error(rpcErrorText(error, "الحساب"));
    toast.success(to ? `الرقم أصبح مخصصًا لفرع ${branchName(to)}` : "الرقم أصبح مشتركًا لكل الفروع");
    load();
  };
  useEffect(() => {
    if (!adding || emps.length) return;
    (supabase.from("employees") as any).select("id,name,phone").eq("is_active", true).order("name")
      .then(({ data }: any) => setEmps(data ?? []));
  }, [adding, emps.length]);

  const pickWho = (v: string) => {
    setWho(v);
    if (v === "other") { setName(""); setNumber(""); return; }
    const e = emps.find((x) => x.id === v);
    setName(e?.name ?? "");
    setNumber(e?.phone ?? "");
  };

  const add = async () => {
    if (!who) return toast.error("اختر صاحب الحساب");
    if (!name.trim()) return toast.error("اكتب اسم صاحب الحساب");
    if (!number.trim()) return toast.error("اكتب الرقم / رقم الحساب");
    if (!scope) return toast.error("اختر من يستخدم الرقم: مشترك لكل الفروع أو مخصص لفرع");
    setBusy(true);
    const { error } = await (supabase.from as any)("vessel_accounts").insert({
      tenant_id: tenantId, payment_method: method, employee_id: who === "other" ? null : who,
      holder_name: name.trim(), account_number: number.trim(), sort_order: rows.length,
      daily_limit: lim(daily), monthly_limit: lim(monthly), branch_id: scope === "shared" ? null : scope,
    });
    setBusy(false);
    if (error) {
      if ((error as any).code === "23505") return toast.error("هذا الرقم مسجَّل من قبل في نفس الوعاء");
      return toast.error(rpcErrorText(error, "الحساب"));
    }
    toast.success("الحساب تمت إضافته");
    setAdding(false); setWho(""); setName(""); setNumber(""); setDaily(""); setMonthly(""); setScope("");
    load();
  };

  const setActive = async (a: VesselAccount, v: boolean) => {
    const { error } = await (supabase.from as any)("vessel_accounts").update({ is_active: v, updated_at: new Date().toISOString() }).eq("id", a.id);
    if (error) return toast.error(rpcErrorText(error, "الحساب"));
    load();
  };

  const startEdit = (a: VesselAccount) => {
    setEditing(a.id); setEDaily(a.daily_limit ? String(a.daily_limit) : ""); setEMonthly(a.monthly_limit ? String(a.monthly_limit) : "");
  };
  const saveLimits = async (a: VesselAccount) => {
    const { error } = await (supabase.from as any)("vessel_accounts")
      .update({ daily_limit: lim(eDaily), monthly_limit: lim(eMonthly), updated_at: new Date().toISOString() }).eq("id", a.id);
    if (error) return toast.error(rpcErrorText(error, "الحساب"));
    setEditing(null);
    load();
  };

  const remove = async (a: VesselAccount) => {
    if (!window.confirm(`تمسح حساب «${a.holder_name} — ${a.account_number}»؟`)) return;
    const { error } = await (supabase.from as any)("vessel_accounts").delete().eq("id", a.id);
    if (error) return toast.error(rpcErrorText(error, "الحساب"));
    load();
  };

  return (
    <div className="mb-3 rounded-md border border-border/60 p-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm">
          <div className="font-semibold flex items-center gap-1.5"><Users className="w-4 h-4" /> حسابات الوعاء</div>
          <div className="text-xs text-muted-foreground">
            الأرقام التي الأموال تنقص عليها (موظف من الشركة أو رقم من خارج). لو توجد حساب نشط، اختياره يصبح إجباري في أي دفع بالوعاء هذا، وكل حساب له رصيده.
          </div>
        </div>
        {canEdit && !adding && <Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus className="w-4 h-4 ml-1" /> ضيف حساب</Button>}
      </div>

      {rows.length === 0 && !adding && <div className="text-xs text-muted-foreground">لا توجد حسابات — الدفع بالوعاء هذا يكتب الرقم بإيده كما في السابق.</div>}

      {rows.map((a) => {
        const b = bal[a.id];
        const used = (b?.movements ?? 0) > 0;
        return (
          <div key={a.id} className={`flex items-center gap-2 rounded border p-2 text-sm ${a.is_active ? "" : "opacity-60"}`}>
            <div className="flex-1 min-w-0">
              <div className="font-semibold truncate">{a.holder_name}{!a.employee_id && <span className="text-xs text-muted-foreground"> (من خارج الشركة)</span>}
                {a.branch_id
                  ? <span className="ms-1.5 rounded bg-warning/15 px-1.5 py-0.5 text-[11px] font-normal text-warning" data-testid="scope-badge">مخصص لـ {branchName(a.branch_id)}</span>
                  : <span className="ms-1.5 rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-normal text-primary" data-testid="scope-badge">مشترك لكل الفروع</span>}
              </div>
              <div className="text-xs text-muted-foreground" dir="ltr" style={{ textAlign: "right" }}>{a.account_number}</div>
              <div className="text-[11px] text-muted-foreground">
                ليميت الإرسال: يومي {a.daily_limit ? formatEGP(Number(a.daily_limit)) : "مفتوح"} — شهري {a.monthly_limit ? formatEGP(Number(a.monthly_limit)) : "مفتوح"}
                {canEdit && editing !== a.id && <button type="button" className="text-primary underline mr-2" onClick={() => startEdit(a)}>تعديل الليميت</button>}
              </div>
              {editing === a.id && (
                <div className="mt-1.5 flex flex-wrap items-end gap-2">
                  <div><Label className="text-[11px]">يومي</Label><Input className="h-8 w-28" type="number" min={0} value={eDaily} onChange={(e) => setEDaily(e.target.value)} placeholder="مفتوح" /></div>
                  <div><Label className="text-[11px]">شهري</Label><Input className="h-8 w-28" type="number" min={0} value={eMonthly} onChange={(e) => setEMonthly(e.target.value)} placeholder="مفتوح" /></div>
                  <Button size="sm" className="h-8" onClick={() => saveLimits(a)}>حفظ</Button>
                  <Button size="sm" variant="ghost" className="h-8" onClick={() => setEditing(null)}>رجوع</Button>
                </div>
              )}
            </div>
            <div className="text-xs text-left">
              <div className="font-bold tabular-nums">{formatEGP(Number(b?.balance ?? 0))}</div>
              <div className="text-muted-foreground">{b?.movements ?? 0} حركة</div>
            </div>
            {canEdit && (
              <>
                <Select value={a.branch_id ?? "shared"} onValueChange={(v) => setScopeOf(a, v)}>
                  <SelectTrigger className="h-8 w-40 text-xs" aria-label="من يستخدم الرقم" data-testid={`scope-${a.id}`}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="shared">مشترك لكل الفروع</SelectItem>
                    {branches.map((b) => <SelectItem key={b.id} value={b.id}>مخصص لـ {b.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Switch checked={a.is_active} onCheckedChange={(v) => setActive(a, v)} title={a.is_active ? "نشط" : "موقوف"} />
                {!used && (
                  <Button size="sm" variant="ghost" className="h-8 w-8 p-0 text-destructive" onClick={() => remove(a)} title="مسح">
                    <Trash2 className="w-4 h-4" />
                  </Button>
                )}
              </>
            )}
          </div>
        );
      })}

      {adding && (
        <div className="rounded border border-primary/30 bg-primary/5 p-2.5 space-y-2">
          <div>
            <Label className="text-xs">صاحب الحساب</Label>
            <Select value={who} onValueChange={pickWho}>
              <SelectTrigger className="mt-1 h-9"><SelectValue placeholder="اختر موظف أو «رقم من خارج الشركة»" /></SelectTrigger>
              <SelectContent>
                {emps.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
                <SelectItem value="other">➕ رقم من خارج الشركة</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {who && (
            <div className="grid sm:grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">الاسم الذي سيظهر</Label>
                <Input className="mt-1 h-9" value={name} onChange={(e) => setName(e.target.value)} placeholder="مثلًا: رقم أحمد" />
              </div>
              <div>
                <Label className="text-xs">الرقم / رقم الحساب</Label>
                <Input className="mt-1 h-9 text-right" dir="ltr" value={number} onChange={(e) => setNumber(e.target.value)} placeholder="010… أو IBAN" />
              </div>
              <div>
                <Label className="text-xs">ليميت الإرسال اليومي</Label>
                <Input className="mt-1 h-9" type="number" min={0} value={daily} onChange={(e) => setDaily(e.target.value)} placeholder="فارغ = مفتوح" />
              </div>
              <div>
                <Label className="text-xs">ليميت الإرسال الشهري</Label>
                <Input className="mt-1 h-9" type="number" min={0} value={monthly} onChange={(e) => setMonthly(e.target.value)} placeholder="فارغ = مفتوح" />
              </div>
            </div>
          )}
          {who && (
            <div data-testid="scope-choice">
              <Label className="flex items-center gap-1 text-xs">من يستخدم الرقم؟ <span className="text-destructive">*</span>
                <OptionHint title="مشترك أم مخصص لفرع؟" testId="hint-number-scope"
                  text="«مشترك لكل الفروع»: رصيد واحد للرقم يراه كل فرع، وأي حركة من أي فرع تظهر عند الجميع باسم الفرع ومن قام بها. «مخصص لفرع»: يظهر ويُستخدم في هذا الفرع فقط."
                  example="رقم فودافون رصيده 18,000 مستخدم في سكة وشلبى → «مشترك»: كل فرع يرى 18,000، ولو أرسل شلبى 10,000 تشاهد سكة فورًا 8,000." />
              </Label>
              <div className="mt-1 grid gap-1.5">
                <label className={`flex cursor-pointer items-start gap-2 rounded border p-2 text-sm ${scope === "shared" ? "border-primary bg-primary/5" : ""}`}>
                  <input type="radio" name={`scope-${method}`} checked={scope === "shared"} onChange={() => setScope("shared")} className="mt-1" data-testid="scope-shared" />
                  <span><b>مشترك لكل الفروع</b><span className="block text-xs text-muted-foreground">رصيد واحد للرقم؛ أي فرع يحوّل منه أو يستقبل عليه تظهر حركته في كل الفروع باسم الفرع ومن قام بها.</span></span>
                </label>
                <label className={`flex cursor-pointer items-start gap-2 rounded border p-2 text-sm ${scope && scope !== "shared" ? "border-warning bg-warning/5" : ""}`}>
                  <input type="radio" name={`scope-${method}`} checked={!!scope && scope !== "shared"} onChange={() => setScope(branches[0]?.id ?? "")} className="mt-1" data-testid="scope-branch" />
                  <span className="flex-1"><b>مخصص لفرع</b><span className="block text-xs text-muted-foreground">يظهر ويُستخدم في هذا الفرع فقط.</span>
                    {scope && scope !== "shared" && (
                      <Select value={scope} onValueChange={setScope}>
                        <SelectTrigger className="mt-1.5 h-8 w-56" data-testid="scope-branch-pick"><SelectValue placeholder="اختر الفرع" /></SelectTrigger>
                        <SelectContent>{branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
                      </Select>
                    )}
                  </span>
                </label>
              </div>
            </div>
          )}
          <div className="flex gap-2 justify-end">
            <Button size="sm" variant="ghost" onClick={() => { setAdding(false); setWho(""); setScope(""); }}>رجوع</Button>
            <Button size="sm" onClick={add} disabled={busy}>{busy ? "..." : "حفظ الحساب"}</Button>
          </div>
        </div>
      )}
    </div>
  );
}
