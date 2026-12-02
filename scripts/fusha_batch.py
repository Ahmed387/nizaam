import re,os,sys,json
AR='ء-ي'
BAD=(r'لا يزال|الكاش|(?:^|[^%s])(?:م|ما|ل|ولا)?[%s]{2,}ش(?![%s])|خلص|لحد|محدش|يفضلوا|تخلص|يخلص|حاول|خلي|بلاش|معاك|شايف|ماذا؟|غير س|مفيش|مالوش|مالهاش|ملهاش|ملوش|(?:هي|هت|بي|بت)[%s]{3,}|ات[%s]{3,}|عاوز|دلوقتي|عشان|اللي|مش |ده |دي |إيه|ايه|فين|جوه|بره|فاضي|كتير|قوي|بقى|كمان|لسه|ورا|قدام|ممكن|الدرج|خد |ابعت|روح|دوس|اعمل|يعني|أي ماذا|أنشئ ماذا|هنا|هنعمل|بتاع|الفلوس|الكود|شغال|دايما|نص |الداتا|تلاقي|عارف|يعني|بالظبط|مرة تانية|فيه |فيها|تقدر|ممكن|إزاي|ازاي'%(AR,AR,AR,AR,AR))
R=re.compile(BAD)
OKW=re.compile(r'^(بيانات|بيان|بيع|بيت|بتاريخ|بتوقيت|بتكلفة|اتصال|اتجاه|اتفاق|بتحويلات|بتصنيف|بتقرير|بتسوية|بتغيير|بتطبيق|بتواريخ|هامش|الهامش|بيئة|بياني|بينهما|اتفقتم|اتفقنا|ابتداء|فريش|ماذا)$')
STR=re.compile(r'"(?:[^"\\\n]|\\.)*[؀-ۿ](?:[^"\\\n]|\\.)*"|`[^`\n]*[؀-ۿ][^`\n]*`|\'[^\'\n]*[؀-ۿ][^\'\n]*\'|(?<=>)[^<>{}\n]*[؀-ۿ][^<>{}\n]*(?=<)|(?<=>)[^<>{}\n]*[؀-ۿ][^<>{}\n]*$|^\s*[^<>{}"`\'\n=;()]*[؀-ۿ][^<>{}"`\'\n=;()]*$')
EX=('historicalExcelImporter','sahl-import','parse-price','CsvImportPanel','ExcelImportDialog')
segs=[]
for base in ('src','supabase/functions'):
    for root,_,fs in os.walk(base):
        for f in fs:
            p=os.path.join(root,f)
            if not f.endswith(('.ts','.tsx')) or any(x in p for x in EX): continue
            for i,ln in enumerate(open(p,encoding='utf-8'),1):
                s=ln.strip()
                if s.startswith(('//','*','/*','{/*')): continue
                for m in STR.finditer(ln):
                    t=m.group(0)
                    words=[w.group(0) for w in re.finditer('[%s]+'%AR,t)]
                    hit=False
                    for mm in R.finditer(t):
                        w=mm.group(0).strip()
                        # skip allowed words
                        if any(OKW.match(x) for x in re.findall('[%s]+'%AR,w)) and not re.search(r'لا يزال|ماذا؟|غير س',w): continue
                        hit=True;break
                    if hit: segs.append({'f':p,'l':i,'t':t})
json.dump(segs,open('work/segs.json','w'),ensure_ascii=False)
print(len(segs))
