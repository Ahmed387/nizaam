import { FieldTitle } from "@/components/forms/Field";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cairoTodayDay } from "@/lib/cairoDate";
import { edgeErrorMessage } from "@/lib/edgeError";
import { savePartner, type PartnerForm } from "@/lib/partners";
import {
  WIZARD_GROUPS, accountToSend, casesOf, newEmployeeUrl, saveDraft, wizardProblem,
  type AccountInput, type WizardCase, type WizardDraft, type WizardGroup,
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
        <FieldTitle>البريد الإلكتروني (إجباري)</FieldTitle>
        <Input dir="ltr" className="text-right" value={value.email} onChange={(e) => onChange({ ...value, email: e.target.value })}
          placeholder="name@gmail.com" aria-label="البريد الإلكتروني" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <FieldTitle>كلمة السر</FieldTitle>
          <Input type="password" value={value.password} onChange={(e) => onChange({ ...value, password: e.target.value })}
            placeholder="8 حروف فيها حرف ورقم" aria-label="كلمة السر" />
        </div>
        <div>
          <FieldTitle>رقم الدخول (اختياري)</FieldTitle>
          <Input dir="ltr" inputMode="tel" className="text-right" value={value.phone} onChange={(e) => onChange({ ...value, phone: e.target.value })}
            placeholder="01012345678" aria-label="رقم الدخول" />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">يدخل بالبريد الإلكتروني أو بالرقم + كلمة السر.</p>
    </div>
  );
}

/**
 * «شريك جديد» — company owner only (server: save_partner 0300 / 0302, partner-account). The agreed steps
 * (src/lib/partnerWizard.ts): «موظف وشريك» / «شريك بس», then the second choice, then: the name on the partner screen,
 * partnership start, «يتحاسب من إمتى», notes. «موظف وشريك جديد» goes to the employees page to make him and comes back
 * (PartnersList opens this again with `resume`). After an employee-partner is added: «تحديد حصة التشغيل» (salary or %).
 */
export function PartnerWizard({ onClose, onDone, onSetPay, resume }: {
  onClose: () => void; onDone: (id: string) => void;
  /** «تحديد حصة التشغيل» after an employee-partner is added */
  onSetPay?: (id: string) => void;
  /** back from the employees page: the new employee + what was typed before leaving */
  resume?: { employeeId: string; draft: WizardDraft | null };
}) {
  const nav = useNavigate();
  const [group, setGroup] = useState<WizardGroup | null>(resume ? "employee" : null);
  const [kind, setKind] = useState<WizardCase | null>(resume ? "existing_employee" : null);
  const [name, setName] = useState(resume?.draft?.name ?? "");
  const [employeeId, setEmployeeId] = useState<string | null>(resume?.employeeId ?? null);
  const [account, setAccount] = useState<AccountInput>({ email: "", password: "", phone: "" });
  const [startDate, setStartDate] = useState(resume?.draft?.start_date || cairoTodayDay());
  const [accountingFrom, setAccountingFrom] = useState(resume?.draft?.accounting_from ?? "");
  const [notes, setNotes] = useState(resume?.draft?.notes ?? "");
  const [employees, setEmployees] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    (async () => {
      const [{ data: emps }, { data: taken }] = await Promise.all([
        supabase.from("employees").select("id, name").eq("is_active", true).order("name"),
        supabase.from("equity_partners").select("employee_id").not("employee_id", "is", null),
      ]);
      const used = new Set((taken ?? []).map((t: any) => t.employee_id));
      const list = ((emps ?? []) as any[]).filter((e) => !used.has(e.id));
      setEmployees(list);
      // back from the employees page with no name typed: his name is the default
      if (resume && !resume.draft?.name) setName((n) => n || list.find((e) => e.id === resume.employeeId)?.name || "");
    })();
  }, [resume]);

  const pickGroup = (g: WizardGroup) => { setGroup(g); if (!kind || !casesOf(g).some((c) => c.key === kind)) setKind(null); };
  const pickEmployee = (id: string) => {
    const before = employees.find((e) => e.id === employeeId)?.name ?? "";
    setEmployeeId(id);
    // the name on the partner screen starts as his name; a name the owner typed himself stays
    if (!name.trim() || name === before) setName(employees.find((e) => e.id === id)?.name ?? "");
  };

  const save = async () => {
    if (!kind) return;
    const problem = wizardProblem({ kind, name, employee_id: employeeId, start_date: startDate, accounting_from: accountingFrom, account });
    if (problem) return toast.error(problem);
    if (kind === "new_employee") {
      // agreed: make his employee account on the employees page, then come back here to finish
      saveDraft({ name: name.trim(), start_date: startDate, accounting_from: accountingFrom, notes });
      toast.message("اعمله حساب الموظف — وبعد الحفظ ستعود هنا تكمّل الشريك");
      onClose();
      nav(newEmployeeUrl(name));
      return;
    }
    const acc = accountToSend(account);
    const base = { ...FORM, start_date: startDate, accounting_from: accountingFrom, notes, name: name.trim() };
    setBusy(true);
    try {
      if (kind === "existing_employee") {
        const id = await savePartner({ ...base, role_kind: "employee_partner", employee_id: employeeId });
        toast.success("إذن موظف وشريك");
        onDone(id);
        setAdded({ id, name: name.trim() });
        return;
      }
      const id = await savePartner({ ...base, role_kind: "partner", employee_id: null });
      if (kind === "with_account") {
        const { data, error } = await supabase.functions.invoke("partner-account", {
          body: { partner_id: id, email: acc.email, password: acc.password, phone: acc.phone },
        });
        const err = await edgeErrorMessage(error, data);
        if (err) {
          toast.error(`الشريك تمت إضافته فقط الحساب ما لم يتم إنشاؤه: ${err}`);
          onDone(id); onClose();
          return;
        }
        toast.success("تمت إضافة الشريك وحسابه — يدخل بالبريد الإلكتروني أو الرقم");
      } else {
        toast.success("تمت إضافة الشريك — سجّل مساهمته من تبويب «رأس المال»");
      }
      onDone(id); onClose();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  const choice = (on: boolean, title: string, hint: string, click: () => void) => (
    <button type="button" role="radio" aria-checked={on} onClick={click}
      className={`rounded-lg border p-3 text-right ${on ? "border-primary bg-primary/5" : "hover:bg-muted"}`}>
      <div className="font-semibold text-sm">{title}</div>
      <div className="text-xs text-muted-foreground mt-1">{hint}</div>
    </button>
  );

  if (added) {
    return (
      <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
        <DialogContent dir="rtl" className="max-w-md">
          <DialogHeader>
            <DialogTitle>تمت إضافة «{added.name}» موظف وشريك</DialogTitle>
            <DialogDescription>يتبقى تحديد حصة التشغيل الخاصة به: مرتب ثابت أو نسبة من الربح (أو كلاهما). ويمكنك ذلك لاحقاً من تبويب «توزيع الأرباح».</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:justify-start">
            {onSetPay && <Button onClick={() => { onClose(); onSetPay(added.id); }}>تحديد حصة التشغيل</Button>}
            <Button variant="ghost" onClick={onClose}>لاحقاً</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent dir="rtl" className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>شريك جديد</DialogTitle>
          <DialogDescription>للمالك فقط، ويُسجَّل في سجل العمليات. رأس ماله بعد ذلك من تبويب «رأس المال».</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="هذا الشريك ماذا">
            {WIZARD_GROUPS.map((g) => <span key={g.key} className="contents">{choice(group === g.key, g.title, g.hint, () => pickGroup(g.key))}</span>)}
          </div>

          {group && (
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="اختر النوع">
              {casesOf(group).map((c) => <span key={c.key} className="contents">{choice(kind === c.key, c.title, c.hint, () => setKind(c.key))}</span>)}
            </div>
          )}

          {kind === "existing_employee" && (
            <div>
              <FieldTitle>الموظف</FieldTitle>
              <Select value={employeeId ?? ""} onValueChange={pickEmployee}>
                <SelectTrigger aria-label="الموظف"><SelectValue placeholder={employees.length ? "اختر" : "لا يوجد موظفين غير شركاء"} /></SelectTrigger>
                <SelectContent>{employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}

          {kind === "with_account" && <AccountFields value={account} onChange={setAccount} />}

          {kind && (
            <>
              <div>
                <FieldTitle>الاسم الذي يظهر به في شاشة الشريك</FieldTitle>
                <Input value={name} onChange={(e) => setName(e.target.value)} aria-label="الاسم في شاشة الشريك" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <FieldTitle>بداية الشراكة</FieldTitle>
                  <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} aria-label="بداية الشراكة" />
                </div>
                <div>
                  <FieldTitle>يُحاسَب من متى</FieldTitle>
                  <Input type="date" value={accountingFrom} min={startDate || undefined} onChange={(e) => setAccountingFrom(e.target.value)} aria-label="يُحاسَب من متى" />
                  <p className="text-[11px] text-muted-foreground mt-1">أول يوم نصيبه من الربح يُحتسب منه — فارغ = من بداية الشراكة</p>
                </div>
              </div>
              <div>
                <FieldTitle>ملاحظات</FieldTitle>
                <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="ملاحظات" />
              </div>
            </>
          )}
        </div>

        <DialogFooter className="gap-2 sm:justify-start">
          <Button onClick={save} disabled={busy || !kind}>
            {busy ? "يتم حفظ…" : kind === "new_employee" ? "أضف — وأنشئ له حساب موظف" : "أضف"}
          </Button>
          <Button variant="ghost" onClick={onClose}>رجوع</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
