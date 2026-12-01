import re,os
AR='ء-ي'
dial=re.compile(r'(?<![%s])(الحاجات|حاجة|بيعمل\w*|بتبان|بتعمل\w*|بيتم|هيظهر\w*|هتظهر\w*|بيظهر|بتظهر|عايز\w*|عاوز\w*|دلوقتي|دلوقت|كده|ازاي|إزاي|برضه|لسه|لسة|خلاص|الباسورد|ارجع|هتلاقي\w*|هتشوف\w*|شوف|بتاع\w*|اللي|اللى|علشان|عشان|مفيش|مش|بقى|فيه|فيها|يتفرج|ماعدا|هيتم|هيتغير|بيتغير|بيتحسب|بتتحسب|اتسجل\w*|اترفع\w*|متسجل\w*|ماتعدّلش|يعدّلش|تاني|دول|دي|ده|دا|هناك|ليه|فين|مين|إيه|ايه|ايش|كام|زي|بتاعت\w*|جوه|جوة|قدام|بره|برة|لازم|ممكن|عاوزين|هنا)(?![%s])'%(AR,AR))
skip=('historicalExcelImporter','sahl-import','parse-price-list','CsvImportPanel','ExcelImportDialog','sahlArchive')
out=[]
for base in ('src','supabase/functions'):
    for root,_,fs in os.walk(base):
        for f in fs:
            if not f.endswith(('.ts','.tsx')) or '.test.' in f: continue
            p=os.path.join(root,f)
            if any(s in p for s in skip): continue
            inblock=False
            for i,l in enumerate(open(p,encoding='utf-8'),1):
                s=l.strip()
                if inblock:
                    if '*/' in s: inblock=False
                    continue
                if s.startswith('/*'):
                    if '*/' not in s: inblock=True
                    continue
                if s.startswith(('//','*')): continue
                code=l.split('  //')[0] if '  //' in l else l
                code=re.sub(r'/\*.*?\*/','',code)
                for m in dial.finditer(code):
                    w=m.group(1)
                    if w in('لازم','ممكن','هنا','كام','زي','مش','ليه','مين','تاني','فيه','فيها','ده','دي','دا','دول') : continue
                    a=max(0,m.start()-25); out.append((p,i,w,code[a:m.end()+25].strip()))
import collections
print(len(out)); print(collections.Counter(w for _,_,w,_ in out).most_common(40))
for o in out[:120]: print(o[0].replace('src/',''),o[1],o[2],'|',o[3])
