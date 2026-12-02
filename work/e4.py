import sys; sys.path.insert(0,'/tmp/ar/scripts')
from rep import rep
rep([
('ConfirmDialog.tsx','"لا، ارجع"','"لا، تراجع"'),
('CancelReturnButton.tsx','لا، ارجع','لا، تراجع'),
('BankReconciliationDetail.tsx','"لا، ارجع"','"لا، تراجع"'),
('PartnersList.tsx','"ارجع للشركاء النشطين"','"العودة إلى الشركاء النشطين"'),
('TenantDetail.tsx','>ارجع للشركات<','>العودة إلى الشركات<'),
('Inventory.tsx','>ارجع لمخزن هذا الفرع<','>العودة إلى مخزن هذا الفرع<'),
('TemplatesPermissions.tsx','ماعدا الحاجات التي متعدّلة للموظف نفسه','عدا ما عُدِّل للموظف نفسه'),
('TemplatesPermissions.tsx','ماعدا ما متعدّل للموظف نفسه','عدا ما عُدِّل للموظف نفسه'),
('EmployeesPermissions.tsx','يتفرج ومايعدّلش ولا يضيف','يطّلع فقط، فلا يعدّل ولا يضيف'),
('EtaConnectionWizard.tsx','بيعمله مالك الشركة فقط','يجريه مالك الشركة فقط'),
('PeriodSplit.tsx','(هتلاقيهم في «المتاح»)','(ستجدها في «المتاح»)'),
('EtaInvoices.tsx','فاتورة بتاعتهم','فاتورة تخصّهم'),
('guideContent.ts','وبعض الحاجات محتاجة موافقة','وبعض العمليات تحتاج إلى موافقة'),
('ShipmentPaymentsPanel.tsx','فاتورة هذه الشراء آجل','فاتورة الشراء هذه آجلة'),
('SalaryDialogs.tsx','وجزاءات مسجَّلة على الشهر (سيتم احتساب','وجزاءات مسجَّلة على الشهر (ستُحتسب'),
])
