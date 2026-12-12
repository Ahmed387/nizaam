/**
 * «الإصدار للمنظومة» (migration 0326, owner 2026-12-04 «نفذ كلها»): e-receipts and e-invoices SENT to the tax system.
 * Tabs: المستندات (the outbox: waiting for the owner, review, on the way, accepted, problems, not sent) — الإعدادات —
 * الفروع — نقاط البيع — أكواد الأصناف — التوقيع (USB agent / online HSM). Settings are the company owner's; deciding
 * (ارفع / لا ترفع) needs eta_issue.update. Every write goes through the 0326 RPCs; secrets go to Vault and never come back.
 */
import { FieldTitle } from "@/components/forms/Field";
import { useFormGuard } from "@/hooks/useUnsavedChanges";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AdminLayout } from "@/components/layout/Layouts";
import { PageHeader } from "@/components/layout/AppShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { rpcErrorText } from "@/lib/rpcError";
import { exportToExcel } from "@/lib/export";
import { fullDateTime, shortDateTime } from "@/lib/shiftRows";
import {
  ETA_GROUPS, ETA_KIND_LABEL, ETA_MODE_OPTIONS, ETA_PAYMENT_CODES, ETA_STATUS_LABEL, ETA_STATUS_TONE, canDecline, canSend,
  deadlineText, defaultPaymentCode, egsUploadRows, groupCount, receiptQr, suggestEgsCode,
  type EtaGroup, type EtaMode, type EtaStatus,
} from "@/lib/etaIssue";
import { etaProblems, type EtaSource } from "../../../supabase/functions/_shared/eta/receipt";

const rpc = (name: string, args?: Record<string, unknown>) => (supabase.rpc as any)(name, args);
const fmt = (n: unknown) => Number(n ?? 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const day = (s?: string | null) => shortDateTime(s);
const TONE_CLASS = { ok: "bg-emerald-100 text-emerald-800", warn: "bg-amber-100 text-amber-800", bad: "bg-red-100 text-red-800",
  muted: "bg-muted text-muted-foreground", info: "bg-sky-100 text-sky-800" } as const;
const VESSELS = [
  { key: "cash", label: "النقد (الصندوق)" }, { key: "bank", label: "البنك" }, { key: "vodafone", label: "فودافون كاش" },
  { key: "instapay", label: "إنستاباي" },
];

export type Info = {
  is_owner: boolean; can_decide: boolean; receipts_allowed: boolean; invoices_allowed: boolean;
  settings: any | null; branches: any[]; pos: any[]; devices: any[]; counts: Record<string, number> | null; missing_codes: number;
};

export default function EtaIssue() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "outbox";
  const [info, setInfo] = useState<Info | null>(null);
  const load = useCallback(async () => {
    const { data, error } = await rpc("eta_issue_settings_get");
    if (error) { toast.error(rpcErrorText(error, "صفحة الإصدار للمنظومة")); return; }
    setInfo(data as Info);
  }, []);
  useEffect(() => { load(); }, [load]);

  return (
    <AdminLayout>
      <div className="p-4 md:p-6 max-w-7xl mx-auto" dir="rtl">
        <PageHeader title="الإصدار لمنظومة الضرائب" subtitle="الإيصالات الإلكترونية للمستهلك والفواتير الإلكترونية للشركات — ما يُرفع ومتى ومن يقرر" />
        {info && !info.settings && (
          <Card className="mb-4 border-amber-300 bg-amber-50"><CardContent className="p-4 text-sm">
            الإصدار للمنظومة غير مُفعَّل بعد. {info.is_owner ? "ابدأ من تبويب «الإعدادات» ثم «الفروع» ثم «نقاط البيع»." : "يفعّله صاحب الشركة من هذه الصفحة."}
          </CardContent></Card>
        )}
        <Tabs value={tab} onValueChange={(v) => setParams({ tab: v })}>
          <TabsList className="flex flex-wrap h-auto">
            <TabsTrigger value="outbox">المستندات</TabsTrigger>
            <TabsTrigger value="settings">الإعدادات</TabsTrigger>
            <TabsTrigger value="branches">الفروع</TabsTrigger>
            <TabsTrigger value="pos">نقاط البيع</TabsTrigger>
            <TabsTrigger value="codes">أكواد الأصناف{info?.missing_codes ? <Badge variant="destructive" className="mr-1">{info.missing_codes}</Badge> : null}</TabsTrigger>
            <TabsTrigger value="signing">التوقيع</TabsTrigger>
          </TabsList>
          <TabsContent value="outbox"><OutboxTab info={info} /></TabsContent>
          <TabsContent value="settings">{info && <SettingsTab info={info} reload={load} />}</TabsContent>
          <TabsContent value="branches">{info && <BranchesTab info={info} reload={load} />}</TabsContent>
          <TabsContent value="pos">{info && <PosTab info={info} reload={load} />}</TabsContent>
          <TabsContent value="codes">{info && <CodesTab info={info} reload={load} />}</TabsContent>
          <TabsContent value="signing">{info && <SigningTab info={info} reload={load} />}</TabsContent>
        </Tabs>
      </div>
    </AdminLayout>
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */
export function OutboxTab({ info, fixedGroup, onChange }: { info: Info | null; fixedGroup?: EtaGroup; onChange?: () => void }) {
  const [params, setParams] = useSearchParams();
  const group = (fixedGroup ?? (params.get("group") as EtaGroup) ?? "ask") as EtaGroup;
  const [rows, setRows] = useState<any[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<{ row: any; list: string[] } | null>(null);
  const [, tick] = useState(0);

  const load = useCallback(async () => {
    const { data, error } = await rpc("eta_outbox_list", { p_group: group, p_branch: null, p_limit: 300, p_offset: 0 });
    if (error) { toast.error(rpcErrorText(error)); return; }
    setRows((data as any)?.rows ?? []);
    setCounts((data as any)?.counts ?? {});
    setSel(new Set());
  }, [group]);
  useEffect(() => { load(); const t = setInterval(load, 30_000); const c = setInterval(() => tick((x) => x + 1), 60_000); return () => { clearInterval(t); clearInterval(c); }; }, [load]);

  const decide = async (ids: string[], action: "send" | "decline") => {
    if (!ids.length) return;
    setBusy(true);
    const { data, error } = await rpc("eta_decide", { p_ids: ids, p_action: action, p_note: null });
    setBusy(false);
    if (error) { toast.error(rpcErrorText(error)); return; }
    toast.success(action === "send" ? `سيُرفع ${data} مستند للمنظومة خلال دقيقة` : `لن يُرفع ${data} مستند`);
    load();
    onChange?.();
  };
  const check = async (row: any) => {
    const { data, error } = await rpc("eta_doc_source", { p_outbox: row.id });
    if (error) { toast.error(rpcErrorText(error)); return; }
    setProblems({ row, list: etaProblems(data as EtaSource) });
  };
  const canDecide = !!info?.can_decide;
  const env = info?.settings?.env ?? "preprod";
  const rin = info?.settings?.rin ?? "";
  const allIds = rows.map((r) => r.id);
  const selected = rows.filter((r) => sel.has(r.id));

  return (
    <div className="space-y-3 mt-3">
      {!fixedGroup && (
        <div className="flex flex-wrap gap-2" data-testid="eta-groups">
          {ETA_GROUPS.map((g) => {
            const n = groupCount(counts as any, g.key);
            return (
              <button key={g.key} type="button" onClick={() => setParams({ tab: "outbox", group: g.key })} data-testid={`eta-group-${g.key}`}
                className={`rounded-full border px-3 py-1.5 text-sm ${group === g.key ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}>
                {g.label}{n > 0 && <span className="mr-1.5 font-bold">{n}</span>}
              </button>
            );
          })}
        </div>
      )}
      {canDecide && selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 p-2 text-sm">
          <span>محدد {selected.length}</span>
          <Button size="sm" disabled={busy || !selected.some((r) => canSend(r.status))} onClick={() => decide(selected.filter((r) => canSend(r.status)).map((r) => r.id), "send")}>ارفع المحدد</Button>
          <Button size="sm" variant="outline" disabled={busy || !selected.some((r) => canDecline(r.status))} onClick={() => decide(selected.filter((r) => canDecline(r.status)).map((r) => r.id), "decline")}>لا ترفع المحدد</Button>
        </div>
      )}
      <Card><CardContent className="p-0">
        <Table>
          <TableHeader><TableRow>
            {canDecide && <TableHead className="w-8"><Checkbox checked={rows.length > 0 && sel.size === rows.length} onCheckedChange={(v) => setSel(v ? new Set(allIds) : new Set())} aria-label="تحديد الكل" /></TableHead>}
            <TableHead>المستند</TableHead><TableHead>النوع</TableHead><TableHead>الفرع</TableHead><TableHead>الحساب</TableHead>
            <TableHead>المبلغ</TableHead><TableHead>التاريخ</TableHead><TableHead>المهلة</TableHead><TableHead>الحالة</TableHead><TableHead>إجراءات</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {rows.length === 0 && <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground py-8">لا توجد مستندات في هذه القائمة</TableCell></TableRow>}
            {rows.map((r) => {
              const st = r.status as EtaStatus;
              const dl = ["waiting_owner", "review"].includes(st) ? deadlineText(r.due_at) : null;
              const docLink = r.invoice_id ? `/sales/${r.invoice_id}` : null;
              return (
                <TableRow key={r.id} data-testid="eta-row">
                  {canDecide && <TableCell><Checkbox checked={sel.has(r.id)} onCheckedChange={(v) => setSel((s) => { const n = new Set(s); if (v) n.add(r.id); else n.delete(r.id); return n; })} aria-label={`تحديد ${r.doc_number}`} /></TableCell>}
                  <TableCell className="font-medium">{docLink ? <Link to={docLink} className="text-primary hover:underline">{r.doc_number ?? "—"}</Link> : r.doc_number ?? "—"}</TableCell>
                  <TableCell>{ETA_KIND_LABEL[r.kind as keyof typeof ETA_KIND_LABEL] ?? r.kind}</TableCell>
                  <TableCell>{r.branch}</TableCell>
                  <TableCell className="max-w-[160px] truncate" title={r.contact ?? ""}>{r.contact ?? "عميل نقدي"}</TableCell>
                  <TableCell className="tabular-nums">{fmt(r.amount)}</TableCell>
                  <TableCell className="tabular-nums whitespace-nowrap" title={fullDateTime(r.issued_at)}>{day(r.issued_at)}</TableCell>
                  <TableCell>{dl ? <span className={`rounded px-1.5 py-0.5 text-xs ${TONE_CLASS[dl.tone]}`}>{dl.text}</span> : "—"}</TableCell>
                  <TableCell>
                    <span className={`rounded px-1.5 py-0.5 text-xs ${TONE_CLASS[ETA_STATUS_TONE[st] ?? "muted"]}`}>{ETA_STATUS_LABEL[st] ?? st}</span>
                    {r.changed_after_send && <div className="text-xs text-red-700 mt-1">عُدِّل بعد الرفع</div>}
                    {r.reason && <div className="text-xs text-muted-foreground mt-1 max-w-[260px]" title={r.reason}>{String(r.reason).slice(0, 120)}</div>}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {canDecide && canSend(st) && <Button size="sm" disabled={busy} onClick={() => decide([r.id], "send")} data-testid="eta-send">{st === "waiting_owner" ? "قبول" : ["invalid", "rejected", "error"].includes(st) ? "أعد المحاولة" : "ارفع"}</Button>}
                      {canDecide && canDecline(st) && <Button size="sm" variant="outline" disabled={busy} onClick={() => decide([r.id], "decline")} data-testid="eta-decline">{st === "waiting_owner" ? "رفض" : "لا ترفع"}</Button>}
                      {!["valid", "submitted"].includes(st) && <Button size="sm" variant="ghost" onClick={() => check(r)}>افحص</Button>}
                      {r.uuid && ["valid", "submitted"].includes(st) && (r.kind === "receipt" || r.kind === "return_receipt") && rin && (
                        <a className="text-xs text-primary underline self-center" target="_blank" rel="noreferrer" href={receiptQr(env, r.uuid, r.issued_at, r.amount, rin).split("#")[0]}>على المنظومة</a>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent></Card>
      <Dialog open={!!problems} onOpenChange={(o) => !o && setProblems(null)}>
        <DialogContent dir="rtl">
          <DialogHeader><DialogTitle>فحص المستند {problems?.row?.doc_number}</DialogTitle></DialogHeader>
          {problems?.list.length ? (
            <ul className="list-disc pr-5 space-y-1 text-sm">{problems.list.map((p) => <li key={p}>{p}</li>)}</ul>
          ) : <p className="text-sm text-emerald-700">المستند مكتمل وجاهز للرفع.</p>}
          <DialogFooter><Button variant="outline" onClick={() => setProblems(null)}>إغلاق</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */
function SettingsTab({ info, reload }: { info: Info; reload: () => void }) {
  const s = info.settings ?? {};
  const [f, setF] = useState<any>(() => ({
    env: s.env ?? "preprod", receipts_enabled: !!s.receipts_enabled, invoices_enabled: !!s.invoices_enabled,
    receipt_mode: s.receipt_mode ?? "review", invoice_mode: s.invoice_mode ?? "review", start_date: s.start_date ?? "",
    rin: s.rin ?? "", company_trade_name: s.company_trade_name ?? "", activity_code: s.activity_code ?? "",
    vat_mode: s.vat_mode ?? "included", vat_rate: s.vat_rate ?? 14, vat_subtype: s.vat_subtype ?? "V009",
    buyer_id_threshold: s.buyer_id_threshold ?? 150000, payment_map: s.payment_map ?? {}, signing_mode: s.signing_mode ?? "usb",
  }));
  const set = (k: string, v: unknown) => setF((x: any) => ({ ...x, [k]: v }));
  const owner = info.is_owner;
  const guard = useFormGuard(f, true); // owner 2026-12-05: leaving with settings typed and not saved asks first
  const save = async () => {
    const { error } = await rpc("eta_issue_save_settings", { p: f });
    if (error) { toast.error(rpcErrorText(error)); return; }
    toast.success("حُفظت إعدادات الإصدار");
    guard.markSaved();
    reload();
  };
  const ModePick = ({ field }: { field: "receipt_mode" | "invoice_mode" }) => (
    <div className="grid gap-2 md:grid-cols-3">
      {ETA_MODE_OPTIONS.map((m) => (
        <button key={m.value} type="button" disabled={!owner} onClick={() => set(field, m.value as EtaMode)} data-testid={`${field}-${m.value}`}
          className={`rounded-md border p-3 text-right ${f[field] === m.value ? "border-primary bg-primary/5" : "hover:bg-muted"}`}>
          <div className="font-semibold text-sm">{m.label}</div><div className="text-xs text-muted-foreground mt-1">{m.hint}</div>
        </button>
      ))}
    </div>
  );
  return (
    <div className="space-y-4 mt-3">
      {!owner && <p className="text-sm text-muted-foreground">الإعدادات يغيّرها صاحب الشركة فقط.</p>}
      <Card><CardHeader><CardTitle className="text-base">ماذا يُرفع</CardTitle></CardHeader><CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div><div className="font-medium">الإيصال الإلكتروني (البيع للمستهلك)</div>
            {!info.receipts_allowed && <div className="text-xs text-red-700">غير متاح في خطتك — تواصل مع صاحب المنصة</div>}</div>
          <Switch checked={f.receipts_enabled} disabled={!owner || !info.receipts_allowed} onCheckedChange={(v) => set("receipts_enabled", v)} aria-label="الإيصال الإلكتروني" />
        </div>
        {f.receipts_enabled && <><Label>طريقة رفع الإيصالات</Label><ModePick field="receipt_mode" />
          {f.receipt_mode !== "auto" && <p className="text-xs text-amber-700">الإيصال يجب أن يصل للمنظومة خلال 24 ساعة من البيع — سيصلك تنبيه قبل انتهاء المهلة بثلاث ساعات.</p>}</>}
        <div className="flex items-center justify-between gap-3 border-t pt-4">
          <div><div className="font-medium">الفاتورة الإلكترونية (البيع لشركة لها رقم تسجيل ضريبي)</div>
            {!info.invoices_allowed && <div className="text-xs text-red-700">غير متاح في خطتك — تواصل مع صاحب المنصة</div>}
            <div className="text-xs text-muted-foreground">تحتاج توقيعاً بالفلاشة أو بجهاز التوقيع على الإنترنت (تبويب «التوقيع»)، وتستخدم الربط المحفوظ في «الربط مع الفاتورة الإلكترونية».</div></div>
          <Switch checked={f.invoices_enabled} disabled={!owner || !info.invoices_allowed} onCheckedChange={(v) => set("invoices_enabled", v)} aria-label="الفاتورة الإلكترونية" />
        </div>
        {f.invoices_enabled && <><Label>طريقة رفع الفواتير</Label><ModePick field="invoice_mode" /></>}
        <div className="grid gap-3 md:grid-cols-3 border-t pt-4">
          <div><FieldTitle>البيئة</FieldTitle>
            <select className="w-full h-10 rounded-md border px-2 bg-background" disabled={!owner} value={f.env} onChange={(e) => set("env", e.target.value)}>
              <option value="preprod">التجريبية (للتجربة أولاً)</option><option value="prod">الحقيقية</option></select></div>
          <div><FieldTitle>يبدأ الرفع من يوم</FieldTitle><Input type="date" disabled={!owner} value={f.start_date ?? ""} onChange={(e) => set("start_date", e.target.value)} /></div>
        </div>
      </CardContent></Card>
      <Card><CardHeader><CardTitle className="text-base">بيانات الشركة في المنظومة</CardTitle></CardHeader><CardContent className="grid gap-3 md:grid-cols-3">
        <div><FieldTitle>رقم التسجيل الضريبي</FieldTitle><Input disabled={!owner} value={f.rin} onChange={(e) => set("rin", e.target.value)} inputMode="numeric" /></div>
        <div><FieldTitle>اسم الشركة كما على البوابة</FieldTitle><Input disabled={!owner} value={f.company_trade_name} onChange={(e) => set("company_trade_name", e.target.value)} /></div>
        <div><FieldTitle>كود النشاط</FieldTitle><Input disabled={!owner} value={f.activity_code} onChange={(e) => set("activity_code", e.target.value)} /></div>
      </CardContent></Card>
      <Card><CardHeader><CardTitle className="text-base">الضريبة والمشتري</CardTitle></CardHeader><CardContent className="grid gap-3 md:grid-cols-4">
        <div className="md:col-span-2"><FieldTitle>أسعار البيع</FieldTitle>
          <select className="w-full h-10 rounded-md border px-2 bg-background" disabled={!owner} value={f.vat_mode} onChange={(e) => set("vat_mode", e.target.value)}>
            <option value="included">شاملة ضريبة القيمة المضافة (تُستخرج منها)</option>
            <option value="invoice">الضريبة مضافة على الفاتورة نفسها</option>
            <option value="none">بدون ضريبة</option></select></div>
        <div><FieldTitle>نسبة الضريبة %</FieldTitle><Input type="number" disabled={!owner || f.vat_mode === "none"} value={f.vat_rate} onChange={(e) => set("vat_rate", e.target.value)} /></div>
        <div><FieldTitle>النوع الفرعي للضريبة</FieldTitle><Input disabled={!owner} value={f.vat_subtype} onChange={(e) => set("vat_subtype", e.target.value)} /></div>
        <div className="md:col-span-2"><FieldTitle>يلزم الرقم القومي للمشتري من مبلغ</FieldTitle><Input type="number" disabled={!owner} value={f.buyer_id_threshold} onChange={(e) => set("buyer_id_threshold", e.target.value)} /></div>
      </CardContent></Card>
      <Card><CardHeader><CardTitle className="text-base">طرق الدفع في المنظومة</CardTitle></CardHeader><CardContent className="grid gap-3 md:grid-cols-4">
        {VESSELS.map((v) => (
          <div key={v.key}><FieldTitle>{v.label}</FieldTitle>
            <select className="w-full h-10 rounded-md border px-2 bg-background" disabled={!owner}
              value={f.payment_map?.[v.key] ?? defaultPaymentCode(v.key)} onChange={(e) => set("payment_map", { ...f.payment_map, [v.key]: e.target.value })}>
              {ETA_PAYMENT_CODES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select></div>
        ))}
        <p className="text-xs text-muted-foreground md:col-span-4">باقي الأوعية تُرفع «أخرى (O)».</p>
      </CardContent></Card>
      {owner && <div className="flex justify-end"><Button onClick={save} data-testid="eta-save-settings">حفظ الإعدادات</Button></div>}
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */
function BranchesTab({ info, reload }: { info: Info; reload: () => void }) {
  return (
    <div className="space-y-3 mt-3">
      <p className="text-sm text-muted-foreground">كل فرع مسجل على البوابة بكود وعنوان. الفرع الواحد كوده «0». لا يُرفع شيء من فرع غير مُفعَّل.</p>
      {info.branches.map((b) => <BranchCard key={b.id} b={b} owner={info.is_owner} reload={reload} />)}
    </div>
  );
}
function BranchCard({ b, owner, reload }: { b: any; owner: boolean; reload: () => void }) {
  const [f, setF] = useState<any>(() => ({ enabled: !!b.enabled, branch_code: b.branch_code ?? "0", governate: b.governate ?? "",
    region_city: b.region_city ?? "", street: b.street ?? "", building_number: b.building_number ?? "", postal_code: b.postal_code ?? "",
    floor: b.floor ?? "", landmark: b.landmark ?? "", activity_code: b.activity_code ?? "" }));
  const set = (k: string, v: unknown) => setF((x: any) => ({ ...x, [k]: v }));
  const guard = useFormGuard(f, true);
  const save = async () => {
    const { error } = await rpc("eta_branch_save", { p_branch: b.id, p: f });
    if (error) { toast.error(rpcErrorText(error)); return; }
    toast.success(`حُفظ فرع ${b.name}`); guard.markSaved(); reload();
  };
  const F = (k: string, label: string) => <div><FieldTitle>{label}</FieldTitle><Input disabled={!owner} value={f[k]} onChange={(e) => set(k, e.target.value)} /></div>;
  return (
    <Card data-testid="eta-branch"><CardHeader className="flex-row items-center justify-between space-y-0">
      <CardTitle className="text-base">{b.name}</CardTitle>
      <div className="flex items-center gap-2 text-sm">يُرفع منه<Switch checked={f.enabled} disabled={!owner} onCheckedChange={(v) => set("enabled", v)} aria-label={`تفعيل ${b.name}`} /></div>
    </CardHeader><CardContent className="grid gap-3 md:grid-cols-4">
      {F("branch_code", "كود الفرع على البوابة")}{F("governate", "المحافظة")}{F("region_city", "المدينة / المركز")}{F("street", "الشارع")}
      {F("building_number", "رقم المبنى")}{F("postal_code", "الرمز البريدي")}{F("floor", "الدور")}{F("activity_code", "كود نشاط خاص بالفرع (اختياري)")}
      {owner && <div className="md:col-span-4 flex justify-end"><Button size="sm" onClick={save}>حفظ الفرع</Button></div>}
    </CardContent></Card>
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */
function PosTab({ info, reload }: { info: Info; reload: () => void }) {
  const [edit, setEdit] = useState<any | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const branchName = (id: string) => info.branches.find((b) => b.id === id)?.name ?? "—";
  const test = async (id: string) => {
    setTesting(id);
    const { data, error } = await supabase.functions.invoke("eta-issue", { body: { mode: "test-pos", pos_id: id } });
    setTesting(null);
    if (error || !(data as any)?.ok) toast.error((data as any)?.error ?? "تعذّر الاختبار");
    else toast.success("تم الدخول بنقطة البيع على المنظومة بنجاح");
    reload();
  };
  return (
    <div className="space-y-3 mt-3">
      <p className="text-sm text-muted-foreground">سجّل كل جهاز بيع على بوابة الإيصال الإلكتروني (نقاط البيع ← تسجيل)، ثم أدخل هنا رقمه التسلسلي وبيانات الدخول التي أعطتك إياها البوابة. اربطه بجهاز من «أجهزة الشركة» ليُرفع كل إيصال من الجهاز الذي بِيع منه.</p>
      {info.is_owner && <Button size="sm" onClick={() => setEdit({ branch_id: info.branches[0]?.id ?? "", name: "", serial: "", os_version: "os", model_framework: "1", is_default: info.pos.length === 0, active: true })}>نقطة بيع جديدة</Button>}
      <Card><CardContent className="p-0"><Table>
        <TableHeader><TableRow><TableHead>الاسم</TableHead><TableHead>الفرع</TableHead><TableHead>جهاز الشركة</TableHead><TableHead>الرقم التسلسلي</TableHead>
          <TableHead>بيانات الدخول</TableHead><TableHead>آخر اختبار</TableHead><TableHead>إجراءات</TableHead></TableRow></TableHeader>
        <TableBody>
          {info.pos.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground py-6">لا توجد نقاط بيع بعد</TableCell></TableRow>}
          {info.pos.map((p) => (
            <TableRow key={p.id}>
              <TableCell className="font-medium">{p.name}{p.is_default && <Badge variant="secondary" className="mr-1">افتراضية للفرع</Badge>}{!p.active && <Badge variant="outline" className="mr-1">موقوفة</Badge>}</TableCell>
              <TableCell>{branchName(p.branch_id)}</TableCell><TableCell>{p.device_name ?? "—"}</TableCell>
              <TableCell className="font-mono text-xs">{p.serial}</TableCell>
              <TableCell className="text-xs">{p.client_id ? "Client ID ✓" : "بدون Client ID"} · {p.has_secret ? "Secret ✓" : "بدون Secret"}</TableCell>
              <TableCell className="text-xs">{p.test_ok_at ? <span className="text-emerald-700">نجح {day(p.test_ok_at)}</span> : p.test_error ? <span className="text-red-700">{p.test_error}</span> : "—"}</TableCell>
              <TableCell><div className="flex gap-1">
                {info.is_owner && <Button size="sm" variant="outline" onClick={() => setEdit({ ...p })}>تعديل</Button>}
                {info.is_owner && <Button size="sm" variant="ghost" disabled={testing === p.id} onClick={() => test(p.id)}>{testing === p.id ? "جارٍ…" : "اختبر الدخول"}</Button>}
              </div></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table></CardContent></Card>
      {edit && <PosDialog info={info} value={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}
function PosDialog({ info, value, onClose, onSaved }: { info: Info; value: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<any>({ ...value, client_secret: "", preshared_key: "" });
  const set = (k: string, v: unknown) => setF((x: any) => ({ ...x, [k]: v }));
  const save = async () => {
    const { error } = await rpc("eta_pos_save", { p: { id: f.id ?? null, branch_id: f.branch_id, device_id: f.device_id || null, name: f.name,
      serial: f.serial, os_version: f.os_version, model_framework: f.model_framework, client_id: f.client_id ?? "",
      client_secret: f.client_secret, preshared_key: f.preshared_key, is_default: !!f.is_default, active: f.active !== false } });
    if (error) { toast.error(rpcErrorText(error)); return; }
    toast.success("حُفظت نقطة البيع"); onSaved();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir="rtl" className="max-w-xl">
        <DialogHeader><DialogTitle>{f.id ? "تعديل نقطة بيع" : "نقطة بيع جديدة"}</DialogTitle></DialogHeader>
        <div className="grid gap-3 md:grid-cols-2">
          <div><FieldTitle>الفرع</FieldTitle><select className="w-full h-10 rounded-md border px-2 bg-background" value={f.branch_id} onChange={(e) => set("branch_id", e.target.value)}>
            {info.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
          <div><FieldTitle>جهاز الشركة (اختياري)</FieldTitle><select className="w-full h-10 rounded-md border px-2 bg-background" value={f.device_id ?? ""} onChange={(e) => set("device_id", e.target.value)}>
            <option value="">— بدون —</option>{info.devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
          <div><FieldTitle>الاسم</FieldTitle><Input value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="مثلاً: صندوق سكة 1" /></div>
          <div><FieldTitle>الرقم التسلسلي (كما على البوابة)</FieldTitle><Input value={f.serial} onChange={(e) => set("serial", e.target.value)} /></div>
          <div><FieldTitle>إصدار النظام (POS OS Version)</FieldTitle><Input value={f.os_version} onChange={(e) => set("os_version", e.target.value)} /></div>
          <div><FieldTitle>POS Model Framework</FieldTitle><Input value={f.model_framework} onChange={(e) => set("model_framework", e.target.value)} /></div>
          <div><FieldTitle>Client ID</FieldTitle><Input value={f.client_id ?? ""} onChange={(e) => set("client_id", e.target.value)} autoComplete="off" /></div>
          <div><FieldTitle>Client Secret</FieldTitle><Input type="password" value={f.client_secret} onChange={(e) => set("client_secret", e.target.value)} autoComplete="new-password" placeholder={value.has_secret ? "محفوظ — اتركه فارغاً للإبقاء عليه" : ""} /></div>
          <div className="md:col-span-2"><FieldTitle>Pre-shared key (إن وُجد)</FieldTitle><Input type="password" value={f.preshared_key} onChange={(e) => set("preshared_key", e.target.value)} autoComplete="new-password" placeholder={value.has_psk ? "محفوظ — اتركه فارغاً للإبقاء عليه" : ""} /></div>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={!!f.is_default} onCheckedChange={(v) => set("is_default", !!v)} />افتراضية لهذا الفرع</label>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.active !== false} onCheckedChange={(v) => set("active", !!v)} />تعمل</label>
        </div>
        <p className="text-xs text-muted-foreground">الـ Secret والمفتاح يُحفظان مشفَّرين ولا يظهران مرة أخرى.</p>
        <DialogFooter><Button variant="outline" onClick={onClose}>إلغاء</Button><Button onClick={save}>حفظ</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */
function CodesTab({ info, reload }: { info: Info; reload: () => void }) {
  const [q, setQ] = useState("");
  const [missing, setMissing] = useState(true);
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [dirty, setDirty] = useState<Record<string, any>>({});
  const canEdit = info.can_decide;
  const rin = info.settings?.rin ?? "";
  const load = useCallback(async () => {
    const { data, error } = await rpc("eta_codes_list", { p_search: q || null, p_missing: missing, p_limit: 500, p_offset: 0 });
    if (error) { toast.error(rpcErrorText(error)); return; }
    setRows((data as any)?.rows ?? []); setTotal((data as any)?.total ?? 0); setDirty({});
  }, [q, missing]);
  useEffect(() => { const t = setTimeout(load, 300); return () => clearTimeout(t); }, [load]);
  const val = (r: any, k: string) => (dirty[r.sku]?.[k] ?? r[k] ?? (k === "item_type" ? "EGS" : k === "unit_type" ? "EA" : ""));
  const change = (r: any, k: string, v: string) => setDirty((d) => ({ ...d, [r.sku]: { sku: r.sku, item_type: val(r, "item_type"), item_code: val(r, "item_code"), unit_type: val(r, "unit_type"), ...d[r.sku], [k]: v } }));
  const suggest = () => {
    if (!rin) { toast.error("سجّل رقم التسجيل الضريبي في الإعدادات أولاً"); return; }
    const d: Record<string, any> = { ...dirty };
    for (const r of rows) if (!val(r, "item_code")) d[r.sku] = { sku: r.sku, item_type: "EGS", item_code: suggestEgsCode(rin, r.sku), unit_type: "EA" };
    setDirty(d);
  };
  const save = async () => {
    const list = Object.values(dirty);
    if (!list.length) return;
    const { data, error } = await rpc("eta_codes_save", { p_rows: list });
    if (error) { toast.error(rpcErrorText(error)); return; }
    toast.success(`حُفظ ${data} كود`); load(); reload();
  };
  const exportSheet = () => exportToExcel("أكواد-EGS-للبوابة", [{ name: "EGS", rows: egsUploadRows(rin, rows.map((r) => ({ sku: r.sku, name: r.name, item_code: val(r, "item_code") }))) }]);
  return (
    <div className="space-y-3 mt-3">
      <p className="text-sm text-muted-foreground">كل صنف يحتاج كوداً مسجلاً على البوابة (EGS لأكواد الشركة، أو GS1). «اقترح أكواد» يكتب لكل صنف بلا كود كوداً من رقمك الضريبي وكود الصنف عندنا، و«ملف للبوابة» يُخرج ملفاً ترفعه على البوابة لاعتماد الأكواد.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-64" placeholder="ابحث بالاسم أو الكود" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="flex items-center gap-2 text-sm"><Checkbox checked={missing} onCheckedChange={(v) => setMissing(!!v)} />بدون كود فقط</label>
        <span className="text-sm text-muted-foreground">{total} صنف</span>
        {canEdit && <Button size="sm" variant="outline" onClick={suggest}>اقترح أكواد EGS</Button>}
        <Button size="sm" variant="outline" onClick={exportSheet} disabled={!rows.length}>ملف للبوابة</Button>
        {canEdit && <Button size="sm" onClick={save} disabled={!Object.keys(dirty).length}>حفظ {Object.keys(dirty).length || ""}</Button>}
      </div>
      <Card><CardContent className="p-0"><Table>
        <TableHeader><TableRow><TableHead>كود الصنف</TableHead><TableHead>الاسم</TableHead><TableHead>النوع</TableHead><TableHead>كود المنظومة</TableHead><TableHead>الوحدة</TableHead></TableRow></TableHeader>
        <TableBody>
          {rows.length === 0 && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground py-6">{missing ? "كل الأصناف لها أكواد" : "لا توجد أصناف"}</TableCell></TableRow>}
          {rows.map((r) => (
            <TableRow key={r.sku}>
              <TableCell className="font-mono text-xs">{r.sku}</TableCell><TableCell className="max-w-[260px] truncate" title={r.name}>{r.name}</TableCell>
              <TableCell><select className="h-8 rounded-md border px-1 bg-background text-sm" disabled={!canEdit} value={val(r, "item_type")} onChange={(e) => change(r, "item_type", e.target.value)}><option value="EGS">EGS</option><option value="GS1">GS1</option></select></TableCell>
              <TableCell><Input className="h-8 font-mono text-xs" disabled={!canEdit} value={val(r, "item_code")} onChange={(e) => change(r, "item_code", e.target.value)} /></TableCell>
              <TableCell><Input className="h-8 w-20 text-xs" disabled={!canEdit} value={val(r, "unit_type")} onChange={(e) => change(r, "unit_type", e.target.value)} /></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table></CardContent></Card>
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */
function SigningTab({ info, reload }: { info: Info; reload: () => void }) {
  const s = info.settings ?? {};
  const owner = info.is_owner;
  const [token, setToken] = useState<string | null>(null);
  const [hsmUrl, setHsmUrl] = useState<string>(s.hsm_url ?? "");
  const [hsmKey, setHsmKey] = useState("");
  const server = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/eta-issue`;
  const config = useMemo(() => token ? JSON.stringify({ server, token, certThumbprint: "", intervalSeconds: 15 }, null, 2) : "", [token, server]);
  const newToken = async () => {
    const { data, error } = await rpc("eta_agent_token_new");
    if (error) { toast.error(rpcErrorText(error)); return; }
    setToken(String(data)); reload();
  };
  const saveConfigFile = () => {
    const blob = new Blob([config], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "config.json"; a.click(); URL.revokeObjectURL(a.href);
  };
  const saveHsm = async () => {
    const { error } = await rpc("eta_hsm_save", { p_url: hsmUrl, p_secret: hsmKey });
    if (error) { toast.error(rpcErrorText(error)); return; }
    setHsmKey(""); toast.success("حُفظ جهاز التوقيع"); reload();
  };
  const testHsm = async () => {
    const { data, error } = await supabase.functions.invoke("eta-issue", { body: { mode: "test-hsm" } });
    if (error || !(data as any)?.ok) toast.error((data as any)?.error ?? "تعذّر الاختبار"); else toast.success("جهاز التوقيع ردّ بتوقيع صالح");
  };
  const seen = s.agent_seen_at ? new Date(s.agent_seen_at) : null;
  const agentOnline = seen && Date.now() - seen.getTime() < 2 * 60_000;
  return (
    <div className="space-y-4 mt-3">
      <p className="text-sm text-muted-foreground">التوقيع مطلوب للفواتير الإلكترونية (البيع لشركات) فقط. الإيصال الإلكتروني لا يحتاج توقيعاً حالياً. اختر طريقة التوقيع من «الإعدادات».</p>
      <Card><CardHeader><CardTitle className="text-base">بالفلاشة (USB) — برنامج صغير على كمبيوتر ويندوز في الشركة</CardTitle></CardHeader><CardContent className="space-y-3 text-sm">
        <div>الحالة: {s.has_agent ? (agentOnline ? <span className="text-emerald-700">البرنامج متصل الآن</span> : <span className="text-amber-700">البرنامج غير متصل{seen ? ` — آخر اتصال ${day(s.agent_seen_at)}` : ""}</span>) : "لم يُنشأ رمز للبرنامج بعد"}</div>
        <ol className="list-decimal pr-5 space-y-1">
          <li>حمّل الملفين في مجلد واحد على الكمبيوتر الذي ستُركَّب فيه الفلاشة: <a className="text-primary underline" href="/eta-signer/eta-signer.ps1" download>eta-signer.ps1</a> و <a className="text-primary underline" href="/eta-signer/run.bat" download>run.bat</a>.</li>
          <li>أنشئ رمز البرنامج ثم حمّل ملف الإعدادات config.json في نفس المجلد.</li>
          <li>ركّب الفلاشة وشغّل run.bat واتركه مفتوحاً. عند أول توقيع ستطلب الفلاشة رقمها السري في نافذتها هي.</li>
        </ol>
        {owner && <Button size="sm" variant="outline" onClick={newToken}>{s.has_agent ? "أنشئ رمزاً جديداً (يوقف القديم)" : "أنشئ رمز البرنامج"}</Button>}
        {token && <div className="space-y-2 rounded-md border bg-muted/40 p-3">
          <div className="font-medium">الرمز يظهر هذه المرة فقط — حمّل ملف الإعدادات الآن.</div>
          <Button size="sm" onClick={saveConfigFile}>حمّل config.json</Button>
        </div>}
      </CardContent></Card>
      <Card><CardHeader><CardTitle className="text-base">بجهاز التوقيع على الإنترنت (HSM)</CardTitle></CardHeader><CardContent className="grid gap-3 md:grid-cols-2 text-sm">
        <p className="md:col-span-2 text-muted-foreground">أدخل عنوان خدمة التوقيع ومفتاحها كما أعطتك إياهما جهة التوقيع. النظام يرسل لها النص المطلوب توقيعه ويستقبل التوقيع (CAdES-BES) ويرفع الفاتورة.</p>
        <div><FieldTitle>عنوان الخدمة (https)</FieldTitle><Input disabled={!owner} value={hsmUrl} onChange={(e) => setHsmUrl(e.target.value)} dir="ltr" /></div>
        <div><FieldTitle>المفتاح</FieldTitle><Input type="password" disabled={!owner} value={hsmKey} onChange={(e) => setHsmKey(e.target.value)} autoComplete="new-password" placeholder={s.has_hsm_secret ? "محفوظ — اتركه فارغاً للإبقاء عليه" : ""} /></div>
        {owner && <div className="md:col-span-2 flex gap-2 justify-end"><Button size="sm" variant="outline" onClick={testHsm} disabled={!s.hsm_url}>اختبر</Button><Button size="sm" onClick={saveHsm}>حفظ</Button></div>}
      </CardContent></Card>
    </div>
  );
}
