/**
 * Settings → «صاحب الشركة وتليجرام» (migrations 0237 / 0240, owner 2026-11-16): the owner's name / mobile / e-mail,
 * the company's Telegram GROUP (the owner adds his employees to it in Telegram) and the owner's own Telegram (the daily
 * activity report, which is about the employees, so never the group).
 * Linking (0402, owner 2026-12-17 «الشركة تعمل scan ل QR … ويربطه بالشركة علطول»): ONE QR (`CompanyTelegramQR`) links
 * the owner's chat, then the bot's button adds it to the group; documents and the daily report switch on by themselves.
 * The old 6-digit steps were removed (owner «اللي ملوش لازمة … شيله»); the bot still accepts an old code.
 */
import { FieldTitle } from "@/components/forms/Field";
import { useCallback, useEffect, useState } from "react";
import { useFormGuard } from "@/hooks/useUnsavedChanges";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Loader2, Send, Unlink, Save, CheckCircle2, AlertTriangle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { CompanyTelegramQR } from "@/components/telegram/CompanyTelegramQR";
import { SupportSessionsList } from "@/components/settings/SupportSessionsList";
import { toast } from "sonner";
import { rpcErrorText } from "@/lib/rpcError";

export interface OwnerContact {
  owner_name: string | null; owner_phone: string | null; owner_email: string | null;
  tg_linked: boolean; tg_username: string | null; tg_linked_at: string | null;
  group_linked: boolean; group_title: string | null; group_linked_at: string | null;
  tg_last_error: string | null; tg_last_error_at: string | null; tg_last_sent_at: string | null;
  bot_ready: boolean; bot_username: string | null; is_owner: boolean;
}

export type Purpose = "owner" | "group";

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("ar-EG", { timeZone: "Africa/Cairo", day: "2-digit", month: "2-digit", hour: "numeric", minute: "2-digit" }) : "—";

export default function OwnerContactTelegram() {
  const [data, setData] = useState<OwnerContact | null>(null);
  const [form, setForm] = useState({ name: "", phone: "", email: "" });
  const [formReady, setFormReady] = useState(false);
  // owner 2026-12-05: leaving with the owner's details typed and not saved asks first
  const formGuard = useFormGuard(form, formReady);
  const [busy, setBusy] = useState<"" | "save" | "unlink" | "test">("");
  // 0268: every document to the group (one PDF each, its own vouchers inside, «اتلغى» on cancel)
  const [docs, setDocs] = useState<{ enabled: boolean; today: number; failed: number; daily: boolean; planDaily: boolean } | null>(null);
  const loadDocs = useCallback(async () => {
    const { data: s } = await (supabase.rpc as any)("tg_link_status");
    if (s) setDocs({ enabled: !!s.docs_enabled, today: Number(s.docs_sent_today ?? 0), failed: Number(s.docs_failed ?? 0),
      daily: !!s.daily_report_enabled, planDaily: s.plan_daily_report !== false });
    return s;
  }, []);
  useEffect(() => { loadDocs(); }, [loadDocs]);
  const setDocsOn = async (on: boolean) => {
    const { error } = await (supabase.rpc as any)("tg_docs_set", { p_enabled: on });
    if (error) return toast.error(rpcErrorText(error));
    toast.success(on ? "سيتم إرساله على المجموعة كل مستند جديد" : "وقفت إرسال المستندات على المجموعة");
    loadDocs();
  };

  const load = useCallback(async () => {
    const { data: d, error } = await (supabase.rpc as any)("owner_contact_get");
    if (error) { toast.error(rpcErrorText(error)); return null; }
    setData(d as OwnerContact);
    return d as OwnerContact;
  }, []);

  // 0402: the QR card waits for the bot — the owner / group come from owner_contact_get, documents / daily from tg_link_status
  const refreshTg = useCallback(async () => {
    const [d, st] = await Promise.all([load(), loadDocs()]);
    if (!d) return null;
    return { owner: d.tg_linked, group: d.group_linked, docs: !!st?.docs_enabled, daily: !!st?.daily_report_enabled, planDaily: st?.plan_daily_report !== false };
  }, [load, loadDocs]);

  useEffect(() => {
    load().then((d) => { if (d) setForm({ name: d.owner_name ?? "", phone: d.owner_phone ?? "", email: d.owner_email ?? "" }); setFormReady(true); });
  }, [load]);

  const save = async () => {
    setBusy("save");
    const { data: d, error } = await (supabase.rpc as any)("owner_contact_save", { p_name: form.name, p_phone: form.phone, p_email: form.email });
    setBusy("");
    if (error) return toast.error(rpcErrorText(error));
    setData(d as OwnerContact);
    toast.success("تم حفظ بيانات صاحب الشركة");
    formGuard.markSaved();
  };

  const unlink = async (which: Purpose) => {
    if (!window.confirm(which === "group" ? "تفك ربط المجموعة؟" : "هل تريد فك ربط تليجرام؟ لن يصلك التقرير اليومي.")) return;
    setBusy("unlink");
    const { data: d, error } = await (supabase.rpc as any)("tg_unlink", { p_which: which });
    setBusy("");
    if (error) return toast.error(rpcErrorText(error));
    setData(d as OwnerContact);
  };

  const test = async () => {
    setBusy("test");
    const { data: d, error } = await supabase.functions.invoke("telegram", { body: { mode: "test" } });
    setBusy("");
    if (error || !(d as any)?.ok) return toast.error((d as any)?.error ?? rpcErrorText(error));
    toast.success("تم إرسال رسالة تجربة — راجع تليجرام");
    load();
  };

  if (!data) return <div className="flex justify-center p-8"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  const tgState = { owner: data.tg_linked, group: data.group_linked, docs: !!docs?.enabled, daily: !!docs?.daily, planDaily: docs?.planDaily };
  const owner = data.is_owner;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>بيانات صاحب الشركة</CardTitle>
          <CardDescription>الاسم والموبايل والبريد الإلكتروني التي نتواصل بها مع صاحب الشركة.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          <div><FieldTitle>الاسم</FieldTitle><Input value={form.name} disabled={!owner} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div><FieldTitle>الموبايل</FieldTitle><Input dir="ltr" value={form.phone} disabled={!owner} placeholder="01xxxxxxxxx" onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
          <div><FieldTitle>البريد الإلكتروني</FieldTitle><Input dir="ltr" type="email" value={form.email} disabled={!owner} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
          {owner && (
            <div className="sm:col-span-3">
              <Button onClick={save} disabled={busy !== ""}>{busy === "save" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} حفظ</Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>تنبيهات تليجرام (مجانًا)</CardTitle>
          <CardDescription>
            المجموعة: تنبيهات الشركة لكل ما فيه (أنت تضيف موظفيك إلى المجموعة من تليجرام). تليجرامك الشخصي: تقرير نشاط الموظفين
            الساعة 11:15 مساءً (لك تلقائياً).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {!data.bot_ready && (
            <div className="flex items-center gap-2 rounded-md bg-warning/10 p-3 text-warning">
              <AlertTriangle className="w-4 h-4" />بوت التليجرام غير مُجهَّز بعد من إدارة المنصة.
            </div>
          )}

          {/* ---------------- 0402: one QR links the owner, the group, documents and the daily report */}
          <CompanyTelegramQR state={tgState} botReady={data.bot_ready} ownerPhone={data.owner_phone} canLink={owner} refresh={refreshTg} />

          {/* ---------------- the group */}
          <div className="rounded-lg border p-3 space-y-2">
            <div className="flex items-center gap-2 font-bold">
              مجموعة الشركة
              {data.group_linked ? <Badge className="bg-success/15 text-success border-success/30">مربوط</Badge> : <Badge variant="outline">غير مربوط</Badge>}
            </div>
            {data.group_linked ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2" data-testid="tg-group-done"><CheckCircle2 className="w-4 h-4 text-success" /> «{data.group_title ?? "المجموعة"}» من {when(data.group_linked_at)}</div>
                {docs && (
                  <div className="rounded-md bg-muted/40 p-2 space-y-1" data-testid="tg-docs">
                    <label className="flex items-center gap-2 font-medium">
                      <Switch checked={docs.enabled} disabled={!owner} onCheckedChange={setDocsOn} aria-label="أرسل كل المستندات على المجموعة" />
                      أرسل كل المستندات على المجموعة
                    </label>
                    <p className="text-xs text-muted-foreground">
                      كل فاتورة بيع وشراء ومرتجع وسند قبض وصرف تنقص في المجموعة كملف PDF (اسمه رقم المستند والفرع والموظف) في خلال دقيقة أو اثنان.
                      السند الذي تم إنشاؤه مع الفاتورة يكون داخل ملفها، ولما مستند يُلغى تنقص رسالة «تم إلغاء».
                    </p>
                    {docs.enabled && <p className="text-xs">تم إرساله اليوم: <b className="tabular-nums">{docs.today}</b>{docs.failed > 0 ? <span className="text-destructive"> — {docs.failed} لم تُرسل بعد 5 محاولات</span> : null}</p>}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-muted-foreground">تتربط من «QR الشركة» فوق.</div>
            )}
            {owner && data.group_linked && (
              <Button variant="ghost" onClick={() => unlink("group")} disabled={busy !== ""}><Unlink className="w-4 h-4" /> فك ربط المجموعة</Button>
            )}
          </div>

          {/* ---------------- the owner's own Telegram */}
          <div className="rounded-lg border p-3 space-y-2">
            <div className="flex items-center gap-2 font-bold">
              تليجرامك الشخصي (التقرير اليومي)
              {data.tg_linked ? <Badge className="bg-success/15 text-success border-success/30">مربوط</Badge> : <Badge variant="outline">غير مربوط</Badge>}
            </div>
            {data.tg_linked ? (
              <div className="flex items-center gap-2" data-testid="tg-owner-done"><CheckCircle2 className="w-4 h-4 text-success" /> مربوط{data.tg_username ? ` بحساب @${data.tg_username}` : ""} من {when(data.tg_linked_at)}</div>
            ) : (
              <div className="text-muted-foreground">يتربط من «QR الشركة» فوق.</div>
            )}
            {owner && data.tg_linked && (
              <Button variant="ghost" onClick={() => unlink("owner")} disabled={busy !== ""}><Unlink className="w-4 h-4" /> فك الربط</Button>
            )}
          </div>

          <div className="text-muted-foreground">آخر رسالة تم إرسالها: {when(data.tg_last_sent_at)}</div>
          {data.tg_last_error && (
            <div className="flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-destructive">
              <AlertTriangle className="w-4 h-4 mt-0.5" />
              <span>آخر رسالة ما وصلتش ({when(data.tg_last_error_at)}): {data.tg_last_error}</span>
            </div>
          )}
          {owner && (data.tg_linked || data.group_linked) && (
            <Button variant="outline" onClick={test} disabled={busy !== ""}>
              {busy === "test" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} أرسل رسالة تجربة
            </Button>
          )}
          {owner && <SupportSessionsList />}
        </CardContent>
      </Card>
    </div>
  );
}
