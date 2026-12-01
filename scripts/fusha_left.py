import re,os,sys
AR='ء-ي'
NEG=r'(?:ما|م|لا)?[%s]{2,}ش'%AR
W=(r'لا يزال|لسه|[إا]يه|محصلش|[%s]{3,}ش|(?:هي|هت|بي|بت)[%s]{3,}|فيه (?:تغيير|حاج|فرق|حد|شيء|خطأ)|يفضلوا|هنا|عاوز\w*|دلوقتي|مفيش|مش|ده|دي|دول|اللي|إزاي|ازاي|ليه|كمان|برضو|قوي|أوي|شوية|حاجة|الفلوس|فلوس|تلاقي|كلم|دوس|دوّس|حاول|قدّام|ورا|عشان|علشان|يعني|طب|ايه|اتـ|ات[%s]{3,}|ما[%s]{3,}ت|خلي|خلّي|هتـ|اتفضل|معاك|عندك|عنده|هنعمل|هنـ|احنا|إحنا|انت|إنت|بتاع\w*|زيها|زيه|كله|كلها|دايما|دائما|لحد|لغاية|شايف|شايفة|عارف|يبقى|تبقى|أبقى|خلص|يخلص|تخلص|اتمسح|اتحذف|نفس'%(AR,AR,AR,AR))
R=re.compile(r'(?<![%s])(?:%s)(?![%s])'%(AR,W,AR))
OK={'ابتداء','إنشاء','انتهاء','حساش'}
STR=re.compile(r'"[^"\n]*[؀-ۿ][^"\n]*"|`[^`\n]*[؀-ۿ][^`\n]*`|\'[^\'\n]*[؀-ۿ][^\'\n]*\'|>[^<>{}\n]*[؀-ۿ][^<>{}\n]*<|^\s*[^<>{}"`\'\n]*[؀-ۿ][^<>{}"`\'\n]*$')
EX=('historicalExcelImporter','sahl-import','parse-price','CsvImportPanel','ExcelImportDialog')
res=[]
for base in ('src','supabase/functions'):
    for root,_,fs in os.walk(base):
        for f in fs:
            p=os.path.join(root,f)
            if not f.endswith(('.ts','.tsx')) or '.test.' in f or any(x in p for x in EX): continue
            for i,ln in enumerate(open(p,encoding='utf-8'),1):
                s=ln.strip()
                if s.startswith(('//','*','/*','{/*')): continue
                hit=[]
                for m in STR.finditer(ln):
                    for x in R.finditer(m.group(0)):
                        if x.group(0) in OK: continue
                        hit.append(x.group(0))
                if hit: res.append((p,i,hit,ln.strip()))
print(len(res),'lines')
if len(sys.argv)>1:
    import collections
    c=collections.Counter(h for _,_,hs,_ in res for h in hs)
    print(' '.join(f'{k}:{v}' for k,v in c.most_common(120)))
