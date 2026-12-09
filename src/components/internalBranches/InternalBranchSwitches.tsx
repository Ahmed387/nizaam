// «الفروع الداخلية» switches (migration 0341, owner «نفذ» 2026-12-09):
//  - ONE company switch on «إدارة الفروع»: off = off in every branch (their switches locked, «موقوف من إدارة الفروع»);
//  - on each branch's page: on / off, «دين يتسدد» or «متابعة بس», and while off «يسجل في الخلفية» or «ما يسجلش».
import { useCallback, useEffect, useState } from "react";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { rpcErrorText } from "@/lib/rpcError";
import { featureInPlan } from "@/lib/planFeatures";
import { branchState, canEditBranch, fetchIbSettings, setIbBranch, setIbMaster, type IbBranchSetting, type IbSettings } from "@/lib/internalBranches";
import { toast } from "sonner";

export function useIbSettings() {
  const [s, setS] = useState<IbSettings | null>(null);
  const load = useCallback(() => { fetchIbSettings().then(setS).catch(() => setS(null)); }, []);
  useEffect(() => { load(); }, [load]);
  return { settings: s, setSettings: setS, reload: load };
}

/** the company switch — for «إدارة الفروع» */
/** 0342: hidden when «الفروع الداخلية» is not in the company's plan */
export function IbMasterCard(props: { settings: IbSettings | null; onChange: (s: IbSettings) => void }) {
  const { planState } = useAuth();
  return featureInPlan(planState, "internal_branches") ? <IbMasterCardBody {...props} /> : null;
}
function IbMasterCardBody({ settings, onChange }: { settings: IbSettings | null; onChange: (s: IbSettings) => void }) {
  const { isOwner } = useAuth();
  const [busy, setBusy] = useState(false);
  if (!settings) return null;
  const flip = async (v: boolean) => {
    setBusy(true);
    try { onChange(await setIbMaster(v)); toast.success(v ? "تم تفعيل «الفروع الداخلية»" : "تم إيقاف «الفروع الداخلية» في كل الفروع"); }
    catch (e: any) { toast.error(rpcErrorText(e)); }
    setBusy(false);
  };
  return (
    <section className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4" data-testid="ib-master" aria-labelledby="ib-master-title">
      <div>
        <h2 id="ib-master-title" className="font-extrabold">الفروع الداخلية</h2>
        <p className="text-xs text-muted-foreground">
          حساب لكل فرع عند كل فرع آخر (تحويلات بضاعة وفلوس وحوالات فقط). لو أوقفته يتوقف في كل الفروع، ولو فعّلته كل فرع يختار من صفحته.
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Switch checked={settings.master} disabled={!isOwner || busy} onCheckedChange={flip} aria-label="تفعيل الفروع الداخلية للشركة" data-testid="ib-master-switch" />
        <span className={settings.master ? "text-success text-sm font-bold" : "text-muted-foreground text-sm font-bold"}>{settings.master ? "مفعّل" : "معطّل"}</span>
        {!isOwner && <span className="text-xs text-muted-foreground">(صاحب الشركة فقط)</span>}
      </div>
    </section>
  );
}

/** status text of one branch — the «إدارة الفروع» column */
export function ibStatusOf(settings: IbSettings | null, branchId: string): { label: string; on: boolean } | null {
  const b = settings?.branches.find((x) => x.branch_id === branchId);
  if (!settings || !b) return null;
  const st = branchState(settings.master, b);
  return { label: st.label, on: st.on };
}

/** one branch's switches — for the branch page */
export function IbBranchCard({ branchId }: { branchId: string }) {
  const { planState } = useAuth();
  return featureInPlan(planState, "internal_branches") ? <IbBranchCardBody branchId={branchId} /> : null;
}
function IbBranchCardBody({ branchId }: { branchId: string }) {
  const { isOwner } = useAuth();
  const { settings, setSettings } = useIbSettings();
  const [busy, setBusy] = useState(false);
  const b = settings?.branches.find((x) => x.branch_id === branchId);
  if (!settings || !b) return null;
  const st = branchState(settings.master, b);
  const editable = canEditBranch(isOwner, settings.master) && !busy;
  const save = async (patch: Partial<IbBranchSetting>) => {
    setBusy(true);
    try { setSettings(await setIbBranch(branchId, { enabled: b.enabled, mode: b.mode, when_off: b.when_off, ...patch })); toast.success("تم الحفظ"); }
    catch (e: any) { toast.error(rpcErrorText(e)); }
    setBusy(false);
  };
  const Choice = ({ on, label, onClick, testId }: { on: boolean; label: string; onClick: () => void; testId: string }) => (
    <button type="button" disabled={!editable} onClick={onClick} aria-pressed={on} data-testid={testId}
      className={`rounded-full border px-3 py-1 text-xs disabled:opacity-60 ${on ? "border-primary bg-primary text-primary-foreground" : "bg-background"}`}>{label}</button>
  );
  return (
    <section className="card-elevated mb-6 space-y-3 p-5" data-testid="ib-branch" aria-labelledby="ib-branch-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="ib-branch-title" className="font-extrabold">الفروع الداخلية لهذا الفرع</h2>
        <span className={`text-sm font-bold ${st.on ? "text-success" : st.locked ? "text-destructive" : "text-muted-foreground"}`} data-testid="ib-branch-state">{st.label}</span>
      </div>
      {st.locked ? (
        <p className="text-xs text-muted-foreground">موقوف من «إدارة الفروع» للشركة كلها — فعّله من هناك أولاً.</p>
      ) : (
        <div className="grid gap-3 md:grid-cols-3">
          <div className="flex items-center gap-2">
            <Switch checked={b.enabled} disabled={!editable} onCheckedChange={(v) => save({ enabled: v })} aria-label="تفعيل الفروع الداخلية لهذا الفرع" data-testid="ib-branch-switch" />
            <Label>{b.enabled ? "مفعّل" : "معطّل"}</Label>
          </div>
          <div className="space-y-1">
            <div className="text-xs text-muted-foreground">طريقة العرض</div>
            <div className="flex gap-1">
              <Choice on={b.mode === "debt"} label="دين يُسدَّد" onClick={() => save({ mode: "debt" })} testId="ib-mode-debt" />
              <Choice on={b.mode === "track"} label="متابعة فقط" onClick={() => save({ mode: "track" })} testId="ib-mode-track" />
            </div>
          </div>
          <div className="space-y-1">
            <div className="text-xs text-muted-foreground">وهو معطّل</div>
            <div className="flex gap-1">
              <Choice on={b.when_off === "record"} label="يسجّل في الخلفية" onClick={() => save({ when_off: "record" })} testId="ib-off-record" />
              <Choice on={b.when_off === "skip"} label="لا يسجّل" onClick={() => save({ when_off: "skip" })} testId="ib-off-skip" />
            </div>
          </div>
        </div>
      )}
      {!isOwner && <p className="text-xs text-muted-foreground">التغيير لصاحب الشركة فقط.</p>}
    </section>
  );
}
