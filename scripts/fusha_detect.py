import re,os,sys
AR='ء-ي'
W=r'لسه|لسة|إيه|ايه|فين|بقى|بقي|خلاص|شغال\w*|شغّال|هي[ء-ي]{2,}|بي[ء-ي]{3,}|بت[ء-ي]{3,}|هت[ء-ي]{3,}|ات[ء-ي]{3,}|مش|ده|دي|دى|دول|اللي|مفيش|عشان|علشان|كده|ازاي|إزاي|ليه|كتير|قوي|أوي|اوي|بس|برضو|مليان\w*|فاضي\w*|دوس\w*|كلم\w*|استنى|استني|جرّب تاني|تاني|حط\w*|خد|هات|بره|برا|جوه|عاوز\w*|عايز\w*|لازم|ممكن|زي|أكتر|اكتر|كمان|دلوقتي|النهارد\w*|اللى|الداتا|الفلوس|فلوس|شوية|بتاع\w*|يعني|طب|ايوه|أيوه|منه'
R=re.compile(r'(?<![%s])(?:%s)(?![%s])'%(AR,W,AR))
STR=re.compile(r'"[^"\n]*[؀-ۿ][^"\n]*"|`[^`\n]*[؀-ۿ][^`\n]*`|\'[^\'\n]*[؀-ۿ][^\'\n]*\'|>[^<>{}\n]*[؀-ۿ][^<>{}\n]*<|^\s*[^<>{}"`\'\n]*[؀-ۿ][^<>{}"`\'\n]*$')
EX=('historicalExcelImporter','sahl-import','parse-price','CsvImportPanel','ExcelImportDialog')
out=[]
for base in ('src','supabase/functions'):
    for root,_,fs in os.walk(base):
        for f in fs:
            if not f.endswith(('.ts','.tsx')) or '.test.' in f: continue
            p=os.path.join(root,f)
            for i,ln in enumerate(open(p,encoding='utf-8'),1):
                s=ln.strip()
                if s.startswith(('//','*','/*','{/*')) or not re.search('[؀-ۿ]',s): continue
                segs=[m.group(0) for m in STR.finditer(ln)]
                if any(R.search(x) for x in segs): out.append((p,i))
print(len(out),'lines',len({p for p,_ in out}),'files')
if '--list' in sys.argv:
    for p,i in out: print(f'{p}:{i}')
