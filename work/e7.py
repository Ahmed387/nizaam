import sys; sys.path.insert(0,'/tmp/ar/scripts')
from rep import rep
rep([
('ExistingCapitalDialog.tsx','يتم احتساب في رأس ماله ونسبته من الربح فقط.','يُحتسب ضمن رأس ماله ونسبته من الربح فقط.'),
('ExistingCapitalDialog.tsx','الخزن والدفاتر لا يتم تحريكه.','ولا تتأثر الخزائن ولا الدفاتر.'),
('ExistingCapitalDialog.tsx','const notesOf = (d?: string | null) => (d ?? "").replace(/^(رأس مال موجود بالفعل|سحب قبل السيستم)( — )?/, "");','const notesOf = (d?: string | null) => (d ?? "").replace(/^(رأس مال موجود بالفعل|سحب قبل (?:السيستم|النظام))( — )?/, ""); // legacy-data: القيود القديمة المحفوظة'),
('NewPurchaseReturn.tsx','ينقلك لأول صنف لسه فاضي','ينقلك إلى أول صنف ما زال فارغاً'),
('NewSaleReturn.tsx','ينقلك لأول صنف لسه فاضي','ينقلك إلى أول صنف ما زال فارغاً'),
('manage-viewer/index.ts','الإيميل غير صالح. اكتب إيميل حقيقي زي name@company.com','البريد الإلكتروني غير صالح. اكتب بريداً حقيقياً مثل name@company.com'),
])
