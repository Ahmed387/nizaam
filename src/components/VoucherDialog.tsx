import { fetchSpendable, spendableOf, sharedNote, type SpendMap } from "@/lib/spendable";
import { Field, FieldTitle } from "@/components/forms/Field";
import { EditChangesBox, EditReasonField } from "@/components/forms/EditWindow";
import { fetchBranchOpenShift } from "@/lib/shiftClosingDiff";
import { LockedRecipientInput, useCurrentUserName } from "@/components/LockedRecipient";
import { CancelReasonChips } from "@/components/documents/CancelReasonChips";
import { feeQuestionCheck } from "@/lib/feeQuestion";
import { cairoNowTime, moveTimeProblem } from "@/lib/movementTime";
import { saveDocAnnotations } from "@/lib/docAnnotations";
import { useEffect, useState, useMemo, useRef } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Badge } from "@/components/ui/badge";
import { PaymentMethodPicker, emptyPaymentValue, PaymentMethodValue } from "./PaymentMethodPicker";
import { vesselAmountOf } from "@/lib/paymentFee";
import { BackdateDrawerQuestion } from "./shifts/BackdateDrawerQuestion";
import { BACKDATE_MISSING, backdateAnswer, backdateMissing, isOldDay } from "@/lib/backdateDrawer";
import { validateTransferPayment, PAYMENT_METHOD_LABELS } from "@/lib/paymentMethods";
import { fetchVoucherCategories, isManualVoucherCategory, VoucherCategory, VoucherType, PARTY_TYPE_LABEL, VoucherPartyType, Voucher, categoryPartyRule, partyRuleProblem, partyTypeChoices, categoryEmployeeKind, salaryDuplicateWarning } from "@/lib/vouchers";
import { supabase } from "@/integrations/supabase/client";
import { submitDocumentEdit, submitMessage } from "@/lib/documentEdit";
import { CurrentBalance, useAccountNet } from "@/components/contact/CurrentBalance";
import { netAfter, netText } from "@/lib/netBalance";
import { useAuth } from "@/contexts/AuthContext";
import { formatEGP } from "@/lib/format";
import { toast } from "sonner";
import { tenantStoragePath } from "@/lib/attachmentPath";
import { Loader2, Check, ChevronsUpDown, Paperclip, Upload, X, FileText, Image as ImageIcon, ArrowDownCircle, ArrowUpCircle, Wallet, Receipt, User as UserIcon, StickyNote, CalendarDays, Tag, Pencil } from "lucide-react";
import { cn } from "@/lib/utils";
import { ContactLookup } from "@/components/ContactLookup";
import { useFollowClock } from "@/lib/liveMoment";
import { cairoTodayDay } from "@/lib/cairoDate";
import { useReview } from "@/components/review/ReviewBeforeSave";
import { momentText } from "@/lib/review";

const ATT_BUCKET = "record-attachments";
const ATT_MAX_SIZE = 5 * 1024 * 1024;

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  branchId: string;
  type: VoucherType;
  onSuccess?: () => void;
  /** When provided, dialog runs in edit mode and calls edit_voucher RPC */
  editingVoucher?: Voucher | null;
  /** Pre-select a party (e.g. opened from the contacts table) */
  initialParty?: { type: VoucherPartyType; id: string; name: string } | null;
  /** Autofocus the date input on open (edit from date card) */
  focusDate?: boolean;
}

const FIELD_LABELS_AR: Record<string, string> = {
  amount: "المبلغ",
  voucher_date: "التاريخ",
  category: "التصنيف",
  payment_method: "طريقة الدفع",
  party: "الجهة",
  description: "الوصف",
  reference_number: "رقم المرجع",
  transferred_to: "التحويل إلى",
  fee_amount: "العمولة",
};

interface PartyOption { id: string; name: string; branch?: string | null; }

export function VoucherDialog({ open, onOpenChange, branchId, type, onSuccess, editingVoucher, initialParty, focusDate }: Props) {
  const { user, branches, isOwner, isAdmin, canInBranch } = useAuth();
  // 0328: the hour of a new voucher (owner / manager) — empty: today = the moment of saving, an old day = its end
  const [voucherTime, setVoucherTime] = useState("");
  // owner 2026-12-11: date and hour open on NOW and follow the clock until changed; the hour is sent only when typed
  const [dayTouched, setDayTouched] = useState(false);
  const [timeTouched, setTimeTouched] = useState(false);
  // 0330: the hour — owner / manager, or «تحديد ساعة السند أو التحويل» opened by the owner in this branch
  const canTime = isOwner || isAdmin || canInBranch("doc_time.create", branchId);
  const isEdit = !!editingVoucher;
  useFollowClock(!open || isEdit || (dayTouched && timeTouched), (day, time) => {
    if (!dayTouched) setForm((f) => (f.voucher_date === day ? f : { ...f, voucher_date: day }));
    if (!timeTouched) setVoucherTime(time);
  });
  const [cats, setCats] = useState<VoucherCategory[]>([]);
  const [busy, setBusy] = useState(false);
  const [recipient, setRecipient] = useState("");
  const __me = useCurrentUserName();
  useEffect(() => { if (!editRef.current && __me && recipient !== __me) setRecipient(__me); }, [__me, recipient]);
  const [editReason, setEditReason] = useState("");
  const [wallets, setWallets] = useState<SpendMap | null>(null);
  const [form, setForm] = useState({
    category_id: "",
    amount: "",
    party_type: "" as "" | VoucherPartyType,
    party_id: "" as string,
    party_name: "",
    description: "",
    voucher_date: cairoTodayDay(),
  });
  const [pm, setPm] = useState<PaymentMethodValue>(emptyPaymentValue());
  const [partyOptions, setPartyOptions] = useState<PartyOption[]>([]);
  const [partyOpen, setPartyOpen] = useState(false);
  const [partyBalance, setPartyBalance] = useState<{ label: string; amount: number; tone: "good" | "bad" | "neutral" } | null>(null);
  const [attachFiles, setAttachFiles] = useState<File[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // the party the dialog opened with (a new voucher's preset, or the voucher being edited): kept until the form shows its type
  const pendingPartyRef = useRef<{ id: string; name: string; type: string } | null>(null);

  const branchName = branches.find((b) => b.id === branchId)?.name ?? "الفرع";

  // رصيد خزنة الفرع (المصدر) — مهم في سند الصرف عشان اليوزر يعرف بيصرف من فين وقد إيه المتاح
  useEffect(() => {
    if (!open || type !== "payment" || !branchId) { setWallets(null); return; }
    (async () => {
      // 0363: a shared wallet is one balance for every branch — the server checks the same number
      try { setWallets(await fetchSpendable(branchId)); } catch { setWallets(null); }
    })();
  }, [open, type, branchId]);

  const availableForMethod = spendableOf(wallets, pm.method);


  // عزل حالة النموذج: التهيئة تحصل مرة واحدة عند فتح النافذة فقط،
  // وأي تحديث خلفي (realtime / refetch) يعيد رسم الأب مش هيمسح اللي المستخدم كتبه.
  const editingId = editingVoucher?.id ?? null;
  const initialPartyId = initialParty?.id ?? null;
  const editRef = useRef(editingVoucher);
  editRef.current = editingVoucher;
  const initialPartyRefStable = useRef(initialParty);
  initialPartyRefStable.current = initialParty;

  useEffect(() => {
    if (!open) return;
    const ev = editRef.current;
    // owner 2026-12-05 «اي خانة اتكتب فيها حاجة تكون زي ما اتعملت»: the saved category shows even when it was stopped since
    fetchVoucherCategories(type, true).then(async (list) => {
      const own = ev?.category_id;
      if (own && !list.some((c) => c.id === own)) {
        const { data } = await supabase.from("voucher_categories" as any).select("*").eq("id", own).maybeSingle();
        if (data) list = [...list, data as any];
      }
      setCats(list);
    }).catch((e) => toast.error(e.message));
    const ip = initialPartyRefStable.current;
    if (ev) {
      // owner 2026-12-03: «تعديل» opened with «أخرى» and an empty name — the party-type effect cleared the loaded party
      pendingPartyRef.current = ev.party_id || ev.party_name ? { id: ev.party_id ?? "", name: ev.party_name ?? "", type: (ev.party_type ?? "") as string } : null;
      setForm({
        category_id: ev.category_id,
        // 0394: the box holds what moved in the vessel; the voucher keeps the amount booked on the party
        amount: String(vesselAmountOf(Number(ev.amount ?? 0), Number(ev.fee_amount ?? 0), ev.type === "receipt" ? "in" : "out",
                                      (ev as any).fee_on_customer ? "other" : "us") || ""),
        party_type: (ev.party_type ?? "") as any,
        party_id: ev.party_id ?? "",
        party_name: ev.party_name ?? "",
        description: ev.description ?? "",
        voucher_date: ev.voucher_date,
      });
      setRecipient((ev as any).recipient_name ?? "");
      const initPm = emptyPaymentValue(ev.payment_method as any);
      initPm.reference_number = ev.reference_number ?? undefined;
      initPm.transfer_to_account = ev.transferred_to ?? undefined;
      initPm.transfer_from_account = (ev as any).transferred_from ?? undefined;
      initPm.fee_amount = Number(ev.fee_amount ?? 0);
      if (initPm.fee_amount > 0) {
        initPm.fee_mode = (ev as any).fee_on_customer ? "other_fixed" : "fixed"; initPm.fee_value = String(initPm.fee_amount);
      }
      setPm(initPm);
      setVoucherTime("");
      // the till row keeps the hour and the account numbers the voucher was saved with
      if ((ev as any).treasury_id) {
        supabase.from("treasury").select("transaction_time, transfer_to_account, transfer_from_account, reference_number")
          .eq("id", (ev as any).treasury_id).maybeSingle().then(({ data }) => {
            const t = data as any;
            if (!t) return;
            if (t.transaction_time) setVoucherTime(String(t.transaction_time).slice(0, 5));
            setPm((p) => ({ ...p,
              transfer_to_account: p.transfer_to_account || t.transfer_to_account || undefined,
              transfer_from_account: p.transfer_from_account || t.transfer_from_account || undefined,
              reference_number: p.reference_number || t.reference_number || undefined }));
          });
      }
    } else {
      pendingPartyRef.current = ip ? { id: ip.id, name: ip.name, type: ip.type } : null;
      setForm({
        category_id: "",
        amount: "",
        party_type: (ip?.type ?? "") as any,
        party_id: ip?.id ?? "",
        party_name: ip?.name ?? "",
        description: "",
        voucher_date: cairoTodayDay(),
      });
      setVoucherTime(cairoNowTime());
      setDayTouched(false); setTimeTouched(false);
      setPm(emptyPaymentValue());
    }
    setPartyOptions([]);
    setPartyBalance(null);
    setAttachFiles([]);
    setEditReason("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, type, editingId, initialPartyId]);


  // Reserved categories (sales / returns / branch transfers) are hidden from the manual dialog
  const grouped = useMemo(() => {
    const visible = cats.filter((c) => isManualVoucherCategory(c) || c.id === form.category_id);
    const roots = visible.filter((c) => !c.parent_id);
    return roots.map((r) => ({ root: r, children: visible.filter((c) => c.parent_id === r.id) }));
  }, [cats, form.category_id]);

  // 0293: the category decides who the voucher is for (customer / supplier / active employee) — the type is locked
  const partyRule = useMemo(() => categoryPartyRule(form.category_id, cats), [form.category_id, cats]);
  const categoryName = cats.find((c) => c.id === form.category_id)?.name ?? "";
  useEffect(() => {
    if (!open || !partyRule || form.party_type === partyRule) return;
    setForm((f) => ({ ...f, party_type: partyRule, party_id: "", party_name: "" }));
  }, [partyRule, open]);

  // 0294: a salary voucher for a month the payroll already paid → a warning the person must confirm
  const [salaryWarn, setSalaryWarn] = useState<string | null>(null);
  const [salaryOk, setSalaryOk] = useState(false);
  const isSalaryVoucher = !isEdit && type === "payment" && categoryEmployeeKind(form.category_id, cats) === "salary";
  useEffect(() => {
    setSalaryWarn(null); setSalaryOk(false);
    if (!open || !isSalaryVoucher || form.party_type !== "employee" || !form.party_id || !form.voucher_date) return;
    const month = form.voucher_date.slice(0, 7);
    let live = true;
    (supabase.from("salaries") as any).select("net_salary").eq("employee_id", form.party_id).eq("month", month).eq("status", "active")
      .then(({ data }: any) => { if (live) setSalaryWarn(salaryDuplicateWarning(form.party_name, month, data ?? [])); });
    return () => { live = false; };
  }, [open, isSalaryVoucher, form.party_type, form.party_id, form.party_name, form.voucher_date]);

  // Load party options when party_type changes
  useEffect(() => {
    if (!open) return;
    const held = pendingPartyRef.current;
    if (held && held.type !== form.party_type) return;   // the loaded party's type has not reached the form yet
    if (!held) {
      setForm((f) => ({ ...f, party_id: "", party_name: "" }));
      setPartyBalance(null);
    }
    if (!form.party_type || form.party_type === "other") { pendingPartyRef.current = null; setPartyOptions([]); return; }
    (async () => {
      if (form.party_type === "supplier" || form.party_type === "customer") {
        // Contacts are searched server-side by ContactLookup (branch/activity eligibility).
        setPartyOptions([]);
        const pending = pendingPartyRef.current;
        if (pending) {
          pendingPartyRef.current = null;
          setForm((f) => ({ ...f, party_id: pending.id, party_name: pending.name }));
        }
      } else if (form.party_type === "partner") {
        // 0319: the active partners — any employee who may write a payment voucher sees their names
        const { data, error } = await (supabase.rpc as any)("voucher_partner_options");
        if (error) { toast.error(error.message); return; }
        setPartyOptions(((data ?? []) as any[]).map((r) => ({ id: r.id, name: r.name, branch: null })));
        const pending = pendingPartyRef.current;
        pendingPartyRef.current = null;
        if (pending) setForm((f) => ({ ...f, party_id: pending.id, party_name: pending.name }));
      } else if (form.party_type === "employee") {
        pendingPartyRef.current = null;
        // 0293: active employees only — this branch's first, then the others with their branch name
        const { data, error } = await supabase
          .from("employees")
          .select("id, name, branch_id")
          .eq("is_active", true)
          .order("name");
        if (error) { toast.error(error.message); return; }
        const rows = ((data ?? []) as any[]).map((r) => ({ id: r.id, name: r.name,
          branch: r.branch_id === branchId ? null : (branches.find((b) => b.id === r.branch_id)?.name ?? null) }));
        rows.sort((a, b) => Number(!!a.branch) - Number(!!b.branch) || a.name.localeCompare(b.name, "ar"));
        setPartyOptions(rows);
      }
    })();
  }, [form.party_type, open, branchId]);

  // Compute balance when party selected
  useEffect(() => {
    if (!form.party_id || !form.party_type) { setPartyBalance(null); return; }
    (async () => {
      try {
        if (form.party_type === "employee") {
          const { data } = await supabase.from("advances" as any).select("remaining").eq("employee_id", form.party_id);
          const total = ((data ?? []) as any[]).reduce((s, r) => s + Number(r.remaining || 0), 0);
          setPartyBalance({ label: "سلف مستحقة على الموظف", amount: total, tone: total > 0 ? "bad" : "neutral" });
        } else {
          setPartyBalance(null);   // a customer / supplier shows its ONE net balance below (useAccountNet)
        }
      } catch {
        setPartyBalance(null);
      }
    })();
  }, [form.party_id, form.party_type]);


  // owner PDF 2.1: the account's current balance and «الرصيد بعد السند» (an edit already counts this voucher: no «بعد»)
  const contactParty = form.party_type === "customer" || form.party_type === "supplier" ? form.party_id : null;
  const accountNet = useAccountNet(open ? contactParty : null, branchId);
  const review = useReview(branchId);
  // the open shift's drawer, for «ما سيتم تنفيذه» (owner 2026-12-12 «درج النقدية هيحصل كذا»)
  const [shiftNow, setShiftNow] = useState<{ name: string | null; expected: number | null } | null>(null);
  useEffect(() => {
    if (!open || !branchId) { setShiftNow(null); return; }
    fetchBranchOpenShift(branchId).then((s) => setShiftNow(s ? { name: s.cashier_name, expected: s.expected } : null)).catch(() => setShiftNow(null));
  }, [open, branchId]);

  const formatDiffValue = (v: any) => {
    if (v === null || v === undefined || v === "") return "—";
    if (typeof v === "number") return formatEGP(v);
    return String(v);
  };

  // «قبل ← بعد» of an edit — shown live in the window and sent with the request (0141)
  const editChanges: string[] = (() => {
    const ev: any = editingVoucher;
    if (!ev) return [];
    const catName = (id: string) => (cats as any[]).find((c) => c.id === id)?.name ?? "";
    const before: [string, unknown, unknown][] = [
      ["التصنيف", catName(ev.category_id), catName(form.category_id)],
      ["المبلغ", Number(ev.amount), pm.party_amount ?? (Number(form.amount) || 0)], ["التاريخ", ev.voucher_date, form.voucher_date],
      ["الوعاء", PAYMENT_METHOD_LABELS[ev.payment_method] ?? ev.payment_method, PAYMENT_METHOD_LABELS[pm.method] ?? pm.method],
      ["البيان", ev.description ?? "", form.description.trim()],
      ["الطرف", ev.party_name ?? "", form.party_name.trim()],
    ];
    return before.filter(([, a, b]) => String(a ?? "") !== String(b ?? "")).map(([k, a, b]) => `${k}: ${a || "—"} ← ${b || "—"}`);
  })();

  const submit = async () => {
    const amt = Number(form.amount);
    if (!form.category_id) return toast.error("اختر التصنيف");
    if (!amt || amt <= 0) return toast.error("أدخل مبلغ صحيح");
    const vErr = validateTransferPayment(pm);
    if (!isEdit && type === "payment" && availableForMethod !== null && amt > availableForMethod) {
      return toast.error("الأموال التي في الخزينة غير كافية", {
        description: `تصرف من خزينة ${branchName} — وعاء ${PAYMENT_METHOD_LABELS[pm.method] ?? pm.method}${sharedNote(wallets, pm.method)} فيه ${formatEGP(availableForMethod)} فقط، والمطلوب ${formatEGP(amt)}.`,
        duration: 8000,
      });
    }

    if (vErr) return toast.error(vErr);
    const feeQ = feeQuestionCheck([{ method: pm.method, mode: pm.fee_mode, amount: amt }]);
    if (feeQ) return toast.error(feeQ);
    const ruleErr = partyRuleProblem(partyRule, categoryName, form.party_type, form.party_id);
    if (ruleErr) return toast.error(ruleErr);
    if (type === "receipt" && form.party_type === "supplier" && partyRule !== "supplier") {
      return toast.error("لا يمكن سند قبض من مورد", {
        description: "سند القبض من مورد على تصنيف «مقبوضات من موردين» فقط. أموال جاية من فرع آخر → «التحويلات بين الفروع». بضاعة عادت للمورد → «مرتجع شراء».",
        duration: 8000,
      });
    }
    if (salaryWarn && !salaryOk) return toast.error("هذا المرتب تم صرفه من قبل", { description: "علّم «متأكد» تحت اسم الموظف لو هذا السند غير نفس المرتب." });
    if (isEdit && !editReason.trim()) return toast.error("سبب التعديل مطلوب");
    if (!isEdit && backdateMissing()) return toast.error(BACKDATE_MISSING);   // 0381 «دخلت الدرج الآن؟»
    const bdNo = !isEdit && pm.method === "cash" && isOldDay(form.voucher_date, cairoTodayDay()) && backdateAnswer() === false;
    // owner 2026-12-11: «راجع قبل التنفيذ» — everything typed, then the balances before ← after
    const fee = Number(pm.fee_amount || 0);
    const party = pm.party_amount ?? amt;   // 0394: amt = what moved in the vessel
    const files = [...attachFiles, ...(pm.method !== "cash" ? pm.proof_files ?? [] : [])];
    const vesselName = PAYMENT_METHOD_LABELS[pm.method] ?? pm.method;
    const ok = await review({
      title: `${isEdit ? "تعديل " : ""}${type === "receipt" ? "سند قبض" : "سند صرف"}${isEdit && (editingVoucher as any)?.voucher_number ? ` ${(editingVoucher as any).voucher_number}` : ""}`,
      rows: [
        { label: "التاريخ والوقت", value: momentText(form.voucher_date, isEdit ? "" : (canTime && timeTouched ? voucherTime : cairoNowTime()), cairoTodayDay()), testId: "review-moment" },
        { label: "الفرع", value: branchName },
        { label: type === "receipt" ? "المستلم (الكاشير)" : "الصارف (الكاشير)", value: recipient || __me },
        { label: "طريقة الدفع", value: `${vesselName}${pm.reference_number ? ` — رقم العملية ${pm.reference_number}` : ""}${pm.transfer_to_account ? ` — إلى ${pm.transfer_to_account}` : ""}${pm.transfer_from_account ? ` — من ${pm.transfer_from_account}` : ""}` },
        fee > 0 && { label: "العمولة", value: `${formatEGP(fee)} — ${pm.fee_on_customer ? "على الطرف الآخر (إيراد)" : "علينا (مصروف)"}` },
        fee > 0 && { label: "يتسجل على الطرف", value: formatEGP(party) },
        { label: type === "receipt" ? "المدفوع منه" : "المستلم", value: form.party_name.trim() ? `${form.party_name.trim()}${form.party_type ? ` (${PARTY_TYPE_LABEL[form.party_type as VoucherPartyType] ?? ""})` : ""}` : "" },
        { label: "التصنيف", value: categoryName },
        { label: "البيان", value: form.description.trim() },
        files.length > 0 && { label: "المرفقات", value: files.map((f) => f.name).join("، ") },
        isEdit && { label: "سبب التعديل", value: editReason.trim() },
      ],
      amount: amt, day: form.voucher_date,
      effects: [
        !isEdit && availableForMethod !== null && type === "payment" && { label: `${vesselName} في خزينة ${branchName}`, before: availableForMethod, after: Math.round((availableForMethod - amt) * 100) / 100 },
        !isEdit && !bdNo && pm.method === "cash" && shiftNow?.expected != null && { label: `درج وردية ${shiftNow.name ?? "الكاشير"}`, before: shiftNow.expected, after: Math.round((shiftNow.expected + (type === "receipt" ? amt : -(amt + fee))) * 100) / 100 },
        !isEdit && !bdNo && pm.method === "cash" && shiftNow && shiftNow.expected == null && { label: `درج وردية ${shiftNow.name ?? "الكاشير"}`, after: type === "receipt" ? `+${formatEGP(amt)}` : `−${formatEGP(amt + fee)}` },
        !isEdit && accountNet && contactParty && { label: `حساب ${form.party_name.trim()}`, before: netText(accountNet.net), after: netText(netAfter(accountNet.net, type === "receipt" ? "receipt" : "payment", party)) },
      ].filter(Boolean) as any,
      note: isEdit && !isOwner ? "التعديل يُرسل للمالك للموافقة قبل أن يُنفَّذ." : undefined,
    });
    if (!ok) return;
    setBusy(true);
    try {
      let voucherId: string | null = null;

      if (isEdit && editingVoucher) {
        // 0141: the owner's edit runs now; anybody else's goes to the owner as «طلب موافقة» with «قبل ← بعد»
        const ev: any = editingVoucher;
        const diff = editChanges;
        const label = `سند ${ev.voucher_number ?? ""}`.trim();
        const sub = await submitDocumentEdit({
          entity: "voucher", entityId: ev.id, label, reason: editReason.trim(),
          payload: { rpc: "edit_voucher", diff, args: {
            p_voucher_id: ev.id, p_category_id: form.category_id, p_amount: party, p_payment_method: pm.method,
            p_voucher_date: form.voucher_date, p_party_type: form.party_type || null, p_party_id: form.party_id || null,
            p_party_name: form.party_name.trim() || null, p_description: form.description.trim() || null,
            p_reference_number: pm.reference_number ?? null, p_transferred_to: pm.transfer_to_account ?? null,
            p_transferred_from: pm.transfer_from_account ?? null, p_fee_amount: pm.fee_amount ?? 0,
            p_fee_on_customer: !!pm.fee_on_customer, p_edit_reason: editReason.trim() } },
        });
        if (sub.mode === "requested") {
          toast.success(submitMessage(sub, label));
          onOpenChange(false);
          return;
        }
        const res = sub.result;
        const result = res as any;
        voucherId = result?.new_voucher_id ?? null;
        const changes = (result?.changes ?? {}) as Record<string, { old: any; new: any }>;
        const changeCount = Object.keys(changes).length;
        const lines = Object.entries(changes).map(
          ([k, v]) => `• ${FIELD_LABELS_AR[k] ?? k}: ${formatDiffValue(v.old)} ← ${formatDiffValue(v.new)}`
        );
        toast.success(
          `تم تعديل السند (${changeCount} حقل)`,
          { description: lines.join("\n"), duration: 8000 }
        );
      } else {
        const typedTime = canTime && timeTouched ? voucherTime : "";
        const tp = moveTimeProblem(form.voucher_date, typedTime, cairoTodayDay(), cairoNowTime());
        if (tp) throw new Error(tp);
        const { data: newId, error } = await supabase.rpc((typedTime ? "create_manual_voucher_at" : "create_manual_voucher") as any, {
          ...(typedTime ? { p_time: typedTime } : {}),
          p_branch_id: branchId,
          p_type: type,
          p_category_id: form.category_id,
          p_amount: party,
          p_payment_method: pm.method,
          p_reference_number: pm.reference_number ?? null,
          p_transferred_to: pm.transfer_to_account ?? null,
          p_transferred_from: pm.transfer_from_account ?? null,
          p_fee_amount: pm.fee_amount ?? 0,
          p_fee_on_customer: !!pm.fee_on_customer,
          p_party_type: form.party_type || null,
          p_party_id: form.party_id || null,
          p_party_name: form.party_name.trim() || null,
          p_description: form.description.trim() || null,
          p_voucher_date: form.voucher_date,
        });
        if (error) throw error;
        voucherId = newId as unknown as string | null;
        toast.success(type === "receipt" ? "تم حفظ سند القبض" : "تم حفظ سند الصرف");
      }

      // Upload any pending attachments (create + edit both support adding new attachments)
      if (voucherId && (recipient.trim() || (isEdit && (editingVoucher as any)?.recipient_name))) {
        try { await saveDocAnnotations("voucher", voucherId, recipient, form.description); }
        catch (e: any) { toast.error("تعذر حفظ المستلم: " + (e?.message ?? "")); }
      }
      const allFiles = [...attachFiles, ...(pm.method !== "cash" ? pm.proof_files ?? [] : [])];
      if (voucherId && allFiles.length > 0) {
        const { compressImage } = await import("@/lib/compressImage");
        let okCount = 0;
        for (const file of allFiles) {
          try {
            const originalSize = file.size;
            const working = file.type.startsWith("image/") ? await compressImage(file) : file;
            if (working.size > 5 * 1024 * 1024) {
              toast.error(`${file.name}: الحجم كبير حتى بعد الضغط`);
              continue;
            }
            const safeName = working.name.replace(/[^\w.\-]/g, "_");
            const path = await tenantStoragePath(`voucher/${voucherId}/${Date.now()}_${safeName}`);
            const { error: upErr } = await supabase.storage.from(ATT_BUCKET).upload(path, working, { contentType: working.type });
            if (upErr) throw upErr;
            const { error: insErr } = await supabase.from("attachments" as any).insert({
              record_type: "voucher",
              record_id: voucherId,
              file_path: path,
              file_name: file.name,
              file_type: working.type,
              file_size: working.size,
              original_size: originalSize,
              uploaded_by: user?.id,
            });
            if (insErr) {
              await supabase.storage.from(ATT_BUCKET).remove([path]);
              throw insErr;
            }
            okCount++;
          } catch (e: any) {
            toast.error(`فشل رفع ${file.name}: ${e.message ?? ""}`);
          }
        }
        if (okCount > 0) toast.success(`تم رفع ${okCount} مرفق`);
      }

      onOpenChange(false);
      onSuccess?.();
    } catch (e: any) {
      toast.error(e.message ?? (isEdit ? "فشل التعديل" : "فشل الحفظ"));
    } finally {
      setBusy(false);
    }
  };


  const selectedParty = partyOptions.find((p) => p.id === form.party_id);

  const isReceipt = type === "receipt";
  const accentClass = isReceipt ? "text-success" : "text-destructive";
  const accentBg = isReceipt ? "bg-success/10 border-success/30" : "bg-destructive/10 border-destructive/30";
  const HeaderIcon = isReceipt ? ArrowDownCircle : ArrowUpCircle;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[92vh] p-0 flex flex-col overflow-hidden">
        {/* Header banner */}
        <div className={cn("px-6 py-4 border-b shrink-0 flex items-center gap-3", accentBg)}>
          <div className={cn("w-11 h-11 rounded-full bg-background flex items-center justify-center shadow-sm", accentClass)}>
            <HeaderIcon className="w-6 h-6" />
          </div>
          <div className="flex-1">
            <DialogHeader className="space-y-0.5">
              <DialogTitle className="text-lg font-bold flex items-center gap-2">
                {isEdit && <Pencil className="w-4 h-4" />}
                {isEdit
                  ? (isReceipt ? `تعديل سند قبض ${editingVoucher?.voucher_number ?? ""}` : `تعديل سند صرف ${editingVoucher?.voucher_number ?? ""}`)
                  : (isReceipt ? "سند قبض جديد" : "سند صرف جديد")}
              </DialogTitle>
              <p className="text-xs text-muted-foreground">
                {isEdit
                  ? "سيتم إلغاء السند الأصلي وإصدار سند جديد بالبيانات المعدلة (يتم عكس الأثر المحاسبي تلقائياً)"
                  : (isReceipt ? "تسجيل مبلغ مستلم في خزينة الفرع" : "تسجيل مبلغ مصروف من خزينة الفرع")}
              </p>
            </DialogHeader>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-5 space-y-5">
          {/* 1. Classification + Amount + Date */}
          <section className="rounded-lg border bg-card p-4 space-y-4">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Tag className="w-4 h-4 text-primary" /> بيانات السند الأساسية
            </h3>
            <Field label="التصنيف" required testId="voucher-category">
              <Select value={form.category_id} onValueChange={(v) => setForm({ ...form, category_id: v })}>
                <SelectTrigger className="h-10"><SelectValue placeholder="اختر التصنيف المناسب" /></SelectTrigger>
                <SelectContent>
                  {grouped.map(({ root, children }) => (
                    <div key={root.id}>
                      {children.length > 0 ? (
                        <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">{root.name}</div>
                      ) : (
                        <SelectItem value={root.id}>{root.name}{(root as any).is_active === false ? " (موقوف)" : ""}</SelectItem>
                      )}
                      {children.map((c) => (
                        <SelectItem key={c.id} value={c.id}>— {c.name}{(c as any).is_active === false ? " (موقوف)" : ""}</SelectItem>
                      ))}
                    </div>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="المبلغ (ج.م)" required testId="voucher-amount">
                <Input
                  type="number" min={0} step="0.01" value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  className={cn("h-10 text-base font-bold tabular-nums", accentClass)}
                  placeholder="0.00"
                />
              </Field>
              <div className="min-w-0">
                <div className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                  <FieldTitle>تاريخ السند</FieldTitle>
                  <Input type="date" autoFocus={focusDate} value={form.voucher_date} max={cairoTodayDay()}
                    onChange={(e) => { setDayTouched(true); setForm({ ...form, voucher_date: e.target.value }); }} className="h-10 w-full" data-testid="voucher-day" />
                  </div>
                  <div className="w-32 shrink-0">
                  <FieldTitle>الوقت</FieldTitle>
                  <Input type="time" value={voucherTime} onChange={(e) => { setTimeTouched(true); setVoucherTime(e.target.value); }} className="h-10 w-full"
                    disabled={isEdit || !canTime} aria-label="الساعة" data-testid="voucher-time"
                    title={isEdit ? "ساعة السند" : !canTime ? "تُسجَّل بساعة الحفظ" : timeTouched ? "الساعة التي كتبتها" : "الساعة الآن — تتغير مع الوقت حتى تكتب غيرها"} />
                  </div>
                </div>
                {!isEdit && (
                  <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground" data-testid="voucher-moment-note">
                    <span>{dayTouched || timeTouched ? "التاريخ والوقت كما كتبتهما" : "التاريخ والوقت الآن — يتغيّران مع الساعة حتى تغيّرهما"}</span>
                    {(dayTouched || timeTouched) && (
                      <button type="button" className="text-primary hover:underline" data-testid="voucher-moment-now"
                        onClick={() => { setDayTouched(false); setTimeTouched(false); setForm((f) => ({ ...f, voucher_date: cairoTodayDay() })); setVoucherTime(cairoNowTime()); }}>الآن</button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* 2. Payment method */}
          <section className="rounded-lg border bg-card p-4 space-y-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Receipt className="w-4 h-4 text-primary" /> طريقة الدفع
            </h3>
            {type === "payment" && !isEdit && (
              <div className="rounded-lg border-r-4 border-primary bg-primary/5 p-3 text-sm leading-7">
                تصرف من <b>خزينة {branchName}</b> — وعاء <b>{PAYMENT_METHOD_LABELS[pm.method] ?? pm.method}</b>{sharedNote(wallets, pm.method)} المتاح فيه:{" "}
                <b className="tabular-nums">{availableForMethod === null ? "..." : formatEGP(availableForMethod)}</b>
                {availableForMethod !== null && Number(form.amount) + Number(pm.fee_amount || 0) > availableForMethod && (
                  <div className="text-xs text-destructive font-semibold mt-1">
                    المبلغ أكبر من المتاح في هذا الوعاء — قلّل المبلغ أو غيّر طريقة الدفع.
                  </div>
                )}
              </div>
            )}
            <PaymentMethodPicker amount={Number(form.amount) || 0} value={pm} onChange={setPm} showTransferFrom direction={type === "receipt" ? "in" : "out"} branchId={branchId} otherFee />
            {!isEdit && <BackdateDrawerQuestion branchId={branchId} date={form.voucher_date} direction={type === "receipt" ? "in" : "out"} cashAmount={pm.method === "cash" ? Number(form.amount) || 0 : 0} />}

          </section>

          {/* 3. Party */}
          <section className="rounded-lg border bg-card p-4 space-y-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <UserIcon className="w-4 h-4 text-primary" />
              {isReceipt ? "الجهة المُستلَم منها" : "الجهة المصروف إليها"}
              {partyRule
                ? <span className="text-xs font-semibold text-destructive" data-testid="party-required">* إجباري مع هذا التصنيف</span>
                : <span className="text-xs font-normal text-muted-foreground">(اختياري)</span>}
            </h3>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label={isReceipt ? "نوع الحساب" : "نوع الجهة"} required={!!partyRule}>
                <Select value={form.party_type} onValueChange={(v) => setForm({ ...form, party_type: v as any })} disabled={!!partyRule}>
                  <SelectTrigger className="h-10" data-testid="party-type"><SelectValue placeholder={isReceipt ? "اختر نوع الحساب" : "اختر النوع"} /></SelectTrigger>
                  <SelectContent>
                    {/* a receipt can't come from a supplier: branch money is a till transfer, supplier money back is a purchase return (DB enforces it too — migration 0070) */}
                    {partyTypeChoices(partyRule, isReceipt).map((k) => (
                      <SelectItem key={k} value={k}>{PARTY_TYPE_LABEL[k]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label={form.party_type && form.party_type !== "other" ? (isReceipt ? "اختر الحساب" : "اختر الجهة") : (isReceipt ? "اسم الحساب" : "اسم الجهة")} required={!!partyRule}>
                {form.party_type === "customer" || form.party_type === "supplier" ? (
                  <ContactLookup
                    triggerClassName="h-10"
                    branchId={branchId}
                    kind={form.party_type}
                    value={form.party_id}
                    onChange={(id, c) => setForm((f) => ({ ...f, party_id: id, party_name: c?.name ?? "" }))}
                    placeholder="اختر..."
                  />
                ) : form.party_type && form.party_type !== "other" ? (
                  <Popover open={partyOpen} onOpenChange={setPartyOpen}>
                    <PopoverTrigger asChild>
                      <Button variant="outline" role="combobox" className="w-full justify-between font-normal h-10" data-testid="party-pick">
                        {selectedParty?.name ?? (form.party_name || (form.party_type === "employee" ? "اختر الموظف..." : form.party_type === "partner" ? "اختر الشريك..." : "اختر..."))}
                        <ChevronsUpDown className="ms-2 h-4 w-4 opacity-50" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="p-0 w-[--radix-popover-trigger-width]" align="start">
                      <Command>
                        <CommandInput placeholder="بحث..." />
                        <CommandList>
                          <CommandEmpty>لا توجد نتائج</CommandEmpty>
                          <CommandGroup>
                            {partyOptions.map((p) => (
                              <CommandItem key={p.id} value={`${p.name} ${p.branch ?? ""}`} data-testid={`party-opt-${p.id}`} onSelect={() => {
                                setForm((f) => ({ ...f, party_id: p.id, party_name: p.name }));
                                setPartyOpen(false);
                              }}>
                                <Check className={cn("me-2 h-4 w-4", form.party_id === p.id ? "opacity-100" : "opacity-0")} />
                                {p.name}
                                {p.branch && <span className="ms-auto text-xs text-muted-foreground">{p.branch}</span>}
                              </CommandItem>
                            ))}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                ) : (
                  <Input value={form.party_name} onChange={(e) => setForm({ ...form, party_name: e.target.value })}
                    placeholder={isReceipt ? "استُلم من..." : "صُرف إلى..."} className="h-10" />
                )}
              </Field>
            </div>

            {partyRule === "partner" && (
              <p className="rounded-md border border-primary/30 bg-primary/5 p-3 text-sm leading-6" data-testid="partner-advance-note">
                المبلغ يُسجَّل <b>سلفة على الشريك</b>، ويظهر في كارت «السلف» عنده، ويُخصم من نصيبه في توزيع الأرباح القادم. إلغاء السند يلغي السلفة.
              </p>
            )}

            {salaryWarn && (
              <label className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm leading-6" data-testid="salary-dup">
                <input type="checkbox" className="mt-1.5" checked={salaryOk} onChange={(e) => setSalaryOk(e.target.checked)} data-testid="salary-dup-ok" />
                <span><b className="text-warning">تنبيه: </b>{salaryWarn}<br />متأكد — هذا السند شيء أخرى غير المرتب (حافز / فرق / مكافأة).</span>
              </label>
            )}

            {accountNet && contactParty && (
              <CurrentBalance net={accountNet.net} scope={accountNet.scope}
                after={!isEdit && Number(form.amount) > 0 ? netAfter(accountNet.net, type === "receipt" ? "receipt" : "payment", form.amount) : null} />
            )}
            {partyBalance && (
              <div className={cn(
                "rounded-md border p-3 flex items-center justify-between text-sm",
                partyBalance.tone === "bad" ? "bg-destructive/10 border-destructive/30" :
                partyBalance.tone === "good" ? "bg-success/10 border-success/30" :
                "bg-muted/40"
              )}>
                <span className="font-medium">{partyBalance.label}</span>
                <span className={cn(
                  "font-bold tabular-nums",
                  partyBalance.tone === "bad" ? "text-destructive" :
                  partyBalance.tone === "good" ? "text-success" : ""
                )}>
                  {formatEGP(partyBalance.amount)}
                </span>
              </div>
            )}
          </section>

          {/* 4. Notes */}
          <section className="rounded-lg border bg-card p-4 space-y-4">
            <Field label="المستلم">
              <LockedRecipientInput value={recipient} className="" />
            </Field>
            <Field label="وصف / ملاحظات" hint="اختياري">
              <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })}
                rows={2} placeholder="أضف ملاحظة أو وصف يوضّح سبب السند..." />
            </Field>
          </section>

          {/* 5. Attachments */}
          <section className="rounded-lg border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Paperclip className="w-4 h-4 text-primary" /> المرفقات
                {attachFiles.length > 0 && <span className="text-xs font-normal text-muted-foreground">({attachFiles.length} ملف)</span>}
              </h3>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,.xls,.xlsx,.csv"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  const valid: File[] = [];
                  for (const f of files) {
                    if (f.size > ATT_MAX_SIZE) {
                      toast.error(`${f.name}: تجاوز الحد الأقصى 5 ميجابايت`);
                    } else {
                      valid.push(f);
                    }
                  }
                  if (valid.length) setAttachFiles((prev) => [...prev, ...valid]);
                  if (fileInputRef.current) fileInputRef.current.value = "";
                }}
              />
              <Button type="button" size="sm" variant="outline" onClick={() => fileInputRef.current?.click()} className="gap-1.5">
                <Upload className="w-4 h-4" /> إضافة مرفق
              </Button>
            </div>
            {attachFiles.length === 0 ? (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full text-xs text-muted-foreground py-4 bg-muted/30 hover:bg-muted/50 rounded border border-dashed transition-colors"
              >
                لا توجد مرفقات — اضغط لإضافة صور / PDF / Excel (حتى 5MB لكل ملف)
              </button>
            ) : (
              <div className="space-y-1.5">
                {attachFiles.map((f, idx) => {
                  const isImg = f.type.startsWith("image/");
                  return (
                    <div key={idx} className="flex items-center gap-2 p-2 rounded border bg-muted/30 text-sm">
                      <div className="shrink-0 w-8 h-8 rounded bg-background flex items-center justify-center border">
                        {isImg ? <ImageIcon className="w-4 h-4 text-primary" /> : <FileText className="w-4 h-4 text-muted-foreground" />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="truncate font-medium">{f.name}</div>
                        <div className="text-[10px] text-muted-foreground">{Math.round(f.size / 1024)} KB</div>
                      </div>
                      <Button type="button" size="icon" variant="ghost" className="h-7 w-7 text-destructive hover:bg-destructive/10"
                        onClick={() => setAttachFiles((prev) => prev.filter((_, i) => i !== idx))}>
                        <X className="w-4 h-4" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Edit reason - only shown in edit mode */}
          {isEdit && (
            <section className="rounded-lg border-2 border-warning/40 bg-warning/5 p-4 space-y-4" data-testid="voucher-edit-part">
              <EditChangesBox changes={editChanges} />
              <EditReasonField value={editReason} onChange={setEditReason} />
              <p className="text-[11px] text-muted-foreground">
                ⚠️ عند الحفظ: يُلغى السند الأصلي ({editingVoucher?.voucher_number}) ويُصدَر سند جديد. الأثر المحاسبي والقيود تُحدَّث تلقائياً.
              </p>
            </section>
          )}
        </div>

        <DialogFooter className="px-6 py-3 border-t shrink-0 bg-background/95 backdrop-blur sm:flex-row-reverse sm:justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>إلغاء</Button>
          <Button onClick={submit} data-primary="" disabled={busy} className="gap-2 min-w-32" data-testid="voucher-save">
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            {isEdit ? "حفظ التعديلات" : "حفظ السند"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
