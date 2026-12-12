// ONE form look in the whole system (owner 2026-12-12 «عاوز التنسيق في السيستم كله ومش عاوز كل شوي اقول الكلام دة
// … اي شاشة تتعمل بعد كدا تكون الفورم اللي اتفقنا عليها»). This test fails when a screen styles a field title by hand,
// when a document screen leaves the shared header row, or when a NEW screen writes field titles itself instead of using
// the shared pieces (src/components/forms/Field.tsx: Field · FieldTitle · FieldHint · CheckField · ReadOnlyBox, and
// FormShell / ShellField for windows). See AGENTS.md «One form look».
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";

const ROOT = join(__dirname, "..");
function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith(".tsx") && !p.endsWith(".test.tsx")) out.push(p);
  }
  return out;
}
const rel = (p: string) => p.slice(ROOT.length - 3).replace(/\\/g, "/"); // "src/…"
const FILES = walk(ROOT).map((p) => ({ path: rel(p), src: readFileSync(p, "utf8") }));
const read = (p: string) => readFileSync(join(ROOT, "..", p), "utf8");

/** the owner keeps these as they are (historical archive, personal ledger) — AGENTS.md */
const UNTOUCHED = ["src/components/HistoricalArchiveDialogs.tsx", "src/components/HistoricalStockPanel.tsx",
  "src/components/HistoricalUploadDialog.tsx", "src/pages/admin/HistoricalAnalytics.tsx", "src/pages/admin/PersonalExpenses.tsx",
  "src/pages/admin/ArchivePage.tsx"];
const isFree = (p: string) => p.startsWith("src/components/ui/") || p === "src/components/forms/Field.tsx" || UNTOUCHED.includes(p);

const KEEP_TEXT = new Set(["text-left", "text-right", "text-center", "text-start", "text-end", "text-justify", "text-ellipsis",
  "text-clip", "text-wrap", "text-nowrap", "text-balance", "text-pretty"]);
const typography = (tok: string) => {
  const t = tok.split(":").pop()!;
  return (t.startsWith("text-") && !KEEP_TEXT.has(t)) || /^font-(thin|extralight|light|normal|medium|semibold|bold|extrabold|black)$/.test(t)
    || t.startsWith("leading-") || t.startsWith("tracking-") || ["uppercase", "lowercase", "capitalize", "italic"].includes(t);
};
/** every <Label …> opening tag of a source (a ">" inside {…} or quotes does not end it) */
function labelTags(src: string): string[] {
  const out: string[] = [];
  const re = /<Label\b/g; let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let i = m.index + 6, depth = 0, q: string | null = null;
    for (; i < src.length; i++) {
      const c = src[i];
      if (q) { if (c === q) q = null; } else if ((c === '"' || c === "'" || c === "`") && depth === 0) q = c;
      else if (c === "{") depth++; else if (c === "}") depth--; else if (c === ">" && depth === 0) break;
    }
    out.push(src.slice(m.index, i + 1));
  }
  return out;
}

/** files that wrote their own field titles before 2026-12-12 — this list may only get SHORTER */
const LABEL_BEFORE: string[] = [
  "src/components/AttributePicker.tsx",
  "src/components/BackupTab.tsx",
  "src/components/BranchSchedulesTab.tsx",
  "src/components/BulkLoginsDialog.tsx",
  "src/components/ColorPicker.tsx",
  "src/components/DocAnnotationsDialog.tsx",
  "src/components/EditInvoiceDialog.tsx",
  "src/components/EditPaymentDialog.tsx",
  "src/components/InstallmentScheduler.tsx",
  "src/components/InvoicePaymentsDialog.tsx",
  "src/components/MultiMethodPaymentDialog.tsx",
  "src/components/PackUnits.tsx",
  "src/components/PaymentFeesTab.tsx",
  "src/components/PaymentMethodPicker.tsx",
  "src/components/PaymentPlanSelector.tsx",
  "src/components/PreOrderDialog.tsx",
  "src/components/PriceEditDialog.tsx",
  "src/components/ProductPicker.tsx",
  "src/components/RecordMoment.tsx",
  "src/components/ReturnEditDialog.tsx",
  "src/components/ShiftEditor.tsx",
  "src/components/ShiftSchedulesTab.tsx",
  "src/components/StagedPaymentsPanel.tsx",
  "src/components/TwoFactorTab.tsx",
  "src/components/VariantAttributesFields.tsx",
  "src/components/ViewersTab.tsx",
  "src/components/VoucherCategoriesTab.tsx",
  "src/components/VoucherDialog.tsx",
  "src/components/WhatsAppSendButton.tsx",
  "src/components/capital/CapitalMoveDialog.tsx",
  "src/components/contact/ContactMovements.tsx",
  "src/components/contact/MergeContactButton.tsx",
  "src/components/contact/OpeningBalanceFields.tsx",
  "src/components/contact/SettleToBalanceButton.tsx",
  "src/components/contact/SettleWithoutMoneyButton.tsx",
  "src/components/contacts/EtaBuyerCard.tsx",
  "src/components/docEdit/DocEditQuestions.tsx",
  "src/components/docEdit/RestoreCancelledButton.tsx",
  "src/components/documents/BulkActionsBar.tsx",
  "src/components/documents/ConvertClassDialog.tsx",
  "src/components/documents/UnifiedDocumentFilters.tsx",
  "src/components/internalBranches/InternalBranchSwitches.tsx",
  "src/components/internalBranches/InternalBranchesPanel.tsx",
  "src/components/inventory/MergeProductButton.tsx",
  "src/components/partners/CapitalGapCard.tsx",
  "src/components/partners/ExistingCapitalDialog.tsx",
  "src/components/partners/PartnerAdvancesPanel.tsx",
  "src/components/partners/PartnerArchiveActions.tsx",
  "src/components/partners/PartnerFormDialog.tsx",
  "src/components/partners/PartnerFormParts.tsx",
  "src/components/partners/PartnerHireDialog.tsx",
  "src/components/partners/PartnerMoneyDialog.tsx",
  "src/components/partners/PartnerMoveActions.tsx",
  "src/components/partners/PartnerPayDialog.tsx",
  "src/components/partners/PartnerWizard.tsx",
  "src/components/partners/PartnersDistributionTab.tsx",
  "src/components/partners/PeriodSplit.tsx",
  "src/components/partners/ReasonDialog.tsx",
  "src/components/payroll/DailyWages.tsx",
  "src/components/payroll/SalaryDialogs.tsx",
  "src/components/permissions/EmployeesPermissions.tsx",
  "src/components/permissions/TemplatesPermissions.tsx",
  "src/components/reports/BusinessSnapshot.tsx",
  "src/components/returns/PriorYearReturnDialog.tsx",
  "src/components/settings/DisplaySettingsTab.tsx",
  "src/components/settings/EtaConnectionWizard.tsx",
  "src/components/settings/InvoiceLayoutSettings.tsx",
  "src/components/settings/OwnerContactTelegram.tsx",
  "src/components/settings/PersonalExpensesAccessTab.tsx",
  "src/components/settings/TransferApprovalLimits.tsx",
  "src/components/settings/VesselAccessEditor.tsx",
  "src/components/settings/VesselAccountsEditor.tsx",
  "src/components/shifts/ShiftDiffPanel.tsx",
  "src/components/shifts/ShiftSettingsDialog.tsx",
  "src/components/super/TenantDevicesCard.tsx",
  "src/components/super/TenantOpsCard.tsx",
  "src/components/super/TenantSubscriptionCard.tsx",
  "src/components/treasury/ContactTransfer.tsx",
  "src/components/treasury/VesselAccountBalances.tsx",
  "src/components/treasury/VesselCounts.tsx",
  "src/components/treasury/VesselNumbersSplit.tsx",
  "src/components/treasury/VesselTransfers.tsx",
  "src/pages/ForgotPassword.tsx",
  "src/pages/Login.tsx",
  "src/pages/Profile.tsx",
  "src/pages/ResetPassword.tsx",
  "src/pages/SetupWizard.tsx",
  "src/pages/admin/AdminAdvanceApprovals.tsx",
  "src/pages/admin/AdminDiscountApprovals.tsx",
  "src/pages/admin/AllEmployees.tsx",
  "src/pages/admin/AllInventory.tsx",
  "src/pages/admin/AllSuppliers.tsx",
  "src/pages/admin/ApprovalRequests.tsx",
  "src/pages/admin/BankReconciliation.tsx",
  "src/pages/admin/BankReconciliationDetail.tsx",
  "src/pages/admin/BelowCostApprovals.tsx",
  "src/pages/admin/BranchCapital.tsx",
  "src/pages/admin/Branches.tsx",
  "src/pages/admin/Categories.tsx",
  "src/pages/admin/ChartOfAccounts.tsx",
  "src/pages/admin/DocumentLog.tsx",
  "src/pages/admin/EmployeeProfile.tsx",
  "src/pages/admin/EtaInvoices.tsx",
  "src/pages/admin/EtaIssue.tsx",
  "src/pages/admin/FinancialStatements.tsx",
  "src/pages/admin/FiscalClosing.tsx",
  "src/pages/admin/FixedAssets.tsx",
  "src/pages/admin/FlexibleDistribution.tsx",
  "src/pages/admin/GeneralLedger.tsx",
  "src/pages/admin/OpeningBalances.tsx",
  "src/pages/admin/PriceList.tsx",
  "src/pages/admin/ProductAttributes.tsx",
  "src/pages/admin/ProfitabilityReport.tsx",
  "src/pages/admin/Reports.tsx",
  "src/pages/admin/Settings.tsx",
  "src/pages/admin/ShiftsHistory.tsx",
  "src/pages/branch/AccountsDebitCredit.tsx",
  "src/pages/branch/AdvanceRequests.tsx",
  "src/pages/branch/Attendance.tsx",
  "src/pages/branch/ContactFile.tsx",
  "src/pages/branch/ContactStatement.tsx",
  "src/pages/branch/Contacts.tsx",
  "src/pages/branch/Employees.tsx",
  "src/pages/branch/Inventory.tsx",
  "src/pages/branch/Invoices.tsx",
  "src/pages/branch/NewPurchaseReturn.tsx",
  "src/pages/branch/NewQuote.tsx",
  "src/pages/branch/NewSale.tsx",
  "src/pages/branch/NewSaleReturn.tsx",
  "src/pages/branch/NewShipment.tsx",
  "src/pages/branch/NewStockAdjustment.tsx",
  "src/pages/branch/PrintBarcodes.tsx",
  "src/pages/branch/Reports.tsx",
  "src/pages/branch/ShiftClose.tsx",
  "src/pages/branch/Shipments.tsx",
  "src/pages/branch/StockTransfers.tsx",
  "src/pages/branch/Treasury.tsx",
  "src/pages/branch/inventory-count/NewSession.tsx",
  "src/pages/partner/Ledger.tsx",
  "src/pages/partner/Profile.tsx",
  "src/pages/super/AllUsers.tsx",
  "src/pages/super/BranchRequests.tsx",
  "src/pages/super/Plans.tsx",
  "src/pages/super/Subscriptions.tsx",
  "src/pages/super/TenantDetail.tsx",
  "src/pages/super/Tenants.tsx",
];

describe("one form look (owner 2026-12-12)", () => {
  it("no screen styles a field title by hand (size / weight / colour on <Label>)", () => {
    const bad: string[] = [];
    for (const f of FILES) {
      if (isFree(f.path)) continue;
      for (const tag of labelTags(f.src)) {
        const cls = /className="([^"]*)"/.exec(tag)?.[1] ?? "";
        const t = cls.split(/\s+/).filter(Boolean).filter(typography);
        if (t.length) bad.push(`${f.path}: ${t.join(" ")}`);
        if (/className=\{/.test(tag) && /\b(text-(xs|sm|base|lg|\[)|font-(medium|semibold|bold))/.test(tag)) bad.push(`${f.path}: ${tag.slice(0, 80)}`);
      }
    }
    expect(bad, "use <Label> with no typography, or Field / FieldTitle from src/components/forms/Field.tsx").toEqual([]);
  });

  it("a NEW screen uses the shared field pieces, never its own <Label>", () => {
    const now = FILES.filter((f) => !isFree(f.path) && /from "@\/components\/ui\/label"/.test(f.src)).map((f) => f.path).sort();
    const added = now.filter((p) => !LABEL_BEFORE.includes(p));
    expect(added, "new form: Field / FieldTitle / FieldHint / CheckField (src/components/forms/Field.tsx), or FormShell for a window").toEqual([]);
    // a file that moved to the shared pieces leaves the list (keeps it honest)
    expect(LABEL_BEFORE.filter((p) => !now.includes(p)), "remove these from LABEL_BEFORE").toEqual([]);
  });

  it("every document screen has the same header row: party, its own fields, then date and time", () => {
    for (const p of ["src/pages/branch/NewSale.tsx", "src/pages/branch/EditSaleInvoice.tsx", "src/pages/branch/NewShipment.tsx",
      "src/pages/branch/NewSaleReturn.tsx", "src/pages/branch/NewPurchaseReturn.tsx"]) {
      const s = read(p);
      expect(s, p).toMatch(/<DocHeader\b/);
      expect(s.match(/<InvoiceDateInput\b/g)?.length ?? 0, `${p}: the date sits in the header`).toBe(1);
      // the recipient is at the bottom with the notes on every document
      expect(s.indexOf("<LockedRecipientInput") === -1 || s.indexOf("<LockedRecipientInput") > s.indexOf("<DocHeader"), p).toBe(true);
    }
  });

  it("the shared pieces use the one title and hint line", () => {
    expect(read("src/components/InvoiceDateInput.tsx")).toMatch(/<FieldTitle[\s>]/);
    expect(read("src/components/InvoiceDateInput.tsx")).toMatch(/<FieldHint>/);
    expect(read("src/components/forms/FormShell.tsx")).toMatch(/<FieldTitle /);
    expect(read("src/components/forms/DateTimeBoxes.tsx")).toMatch(/<FieldHint>/);
    expect(read("src/components/invoice/InvoiceScreen.tsx")).toMatch(/return <FieldTitle hint=\{hint\} required=\{req\}>/);
    expect(read("src/components/LockedRecipient.tsx")).toMatch(/<FieldHint>/);
  });

  it("a picker box keeps the field look on hover (no purple fill)", () => {
    expect(read("src/index.css")).toMatch(/button\[role="combobox"\]:hover:not\(:disabled\)\s*\{[^}]*background-color: hsl\(var\(--background\)\)/);
  });
});
