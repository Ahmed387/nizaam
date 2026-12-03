import sys; sys.path.insert(0,'/tmp/ar/scripts')
from rep import rep
rep([
('SettleToBalanceButton.tsx','اختر: صفّر فقط ولا كمّل ويقلب','اختر: التصفير فقط أو المتابعة مع عكس الرصيد'),
('SettleToBalanceButton.tsx','title: "صفّر فقط"','title: "التصفير فقط"'),
('SettleToBalanceButton.tsx','ويبقى رصيده صفر.','ويصبح رصيده صفراً.'),
('SettleToBalanceButton.tsx','title: "كمّل ويقلب", note: `يبقى رصيده','title: "المتابعة مع عكس الرصيد", note: `يصبح رصيده'),
('SettleWithoutMoneyButton.tsx','اختر: حتى الصفر فقط ولا كمّل ويقلب','اختر: حتى الصفر فقط أو المتابعة مع عكس الرصيد'),
('SettleWithoutMoneyButton.tsx','title: `كمّل بـ ${formatEGP(amt)} ويقلب`, note: `رصيده يبقى','title: `المتابعة بمبلغ ${formatEGP(amt)} مع عكس الرصيد`, note: `يصبح رصيده'),
('DocEditQuestions.tsx','              يبقى على حسابه\n','              يبقى على حسابه\n'),
('DocEditQuestions.tsx','يرجعله {formatEGP(opts.excess?.amount ?? 0)} الآن','يُردّ إليه {formatEGP(opts.excess?.amount ?? 0)} الآن'),
])
