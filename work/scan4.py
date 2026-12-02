import re,os
AR='ء-ي'
pats={
 'wala':re.compile(r'(?<![%s])ولا(?![%s])'%(AR,AR)),
 'demo_after':re.compile(r'(الرقم|الفروع|الجرد|الصنف|الحساب|الكود|الملف|المبلغ|الشاشة|الصفحة|الفرع|العميل|المورد|السند|الفاتورة|الخزينة|الشهر|اليوم|التقرير|المستند) (هذا|هذه|دي|ده|دا)(?![%s])'%AR),
 'dial':re.compile(r'(?<![%s])(الحاجات|حاجة|بيعمل\w*|بتبان|هيظهر\w*|هتظهر\w*|بيظهر\w*|بتظهر\w*|عايز\w*|عاوز\w*|دلوقتي|دلوقت|كده|ازاي|إزاي|ليه|فين|مين|إيه|ايه|برضه|برضو|لسه|لسة|خلاص|يعني|بقى|بقي|جدًا؟ ?ً?|الباسورد|ارجع|هتلاقي\w*|هتشوف\w*|شوف|اضغط عليه|بتاع\w*|اللي|اللى|علشان|عشان|مش(?![%s])|مفيش|فيه(?![%s])|فيها(?![%s]))(?![%s])'%(AR,AR,AR,AR,AR)),
}
for base in ('src','supabase/functions'):
    for root,_,fs in os.walk(base):
        for f in fs:
            if not f.endswith(('.ts','.tsx')) or '.test.' in f: continue
            p=os.path.join(root,f)
            for i,l in enumerate(open(p,encoding='utf-8'),1):
                for k,r in pats.items():
                    for m in r.finditer(l):
                        s=max(0,m.start()-30); print(k,p,i,l[s:m.end()+30].strip().replace('\n',' '))
