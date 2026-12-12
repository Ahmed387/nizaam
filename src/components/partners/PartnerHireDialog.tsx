import { FieldTitle } from "@/components/forms/Field";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { cairoTodayDay } from "@/lib/cairoDate";
import { fetchMoneyBranches } from "@/lib/partners";
import { HIRE_ROLES, HireForm, emptyHireForm, hirePartner, hireProblem } from "@/lib/partnerHire";

/** «توظيف» on the partner page (only for a partner who is not an employee yet; owner / admin — the server checks). */
export function PartnerHireDialog({ partnerId, partnerName, onClose, onDone }: { partnerId: string; partnerName: string; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<HireForm>(emptyHireForm(cairoTodayDay()));
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [emps, setEmps] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchMoneyBranches().then((b) => setBranches(b.filter((x) => x.code !== "PARTNER-CASH"))).catch(() => {});
    Promise.all([
      supabase.from("employees").select("id, name").eq("is_active", true).order("name"),
      supabase.from("equity_partners").select("employee_id").not("employee_id", "is", null),
    ]).then(([e, p]) => {
      const taken = new Set(((p.data ?? []) as any[]).map((x) => x.employee_id));
      setEmps(((e.data ?? []) as any[]).filter((x) => !taken.has(x.id)));
    });
  }, []);

  const problem = hireProblem(f);
  const save = async () => {
    if (problem) return toast.error(problem);
    setBusy(true);
    const { error } = await hirePartner(partnerId, f);
    setBusy(false);
    if (error) return toast.error(error);
    toast.success(`${partnerName} إذن موظف وشريك`);
    onDone(); onClose();
  };

  const field = "mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm";
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent dir="rtl" className="text-right" data-testid="partner-hire-dialog">
        <DialogHeader>
          <DialogTitle>توظيف {partnerName}</DialogTitle>
          <DialogDescription>سيصبح «موظف وشريك». لو لديه حساب دخول كشريك، الوظيفة ستستخدم نفس الحساب — لا يوجد حساب جديد.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex gap-2" role="radiogroup">
            {([["new", "وظيفة جديدة"], ["existing", "موظف موجود"]] as const).map(([k, label]) => (
              <Button key={k} type="button" size="sm" variant={f.mode === k ? "default" : "outline"} role="radio" aria-checked={f.mode === k}
                onClick={() => setF({ ...f, mode: k })}>{label}</Button>
            ))}
          </div>
          {f.mode === "existing" ? (
            <div>
              <FieldTitle>الموظف</FieldTitle>
              <select className={field} value={f.employee_id} onChange={(e) => setF({ ...f, employee_id: e.target.value })}>
                <option value="">اختر…</option>
                {emps.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            </div>
          ) : (
            <>
              <div><FieldTitle>المسمى الوظيفي</FieldTitle><Input value={f.job_title} onChange={(e) => setF({ ...f, job_title: e.target.value })} placeholder="مثال: مشرف المعرض" /></div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <FieldTitle>الفرع</FieldTitle>
                  <select className={field} value={f.branch_id} onChange={(e) => setF({ ...f, branch_id: e.target.value })}>
                    <option value="">اختر…</option>
                    {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </div>
                <div>
                  <FieldTitle>الدور</FieldTitle>
                  <select className={field} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
                    {HIRE_ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                  </select>
                </div>
              </div>
              <div><FieldTitle>تاريخ التعيين</FieldTitle><Input type="date" value={f.hire_date} onChange={(e) => setF({ ...f, hire_date: e.target.value })} /></div>
            </>
          )}
          <div><FieldTitle>المرتب الشهري (اختياري)</FieldTitle><Input dir="ltr" inputMode="decimal" className="text-right" value={f.salary} onChange={(e) => setF({ ...f, salary: e.target.value })} placeholder="0" /></div>
          {problem && <p className="text-xs text-muted-foreground">{problem}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>إلغاء</Button>
          <Button className="btn-gradient" disabled={busy || !!problem} onClick={save}>توظيف</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
