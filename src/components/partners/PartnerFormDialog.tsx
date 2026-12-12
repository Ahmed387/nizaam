import { FieldTitle } from "@/components/forms/Field";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { cairoTodayDay } from "@/lib/cairoDate";
import { partnerFormProblem, savePartner, type PartnerForm } from "@/lib/partners";

const EMPTY: PartnerForm = {
  name: "", role_kind: "partner", employee_id: null, operating_on: false, operating_percent: "",
  salary_mode: "none", salary_amount: "", salary_percent: "", salary_base: "company", salary_branch_id: null, salary_when: "before",
  start_date: cairoTodayDay(), notes: "", accounting_from: "",
};

/**
 * Add a partner, promote an employee, or change a partner's answers (0137).
 *  «شريك بس» — capital only. «موظف وشريك» — he stays an employee: salary fixed (paid with the salaries) or a % of net profit
 *  (company or one branch, before or after the operating shares). «حصة تشغيل» — yes / no, then the % taken first as salary expense.
 */
export function PartnerFormDialog({ initial, onClose, onDone }: { initial?: PartnerForm; onClose: () => void; onDone: (id: string) => void }) {
  const [f, setF] = useState<PartnerForm>(initial ?? EMPTY);
  const [employees, setEmployees] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<PartnerForm>) => setF((x) => ({ ...x, ...p }));
  const editing = !!f.id;

  useEffect(() => {
    supabase.from("employees").select("id, name").eq("is_active", true).order("name").then(({ data }) => setEmployees((data ?? []) as any[]));
  }, []);

  const save = async () => {
    const problem = partnerFormProblem(f);
    if (problem) return toast.error(problem);
    setBusy(true);
    try {
      const id = await savePartner(f);
      toast.success(editing ? "تم حفظ بيانات الشريك" : "تمت إضافة الشريك — سجّل مساهمته من صفحته");
      onDone(id);
      onClose();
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
          <DialogTitle>{editing ? `بيانات الشريك — ${f.name}` : "شريك جديد"}</DialogTitle>
          <DialogDescription>بعد أن تضيفه: رأس ماله من تبويب «رأس المال»، ومرتبه من تبويب «توزيع الأرباح».</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="space-y-2">
            <Label>ما هو؟</Label>
            <RadioGroup value={f.role_kind} onValueChange={(v) => set({ role_kind: v as PartnerForm["role_kind"] })} className="grid grid-cols-2 gap-2">
              <label className={`rounded-lg border p-3 cursor-pointer ${f.role_kind === "partner" ? "border-primary bg-primary/5" : ""}`}>
                <div className="flex items-center gap-2 font-semibold"><RadioGroupItem value="partner" /> شريك فقط</div>
                <div className="text-xs text-muted-foreground mt-1">يضع أموال وياخد نصيبه من الربح</div>
              </label>
              <label className={`rounded-lg border p-3 cursor-pointer ${f.role_kind === "employee_partner" ? "border-primary bg-primary/5" : ""}`}>
                <div className="flex items-center gap-2 font-semibold"><RadioGroupItem value="employee_partner" /> موظف وشريك</div>
                <div className="text-xs text-muted-foreground mt-1">موظف لدينا وبيدخل النظام كشريك أيضاً</div>
              </label>
            </RadioGroup>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldTitle>{f.role_kind === "employee_partner" ? "الموظف" : "موظف لدينا؟ (اختياري)"}</FieldTitle>
              <Select value={f.employee_id ?? "none"} onValueChange={(v) => {
                const e = employees.find((x) => x.id === v);
                set({ employee_id: v === "none" ? null : v, ...(e && !f.name ? { name: e.name } : {}) });
              }}>
                <SelectTrigger><SelectValue placeholder="اختر" /></SelectTrigger>
                <SelectContent>
                  {f.role_kind === "partner" && <SelectItem value="none">غير موظف</SelectItem>}
                  {employees.map((e) => <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <FieldTitle>الاسم</FieldTitle>
              <Input value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder={f.employee_id ? "اسم الموظف" : ""} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldTitle>بداية الشراكة</FieldTitle>
              <Input type="date" value={f.start_date} onChange={(e) => set({ start_date: e.target.value })} />
            </div>
            <div>
              <FieldTitle>يُحاسَب من متى</FieldTitle>
              <Input type="date" value={f.accounting_from ?? ""} min={f.start_date || undefined} onChange={(e) => set({ accounting_from: e.target.value })} aria-label="يُحاسَب من متى" />
              <p className="text-[11px] text-muted-foreground mt-1">أول يوم نصيبه من الربح يُحتسب منه — فارغ = من بداية الشراكة</p>
            </div>
          </div>

          <p className="rounded-lg bg-muted p-3 text-xs text-muted-foreground">
            مرتب الشريك (ثابت / نسبة من الربح / الاتنين) يتم تحديده من تبويب «توزيع الأرباح» ← «حدد مرتبه»، ورأس ماله من تبويب «رأس المال».
          </p>

          <div>
            <FieldTitle>ملاحظات</FieldTitle>
            <Textarea rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
          </div>
        </div>

        <DialogFooter className="gap-2 sm:justify-start">
          <Button onClick={save} disabled={busy}>{editing ? "احفظ" : "ضيف الشريك"}</Button>
          <Button variant="ghost" onClick={onClose}>رجوع</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
