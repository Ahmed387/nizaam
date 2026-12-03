import os,re,sys
sys.path.insert(0,os.path.dirname(__file__))
from fusha_v4 import conv4 as conv
LOGIC=re.compile(r'(/[^/\n]*[ء-ي][^/\n]*/[gimsu]*\s*[.,)]|\.(startsWith|endsWith|includes|indexOf|match|test|replace|replaceAll|eq|neq|in|ilike|like|or)\(|(===|!==|==|!=)\s*["\'`][^"\'`]*[ء-ي]|case\s+["\'][^"\'`]*[ء-ي])')
EX=('historicalExcelImporter','sahl-import','parse-price','CsvImportPanel','ExcelImportDialog','sahlArchive.test')
n=0;ln_=0
for base in ('src','supabase/functions'):
    for root,_,fs in os.walk(base):
        for f in fs:
            if not f.endswith(('.ts','.tsx')) or any(x in os.path.join(root,f) for x in EX): continue
            p=os.path.join(root,f); L=open(p,encoding='utf-8').read().split('\n'); out=[];d=False
            for ln in L:
                st=ln.strip()
                if st.startswith(('//','*','/*','{/*')) or not re.search('[؀-ۿ]',ln) or LOGIC.search(ln): out.append(ln);continue
                x=conv(ln)
                if x!=ln: d=True;ln_+=1
                out.append(x)
            if d: n+=1; open(p,'w',encoding='utf-8').write('\n'.join(out))
print('files',n,'lines',ln_)
