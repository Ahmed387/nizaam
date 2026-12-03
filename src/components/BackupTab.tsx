import { edgeErrorMessage } from "@/lib/edgeError";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import {
  Download, Loader2, DatabaseBackup, PlayCircle, CheckCircle2, XCircle,
  Trash2, CloudUpload, RotateCcw, ShieldAlert, FileSearch,
} from "lucide-react";
import { formatDateTime } from "@/lib/format";
import { PLACE_LABEL, backupPlace, driveCard, driveReturn } from "@/lib/driveBackup";
import { zipStore } from "@/lib/zipWrite";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from "@/components/ui/tooltip";

const CONFIRM_PHRASE = "أوافق على استبدال كافة البيانات الحالية بالنسخة الاحتياطية";

export function BackupTab() {
  const { isOwner, isSuperAdmin } = useAuth();
  const allowed = isOwner || isSuperAdmin;

  const [runningServer, setRunningServer] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Google Drive settings
  const [settings, setSettings] = useState<any>(null);
  const [driveBusy, setDriveBusy] = useState<"link" | "unlink" | string | null>(null);

  // Restore
  const [restoreRow, setRestoreRow] = useState<any>(null);
  const [confirmText, setConfirmText] = useState("");
  const [restoring, setRestoring] = useState(false);
  const [inspecting, setInspecting] = useState<string | null>(null);
  const [inspectResult, setInspectResult] = useState<any>(null);

  const loadHistory = async () => {
    const { data } = await supabase
      .from("system_backups" as any)
      .select("*")
      .order("created_at", { ascending: false })
      .limit(20);
    setHistory(data ?? []);
  };

  const loadSettings = async () => {
    const { data } = await supabase.from("backup_settings" as any).select("*").maybeSingle();
    setSettings(data ?? null);
  };

  useEffect(() => {
    if (!allowed) return;
    loadHistory();
    loadSettings();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed]);
  useRealtimeRefresh(["system_backups"], loadHistory);

  // Google sends the owner back with ?drive=connected / ?drive=error
  useEffect(() => {
    const r = driveReturn(window.location.search);
    if (!r) return;
    if (r.kind === "connected") toast.success("تم ربط Google Drive — ستُرفع النسخة القادمة عليه تلقائيًا");
    else toast.error(r.message ? `لم يتم الربط: ${r.message}` : "لم يتم ربط Google Drive");
    const u = new URL(window.location.href);
    u.searchParams.delete("drive");
    u.searchParams.delete("drive_msg");
    window.history.replaceState(null, "", u.toString());
  }, []);

  if (!allowed) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-muted-foreground flex flex-col items-center gap-2">
          <ShieldAlert className="h-8 w-8" />
          <p>النسخ الاحتياطي والاستعادة مقصوران على المالك فقط.</p>
        </CardContent>
      </Card>
    );
  }

  const runBackupNow = async () => {
    setRunningServer(true);
    setProgress({ done: 0, total: 1, label: "تجهيز قائمة الجداول…" });
    // 0152: «finalize» moves the staged files into ONE folder (backup-folder) — no single file above 50 MB
    const call = async (body: Record<string, unknown>, tries = 3): Promise<any> => {
      for (let i = 0; i < tries; i++) {
        const fn = body.mode === "finalize" ? "backup-folder" : "scheduled-backup";
        const { data, error } = await supabase.functions.invoke(fn, { body });
        const msg = await edgeErrorMessage(error);
        if (!msg) return data;
        if (i === tries - 1) throw new Error(msg);
        await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
      }
    };
    try {
      const plan = await call({ mode: "plan" });
      const tables: string[] = plan.tables ?? [];
      const counts: Record<string, number> = {};
      const total = tables.length + 1;
      for (let i = 0; i < tables.length; i++) {
        setProgress({ done: i, total, label: `نسخ جدول ${tables[i]} (${i + 1}/${tables.length})` });
        const r = await call({ mode: "part", job_id: plan.job_id, table: tables[i] });
        counts[tables[i]] = Number(r?.rows ?? 0);
      }
      setProgress({ done: tables.length, total, label: "تجميع الملفات في فولدر واحد…" });
      const data = await call({ mode: "finalize", job_id: plan.job_id, counts }, 2);
      setProgress({ done: total, total, label: "اكتملت النسخة" });
      const first = (data as any)?.results?.[0];
      if (first?.status === "failed") throw new Error(first.error);
      toast.success(
        `تمت النسخة: ${tables.length} جدول • ${Object.values(counts).reduce((s, n) => s + n, 0).toLocaleString("en-US")} سجل`,
      );
      loadHistory();
      loadSettings();
    } catch (e: any) {
      toast.error(e.message ?? "فشل التشغيل");
    } finally {
      setRunningServer(false);
      setTimeout(() => setProgress(null), 4000);
    }
  };

  // 0152: a nightly backup is a FOLDER («<tenant>/backup-<stamp>/», storage_path ends with «/») of small .json.gz files
  // + manifest.json — every file under 50 MB. «تحميل» packs the whole folder into ONE .zip on the device.
  const folderFiles = async (dir: string): Promise<string[]> => {
    const names: string[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await supabase.storage.from("system-backups").list(dir, { limit: 1000, offset });
      if (error) throw error;
      for (const f of data ?? []) if ((f as any).id) names.push(f.name);
      if (!data || data.length < 1000) break;
    }
    return names;
  };

  const downloadBackup = async (row: any) => {
    if (!row.storage_path) return toast.error("لا يوجد ملف");
    if (String(row.storage_path).endsWith("/")) {
      const dir = String(row.storage_path).slice(0, -1);
      const folderName = dir.split("/").pop() || "backup";
      const t = toast.loading("جارٍ تجهيز المجلد في ملف واحد…");
      try {
        const names = await folderFiles(dir);
        const entries: { name: string; bytes: Uint8Array }[] = [];
        for (const name of names) {
          const { data, error } = await supabase.storage.from("system-backups").download(`${dir}/${name}`);
          if (error || !data) throw new Error(`${name}: ${error?.message ?? "تعذر التنزيل"}`);
          entries.push({ name: `${folderName}/${name}`, bytes: new Uint8Array(await data.arrayBuffer()) });
        }
        const blob = new Blob([zipStore(entries)], { type: "application/zip" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${folderName}.zip`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
        toast.success(`تم تحميل ${names.length} ملف في ${folderName}.zip`, { id: t });
      } catch (e: any) {
        toast.error(e?.message ?? "تعذر التحميل", { id: t });
      }
      return;
    }
    const { data, error } = await supabase.storage.from("system-backups").createSignedUrl(row.storage_path, 300);
    if (error) return toast.error(error.message);
    window.open(data.signedUrl, "_blank");
  };

  const deleteBackup = async (row: any) => {
    setDeletingId(row.id);
    try {
      if (row.storage_path && String(row.storage_path).endsWith("/")) {
        const dir = String(row.storage_path).slice(0, -1);
        const names = await folderFiles(dir);
        for (let i = 0; i < names.length; i += 100) {
          const { error: sErr } = await supabase.storage.from("system-backups").remove(names.slice(i, i + 100).map((n) => `${dir}/${n}`));
          if (sErr) console.warn("storage delete:", sErr.message);
        }
      } else if (row.storage_path) {
        const { error: sErr } = await supabase.storage.from("system-backups").remove([row.storage_path]);
        if (sErr) console.warn("storage delete:", sErr.message);
      }
      const { error } = await supabase.from("system_backups" as any).delete().eq("id", row.id);
      if (error) throw error;
      toast.success("تم حذف النسخة");
      setHistory((h) => h.filter((x) => x.id !== row.id));
    } catch (e: any) {
      toast.error(e.message ?? "فشل الحذف");
    } finally {
      setDeletingId(null);
    }
  };

  const linkDrive = async () => {
    setDriveBusy("link");
    try {
      const { data, error } = await supabase.functions.invoke("drive-connect", {
        body: { action: "start", return_url: window.location.href },
      });
      const bErr = await edgeErrorMessage(error);
      if (bErr) throw new Error(bErr);
      if ((data as any)?.error) throw new Error((data as any).message ?? (data as any).error);
      window.location.href = (data as any).url;
    } catch (e: any) {
      toast.error(e.message ?? "لم يتم الربط");
      setDriveBusy(null);
    }
  };

  const unlinkDrive = async () => {
    setDriveBusy("unlink");
    try {
      const { error } = await supabase.functions.invoke("drive-connect", { body: { action: "disconnect" } });
      const bErr = await edgeErrorMessage(error);
      if (bErr) throw new Error(bErr);
      toast.success("تم فك الربط — النسخ الموجودة على Drive باقية لديك");
      loadSettings();
    } catch (e: any) {
      toast.error(e.message ?? "لم يتم فك الربط");
    } finally {
      setDriveBusy(null);
    }
  };

  // «ارفعها على Drive دلوقتي» (a backup still on the system) / «نزّلها من Drive» (to inspect / download / restore)
  const driveAction = async (row: any, action: "upload" | "pull") => {
    setDriveBusy(row.id);
    try {
      for (let i = 0; i < 6; i++) {
        const { data, error } = await supabase.functions.invoke("backup-to-drive", {
          body: { backup_id: row.id, ...(action === "pull" ? { action: "pull" } : {}) },
        });
        const bErr = await edgeErrorMessage(error);
        if (bErr) throw new Error(bErr);
        if ((data as any)?.partial) continue; // big backup: the next call continues where it stopped
        break;
      }
      toast.success(action === "pull" ? "تم تنزيل النسخة إلى النظام — يمكنك فحصها أو تنزيلها أو استعادتها" : "تم رفع النسخة إلى Google Drive");
      loadHistory();
      loadSettings();
    } catch (e: any) {
      toast.error(e.message ?? "فشلت العملية");
    } finally {
      setDriveBusy(null);
    }
  };

  const inspectBackup = async (row: any) => {
    setInspecting(row.id);
    setInspectResult(null);
    try {
      const { data, error } = await supabase.functions.invoke("restore-system-backup", {
        body: { backup_id: row.id, dry_run: true },
      });
      const bErr = await edgeErrorMessage(error);
      if (bErr) throw new Error(bErr);
      setInspectResult(data);
      toast.success("تم فحص محتوى الأرشيف");
    } catch (e: any) {
      toast.error(e.message ?? "فشل الفحص");
    } finally {
      setInspecting(null);
    }
  };

  const runRestore = async () => {
    if (confirmText.trim() !== CONFIRM_PHRASE) return toast.error("نص التأكيد غير مطابق");
    setRestoring(true);
    try {
      const { data, error } = await supabase.functions.invoke("restore-system-backup", {
        body: { backup_id: restoreRow.id, confirm: CONFIRM_PHRASE },
      });
      const bErr = await edgeErrorMessage(error);
      if (bErr) throw new Error(bErr);
      toast.success("تمت استعادة النسخة بالكامل");
      setInspectResult(data);
      setRestoreRow(null);
      setConfirmText("");
    } catch (e: any) {
      toast.error(e.message ?? "فشلت الاستعادة — لم يتم تغيير أي بيانات");
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-4" dir="rtl">
      {/* ---------------- تشغيل النسخ ---------------- */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <DatabaseBackup className="h-5 w-5 text-primary" />
            النسخة الاحتياطية الشاملة
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground leading-relaxed">
            تُبنى النسخة بالكامل على السيرفر وتشمل كل جداول الشركة (بما فيها الأرشيف التاريخي وسجلات المالك)
            بالإضافة إلى ملفات الصور والمرفقات، داخل أرشيف مضغوط واحد. لا يتم تحميل أي بيانات على جهازك أثناء التجهيز.
          </p>
          <Button onClick={runBackupNow} disabled={runningServer} className="gap-2">
            {runningServer ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlayCircle className="h-4 w-4" />}
            تشغيل نسخة احتياطية الآن
          </Button>
          {progress && (
            <div className="w-full space-y-1.5 mt-3" aria-live="polite">
              <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                <div className="h-full bg-primary transition-all" style={{ width: `${Math.round((progress.done / Math.max(progress.total, 1)) * 100)}%` }} />
              </div>
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>{progress.label}</span>
                <span>{Math.round((progress.done / Math.max(progress.total, 1)) * 100)}%</span>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ---------------- Google Drive ---------------- */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <CloudUpload className="h-5 w-5 text-primary" />
            النسخ على Google Drive
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {(() => {
            const c = driveCard(settings);
            return (
              <div
                className={`rounded-md p-3 text-sm space-y-1 ${c.state === "ok" ? "bg-emerald-50 dark:bg-emerald-950/30" : c.state === "problem" ? "bg-destructive/10" : "bg-muted"}`}
                data-testid="drive-card"
              >
                <div className="font-medium flex items-center gap-2">
                  {c.state === "ok" ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : c.state === "problem" ? <XCircle className="h-4 w-4 text-destructive" /> : <CloudUpload className="h-4 w-4" />}
                  {c.title}
                </div>
                {c.lines.map((l, i) => (
                  <div key={i} className={c.state === "problem" && i === 0 ? "text-destructive" : "text-muted-foreground"}>{l}</div>
                ))}
                {settings?.last_synced_at && <div className="text-muted-foreground">آخر رفع: {formatDateTime(settings.last_synced_at)}</div>}
              </div>
            );
          })()}
          <div className="flex flex-wrap items-center gap-2">
            {!settings?.drive_connected || driveCard(settings).state === "problem" ? (
              <Button onClick={linkDrive} disabled={!!driveBusy} className="gap-2" data-testid="drive-link">
                {driveBusy === "link" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudUpload className="h-4 w-4" />}
                اربط Google Drive
              </Button>
            ) : null}
            {settings?.drive_connected && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" disabled={!!driveBusy}>
                    {driveBusy === "unlink" ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    فك الربط
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent dir="rtl">
                  <AlertDialogHeader>
                    <AlertDialogTitle>فك ربط Google Drive؟</AlertDialogTitle>
                    <AlertDialogDescription>
                      النسخ القادمة ستبقى على النظام فقط. أما النسخ الموجودة على Drive الخاص بك فلن تُحذف.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>رجوع</AlertDialogCancel>
                    <AlertDialogAction onClick={unlinkDrive}>فك الربط</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ---------------- السجل ---------------- */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">سجل النسخ الاحتياطية</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {history.length === 0 && <p className="text-sm text-muted-foreground">لا توجد نسخ بعد.</p>}
          {history.map((row) => (
            <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
              <div className="flex items-center gap-2 min-w-0">
                {row.status === "success"
                  ? <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                  : <XCircle className="h-4 w-4 text-destructive shrink-0" />}
                <div className="min-w-0">
                  <div className="text-sm font-medium truncate">{row.filename}</div>
                  <div className="text-xs text-muted-foreground">
                    {formatDateTime(row.created_at)}
                    {row.size_bytes ? ` • ${(row.size_bytes / (1024 * 1024)).toFixed(1)} MB` : ""}
                    {row.table_counts ? ` • ${Object.keys(row.table_counts).length} جدول` : ""}
                  </div>
                  {row.status === "success" && (
                    <div className="text-xs text-muted-foreground" data-testid="backup-place">{PLACE_LABEL[backupPlace(row)]}</div>
                  )}
                  {row.error && <div className="text-xs text-destructive">{row.error}</div>}
                  {row.drive_error && !row.drive_uploaded_at && <div className="text-xs text-destructive">Drive: {row.drive_error}</div>}
                </div>
              </div>
              <TooltipProvider delayDuration={200}>
                <div className="flex items-center gap-1">
                  {backupPlace(row) === "drive" && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button variant="outline" size="sm" className="gap-1" onClick={() => driveAction(row, "pull")} disabled={!!driveBusy}>
                          {driveBusy === row.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                          نزّلها من Drive
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top">يعيد النسخة إلى النظام لتفحصها أو تنزّلها أو تستعيدها</TooltipContent>
                    </Tooltip>
                  )}
                  {backupPlace(row) === "system" && settings?.drive_connected && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button variant="outline" size="sm" className="gap-1" onClick={() => driveAction(row, "upload")} disabled={!!driveBusy}>
                          {driveBusy === row.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudUpload className="h-4 w-4" />}
                          ارفعها على Drive
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top">ترفعها الآن بدلاً من انتظار الرفع التلقائي</TooltipContent>
                    </Tooltip>
                  )}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button variant="ghost" size="sm" onClick={() => inspectBackup(row)} disabled={inspecting === row.id || row.status !== "success" || backupPlace(row) === "drive"}>
                        {inspecting === row.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSearch className="h-4 w-4" />}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="top">فحص محتوى الأرشيف وعدد السجلات بدون تغيير أي بيانات</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button variant="ghost" size="sm" onClick={() => downloadBackup(row)} disabled={!row.storage_path || backupPlace(row) === "drive"}>
                        <Download className="h-4 w-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="top">تنزيل ملف النسخة الاحتياطية المضغوط</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="outline" size="sm"
                        className="text-amber-600 border-amber-600 hover:bg-amber-50 hover:text-amber-700 gap-1"
                        onClick={() => { setRestoreRow(row); setConfirmText(""); }}
                        disabled={row.status !== "success" || backupPlace(row) === "drive"}
                      >
                        <RotateCcw className="h-4 w-4" />
                        استعادة
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="top">استعادة كامل البيانات من هذه النسخة (يتطلب تأكيد نصي)</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button variant="ghost" size="sm" className="text-destructive" disabled={deletingId === row.id}>
                            {deletingId === row.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent dir="rtl">
                          <AlertDialogHeader>
                            <AlertDialogTitle>حذف النسخة الاحتياطية؟</AlertDialogTitle>
                            <AlertDialogDescription>سيتم حذف الملف نهائياً ولا يمكن التراجع.</AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>إلغاء</AlertDialogCancel>
                            <AlertDialogAction onClick={() => deleteBackup(row)}>حذف</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </TooltipTrigger>
                    <TooltipContent side="top">حذف النسخة الاحتياطية من التخزين والسجل نهائياً</TooltipContent>
                  </Tooltip>
                </div>
              </TooltipProvider>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* ---------------- نتيجة الفحص / الاستعادة ---------------- */}
      {inspectResult && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">نتيجة الفحص</CardTitle>
          </CardHeader>
          <CardContent className="text-sm space-y-1">
            {"total_rows" in inspectResult && (
              <div>إجمالي السجلات داخل الأرشيف: {Number(inspectResult.total_rows).toLocaleString("en-US")}</div>
            )}
            {"tables" in inspectResult && <div>عدد الجداول: {inspectResult.tables}</div>}
            {"media_files" in inspectResult && <div>ملفات الوسائط: {inspectResult.media_files}</div>}
            {inspectResult.verification && (
              <div className="pt-2">
                {Object.entries(inspectResult.verification).map(([k, v]) => (
                  <div key={k}>{k}: {String(v)}</div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* ---------------- نافذة الاستعادة ---------------- */}
      <Dialog open={!!restoreRow} onOpenChange={(o) => { if (!o) { setRestoreRow(null); setConfirmText(""); } }}>
        <DialogContent dir="rtl" className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-destructive flex items-center gap-2">
              <ShieldAlert className="h-5 w-5" /> استعادة النظام من نسخة احتياطية
            </DialogTitle>
            <DialogDescription className="leading-relaxed">
              سيتم استبدال كل بيانات الشركة الحالية بمحتوى الملف <span className="font-medium">{restoreRow?.filename}</span>.
              تتم العملية داخل معاملة واحدة: إما تنجح بالكامل أو يتم التراجع عنها بالكامل دون فقدان أي بيانات.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>اكتب النص التالي للتأكيد:</Label>
            <div className="rounded bg-muted p-2 text-sm">{CONFIRM_PHRASE}</div>
            <Input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder="اكتب نص التأكيد هنا" />
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setRestoreRow(null)} disabled={restoring}>إلغاء</Button>
            <Button
              variant="destructive"
              onClick={runRestore}
              disabled={restoring || confirmText.trim() !== CONFIRM_PHRASE}
            >
              {restoring ? <Loader2 className="h-4 w-4 animate-spin ms-2" /> : null}
              تنفيذ الاستعادة
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
