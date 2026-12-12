// «الربط مع منظومة الفاتورة الإلكترونية» — step-by-step wizard (migrations 0220 / 0221, owner 2026-11-15 «ويكون في رسالة
// بتوجهنا في كل خطوة … ده saas system»). Every company connects ITS OWN ETA account: the settings row is per tenant, the
// secret goes to Supabase Vault and never comes back to the browser. Receive only — nothing is sent to the ETA.
// Steps: 1 open the portal · 2 register an ERP system · 3 paste Client ID / Secret · 4 test the connection · 5 switch on.
import { FieldTitle } from "@/components/forms/Field";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { CheckCircle2, Circle, ExternalLink, Loader2, PlugZap, ShieldAlert, Info } from "lucide-react";
import { rpcErrorText } from "@/lib/rpcError";
import { etaStepState, ETA_PORTAL, type EtaSettings } from "@/lib/etaWizard";

const when = (s: string | null) => (s ? new Date(s).toLocaleString("en-GB", { timeZone: "Africa/Cairo" }) : "لم يحدث بعد");

function Tip({ children, tone = "info" }: { children: React.ReactNode; tone?: "info" | "warn" | "ok" | "err" }) {
  const cls = {
    info: "bg-primary/5 border-primary/20",
    warn: "bg-warning/10 border-warning/30",
    ok: "bg-success/10 border-success/30 text-success",
    err: "bg-destructive/10 border-destructive/30 text-destructive",
  }[tone];
  const Icon = tone === "warn" || tone === "err" ? ShieldAlert : tone === "ok" ? CheckCircle2 : Info;
  return <div className={`flex gap-2 rounded-md border p-3 text-sm leading-6 ${cls}`}><Icon className="w-4 h-4 mt-1 shrink-0" /><div>{children}</div></div>;
}

function Step({ n, title, done, active, children }: { n: number; title: string; done: boolean; active: boolean; children: React.ReactNode }) {
  return (
    <div className={`rounded-lg border p-4 ${active ? "border-primary shadow-sm" : done ? "opacity-90" : "opacity-60"}`}>
      <div className="flex items-center gap-2 font-semibold mb-2">
        {done ? <CheckCircle2 className="w-5 h-5 text-success" /> : <Circle className={`w-5 h-5 ${active ? "text-primary" : "text-muted-foreground"}`} />}
        <span>الخطوة {n}: {title}</span>
      </div>
      {(active || done) && <div className="space-y-3 pr-7">{children}</div>}
    </div>
  );
}

export function EtaConnectionWizard({ onChanged }: { onChanged?: () => void }) {
  const { tenantId } = useAuth();
  const [s, setS] = useState<EtaSettings | null>(null);
  const [portalOpened, setPortalOpened] = useState(false);
  const [erpDone, setErpDone] = useState(false);
  const [form, setForm] = useState({ client_id: "", client_secret: "", env: "prod" as "prod" | "preprod" });
  const [busy, setBusy] = useState<"" | "save" | "test" | "enable">("");

  const load = async () => {
    const { data, error } = await supabase.rpc("eta_settings_get" as any);
    if (error) { toast.error(rpcErrorText(error)); return; }
    const v = data as EtaSettings;
    setS(v);
    setForm(f => ({ ...f, client_id: v.client_id ?? "", env: v.env, client_secret: "" }));
  };
  useEffect(() => { if (tenantId) load(); }, [tenantId]);

  if (!s) return <div className="p-6 text-center text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin inline" /></div>;
  if (!s.is_owner) return <Tip tone="warn">الربط مع منظومة الضرائب يجريه مالك الشركة فقط.</Tip>;

  const st = etaStepState(s, { portalOpened, erpDone });
  const portal = ETA_PORTAL[form.env];

  const save = async (enabled: boolean, kind: "save" | "enable") => {
    setBusy(kind);
    const { error } = await supabase.rpc("eta_save_settings" as any, {
      p_client_id: form.client_id, p_client_secret: form.client_secret || null, p_env: form.env, p_enabled: enabled,
    });
    setBusy("");
    if (error) { toast.error(rpcErrorText(error)); return false; }
    await load(); onChanged?.();
    return true;
  };

  const test = async () => {
    setBusy("test");
    const { data, error } = await supabase.functions.invoke("eta-sync", { body: { mode: "test" } });
    setBusy("");
    if (error) toast.error("الاختبار لم يكتمل — حاول مرة أخرى");
    else if ((data as any)?.ok) toast.success("الاتصال نجح ✓");
    else toast.error((data as any)?.error ?? "الاتصال فشل");
    load();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><PlugZap className="w-5 h-5" />الربط مع منظومة الفاتورة الإلكترونية (استقبال فقط)</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <Tip>
يجعل هذا الربط النظام يرى كل فاتورة مورد سُجّلت على منظومة الضرائب باسم شركتك، ويرسل لك إشعاراً بها.
          <b> النظام لا يرسل أي شيء للضرائب</b>ولا يغيّر الخزينة ولا المخزون ولا الحسابات. وتربط كل شركة حسابها هي فقط.
        </Tip>

        <Step n={1} title="ادخل بوابة الفاتورة الإلكترونية" done={st.done[1]} active={st.current === 1}>
          <div className="space-y-2">
            <Label>ستربط على أنهي بيئة؟</Label>
            <RadioGroup value={form.env} onValueChange={v => setForm({ ...form, env: v as "prod" | "preprod" })} className="flex gap-6">
              <label className="flex items-center gap-2"><RadioGroupItem value="prod" />الحقيقية (الفواتير الفعلية)</label>
              <label className="flex items-center gap-2"><RadioGroupItem value="preprod" />التجريبية (للتجربة فقط)</label>
            </RadioGroup>
          </div>
          <Tip>
            افتح البوابة وادخل بحساب الشركة التي عليه صلاحية <b>المسؤول (Admin)</b> — نفس الحساب الذي تسجّل به الفواتير.
            إن لم يكن لديك حساب، فالمحاسب أو المفوّض عن الشركة هو من يملكه.
          </Tip>
          <Button variant="outline" asChild onClick={() => setPortalOpened(true)}>
            <a href={portal} target="_blank" rel="noopener noreferrer"><ExternalLink className="w-4 h-4 ml-2" />افتح البوابة ({portal.replace("https://", "")})</a>
          </Button>
          {!st.done[1] && <Button variant="ghost" size="sm" onClick={() => setPortalOpened(true)}>تم الدخول ← الخطوة التالية</Button>}
        </Step>

        <Step n={2} title="سجّل «نظام ERP» جديد على البوابة" done={st.done[2]} active={st.current === 2}>
          <ol className="list-decimal pr-5 text-sm space-y-1 leading-6">
            <li>من فوق اضغط على اسم الشركة ← <b>بيانات الممول (Taxpayer Profile)</b>.</li>
            <li>افتح تبويب <b>أنظمة ERP</b> واضغط <b>تسجيل ERP (Register ERP)</b>.</li>
            <li>اكتب اسم النظام: <b>نظام</b> — والمدة التي يبقى فيها نشط (اختر أطول مدة متاحة).</li>
            <li>احفظ، والبوابة ستظهر لك <b>Client ID</b> و <b>Client Secret</b>.</li>
          </ol>
          <Tip tone="warn">
            الـ <b>Client Secret يظهر مرة واحدة فقط</b> — انسخه فورًا. لو ضاع، من نفس الصفحة أنشئ «توليد سر جديد» (Regenerate) وحطّ الجديد هنا.
لا ترسله إلى أحد عبر المحادثات أو واتساب أو البريد الإلكتروني.
          </Tip>
          {!st.done[2] && <Button variant="ghost" size="sm" onClick={() => setErpDone(true)}>معايا الـ Client ID والـ Secret ← الخطوة التي بعدها</Button>}
        </Step>

        <Step n={3} title="ضعّ Client ID و Client Secret هنا" done={st.done[3]} active={st.current === 3}>
          <div className="grid md:grid-cols-2 gap-3">
            <div><FieldTitle>Client ID</FieldTitle><Input dir="ltr" value={form.client_id} onChange={e => setForm({ ...form, client_id: e.target.value })} placeholder="مثال: 0a1b2c3d-…" /></div>
            <div>
              <FieldTitle>Client Secret {s.has_secret && <span className="text-muted-foreground text-xs">(محفوظ — اتركه فارغاً إذا لم ترغب في تغييره)</span>}</FieldTitle>
              <Input dir="ltr" type="password" autoComplete="new-password" value={form.client_secret} onChange={e => setForm({ ...form, client_secret: e.target.value })} />
            </div>
          </div>
          <Tip>الـ Secret يتم حفظه مشفّر ولا أحد يقدر يراه مرة أخرى ولا حتى من النظام — يتم استخدام فقط لأن نكلّم الضرائب.</Tip>
          <Button onClick={() => save(false, "save")} disabled={!!busy || !form.client_id || (!s.has_secret && !form.client_secret)}>
            {busy === "save" && <Loader2 className="w-4 h-4 ml-2 animate-spin" />}احفظ
          </Button>
        </Step>

        <Step n={4} title="اختبر الاتصال" done={st.done[4]} active={st.current === 4}>
          <Tip>سنتصل بمنظومة الضرائب بالبيانات التي حفظتها ونتحقق من أن الدخول يعمل وأن النظام يستطيع قراءة الفواتير الواردة. ولن يُسجَّل أي شيء.</Tip>
          <Button onClick={test} disabled={!!busy}>{busy === "test" && <Loader2 className="w-4 h-4 ml-2 animate-spin" />}اختبر الاتصال</Button>
          {s.connection_ok_at && <Tip tone="ok">الاتصال نجح ({when(s.connection_ok_at)}).</Tip>}
          {!s.connection_ok_at && s.connection_error && (
            <Tip tone="err">
              <div>الاختبار فشل: {s.connection_error}</div>
              <div className="text-foreground mt-1">راجع إن الـ Client ID والـ Secret منسوخين صح من غير مسافات، وإن البيئة (حقيقية / تجريبية) هي نفس ما سجّلت فيها النظام، وبعدين احفظ واختبر مرة أخرى.</div>
            </Tip>
          )}
        </Step>

        <Step n={5} title="شغّل الاستقبال" done={st.done[5]} active={st.current === 5}>
          <div className="flex items-center gap-3">
            <Switch checked={s.enabled} disabled={!!busy || !s.connection_ok_at} onCheckedChange={async v => {
              if (await save(v, "enable")) toast.success(v ? "الاستقبال اشتغل — أول تحديث خلال ساعة" : "الاستقبال تم إيقافه");
            }} />
            <Label>استقبل الفواتير الواردة كل ساعة وابعتلي إشعار بكل فاتورة جديدة</Label>
          </div>
          {s.enabled && (
            <Tip tone="ok">
              نشط. آخر تحديث: {when(s.last_sync_at)} — الفواتير التي وصلت: {s.documents}.
              {" "}<Link className="underline" to="/admin/eta-invoices">افتح الفواتير الواردة</Link>
              {s.last_error && <div className="text-destructive mt-1">آخر مشكلة في التحديث: {s.last_error}</div>}
            </Tip>
          )}
          <Tip>أول مرة يجلب فواتير آخر 30 يوم، وبعد ذلك كل ساعة يجلب الجديد ويحدّث حالة ما أُلغيت أو تم رفضها.</Tip>
        </Step>
      </CardContent>
    </Card>
  );
}
