import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cairoTodayDay } from "@/lib/cairoDate";
import { edgeErrorMessage } from "@/lib/edgeError";
import { ROLE_LABELS, type AppRole } from "@/lib/roles";
import { savePartner, type PartnerForm } from "@/lib/partners";
import {
  WIZARD_CASES, WIZARD_ROLES, accountToSend, wizardProblem, type AccountInput, type WizardCase,
} from "@/lib/partnerWizard";

const FORM: PartnerForm = {
  name: "", role_kind: "partner", employee_id: null, operating_on: false, operating_percent: "",
  salary_mode: "none", salary_amount: "", salary_percent: "", salary_base: "company", salary_branch_id: null, salary_when: "before",
  start_date: cairoTodayDay(), notes: "",
};

/** The one account form (email required lower-case, password, sign-in mobile optional). */
export function AccountFields({ value, onChange }: { value: AccountInput; onChange: (v: AccountInput) => void }) {
  return (
    <div className="grid gap-3 rounded-lg border p-3">
      <div className="text-sm font-semibold">حساب الدخول</div>
      <div>
        <Label>الإيميل (إجباري)</Label>
        <Input dir="ltr" className="text-right" value={value.email} onChange={(e) => onChange({ ...value, email: e.target.value })}
          placeholder="name@gmail.com" aria-label="الإيميل" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label>كلمة السر</Label>
          <Input type="password" value={value.password} onChange={(e) => onChange({ ...value, password: e.target.value })}
            placeholder="8 حروف فيها حرف ورقم" aria-label="كلمة السر" />
        </div>
        <div>
          <Label>رقم الدخول (اختياري)</Label>
          <Input dir="ltr" inputMode="tel" className="text-right" value={value.phone} onChange={(e) => onChange({ ...value, phone: e.target.value })}
            placeholder="01012345678" aria-label="رقم الدخول" />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">يدخل بالإيميل أو بالرقم + كلمة السر.</p>
    </div>
  );
}

/**
 * «شريك جديد» — company owner only (server: save_partner 0300, partner-account). Four cases (src/lib/partnerWizard.ts).
 * Every new partner is written to the audit log by the server.
 */
export function PartnerWizard({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const [kind, setKind] = useState<WizardCase | null>(null);
  const [name, setName] = useState("");
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [jobTitle, setJobTitle] = useState("");
  const [branchId, setBranchId] = useState("");
  const [role, setRole] = useState<string>("branch_manager");
  const [account, setAccount] = useState<AccountInput>({ email: "", password: "", phone: "" });
  const [startDate, setStartDate] = useState(cairoTodayDay());
  const [notes, setNotes] = useState("");
  const [employees, setEmployees] = useState<{ id: string; name: string }[]>([]);
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const [{ data: emps }, { data: taken }, { data: brs }] = await Promise.all([
        supabase.from("employees").select("id, name").eq("is_active", true).order("name"),
        supabase.from("equity_partners").select("employee_id").not("employee_id", "is", null),
        supabase.from("branches").select("id, name").order("name"),
      ]);
      const used = new Set((taken ?? []).map((t: any) => t.employee_id));
      setEmployees(((emps ?? []) as any[]).filter((e) => !used.has(e.id)));
      setBranches((brs ?? []) as any[]);
    })();
  }, []);

  const save = async () => {
    if (!kind) return;
    const problem = wizardProblem({ kind, name, employee_id: employeeId, job_title: jobTitle, branch_id: branchId, role, account });
    if (problem) return toast.error(problem);
    const acc = accountToSend(account);
    setBusy(true);
    try {
      const base = { ...FORM, start_date: startDate, notes };
      if (kind === "existing_employee") {
        const emp = employees.find((e) => e.id === employeeId);
        const id = await savePartner({ ...base, role_kind: "employee_partner", employee_id: employeeId, name: emp?.name ?? "" });
        toast.success("بقى موظف وشريك — سجّل مساهمته من صفحته");
        onDone(id); onClose();
      } else if (kind === "new_employee") {
        const { data, error } = await supabase.functions.invoke("admin-create-employee", {
          body: {
            name: name.trim(), job_title: jobTitle.trim(), phone: acc.phone, branch_id: branchId, allowed_branch_ids: [branchId],
            role, is_active: true, has_system_access: true, email: acc.email, password: acc.password, base_salary: 0,
            hire_date: startDate,
          },
        });
        const err = await edgeErrorMessage(error, data);
        if (err) throw new Error(String(err));
        const empId = String(data?.employee_id ?? "");
        try {
          const id = await savePartner({ ...base, role_kind: "employee_partner", employee_id: empId, name: name.trim() });
          toast.success("اتعمل الموظف وحسابه وبقى شريك");
          onDone(id); onClose();
        } catch (e: any) {
          throw new Error(`الموظف اتعمل بس الشراكة متسجلتش (${e.message}) — كمّل من «موظف موجود»`);
        }
      } else {
        const id = await savePartner({ ...base, role_kind: "partner", employee_id: null, name: name.trim() });
        if (kind === "with_account") {
          const { data, error } = await supabase.functions.invoke("partner-account", {
            body: { partner_id: id, email: acc.email, password: acc.password, phone: acc.phone },
          });
          const err = await edgeErrorMessage(error, data);
          if (err) {
            toast.error(`الشريك اتضاف بس الحساب ما اتعملش: ${err}`);
            onDone(id); onClose();
            return;
          }
          toast.success("اتضاف الشريك وحسابه — يدخل بالإيميل أو الرقم");
        } else {
          toast.success("اتضاف الشريك — سجّل مساهمته من صفحته");
        }
        onDone(id); onClose();
      }
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent dir="rtl" className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>شريك جديد</DialogTitle>
          <DialogDescription>للمالك بس، وبيتسجل في سجل العمليات. رأس ماله ومرتبه بعد كده من صفحته.</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="الشريك ده إيه">
            {WIZARD_CASES.map((c) => (
              <button key={c.key} type="button" role="radio" aria-checked={kind === c.key} onClick={() => setKind(c.key)}
                className={`rounded-lg border p-3 text-right ${kind === c.key ? "border-primary bg-primary/5" : "hover:bg-muted"}`}>
                <div className="font-semibold text-sm">{c.title}</div>
                <div className="text-xs text-muted-foreground mt-1">{c.hint}</div>
              </button>
            ))}
          </div>

          {kind === "existing_employee" && (
            <div>
              <Label>الموظف</Label>
              <Select value={employeeId ?? ""} onValueChange={setEmployeeId}>
                <SelectTrigger aria-label="الموظف"><SelectValue placeholder={employees.length ? "اختار" : "مفيش موظفين مش شركاء"} /></SelectTrigger>
                <SelectContent>{employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}

          {kind && kind !== "existing_employee" && (
            <div>
              <Label>الاسم</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} aria-label="الاسم" />
            </div>
          )}

          {kind === "new_employee" && (
            <div className="grid grid-cols-3 gap-3">
              <div>
                <Label>الوظيفة</Label>
                <Input value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} aria-label="الوظيفة" />
              </div>
              <div>
                <Label>الفرع</Label>
                <Select value={branchId} onValueChange={setBranchId}>
                  <SelectTrigger aria-label="الفرع"><SelectValue placeholder="اختار" /></SelectTrigger>
                  <SelectContent>{branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div>
                <Label>دوره</Label>
                <Select value={role} onValueChange={setRole}>
                  <SelectTrigger aria-label="دوره"><SelectValue /></SelectTrigger>
                  <SelectContent>{WIZARD_ROLES.map((r) => <SelectItem key={r} value={r}>{ROLE_LABELS[r as AppRole]}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
          )}

          {(kind === "new_employee" || kind === "with_account") && <AccountFields value={account} onChange={setAccount} />}

          {kind && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>بداية الشراكة</Label>
                <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </div>
              <div>
                <Label>ملاحظات</Label>
                <Textarea rows={1} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:justify-start">
          <Button onClick={save} disabled={busy || !kind}>{busy ? "بيتحفظ…" : "ضيف الشريك"}</Button>
          <Button variant="ghost" onClick={onClose}>رجوع</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
