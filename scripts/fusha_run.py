import os,re
from fusha_v6 import LOGIC,KEYMAP,EX
LIT=re.compile(r'"(?:[^"\\\n]|\\.)*"|`[^`\n]*`|\'(?:[^\'\\\n]|\\.)*\'')
CTX=re.compile(r'(?:includes|startsWith|endsWith|indexOf|test|match|replace|replaceAll|eq|neq|ilike|like|or|in)\(\s*$|(?:===|!==|==|!=)\s*$|case\s+$')
OKPRE=re.compile(r'(?:return|error|toast\.\w+|description|title|label|text|message)\s*[:(]?\s*$')
def run(conv,tests=False):
    n=0;L2=0
    for base in ('src','supabase/functions'):
        for root,_,fs in os.walk(base):
            for f in fs:
                p=os.path.join(root,f)
                if not f.endswith(('.ts','.tsx')) or any(x in p for x in EX) or f=='types.ts': continue
                if ('.test.' in f)!=tests: continue
                L=open(p,encoding='utf-8').read().split('\n'); d=False
                for i,ln in enumerate(L):
                    st=ln.strip()
                    if st.startswith(('//','*','/*','{/*')) or not re.search('[؀-ۿ]',ln): continue
                    if tests or not (LOGIC.search(ln) or KEYMAP.search(ln)):
                        x=conv(ln)
                    else:
                        if re.search(r'/[^/\n]*[ء-ي][^/\n]*/[gimsu]*',ln) and not re.search(r'["`\'][^"`\']*[ء-ي]',ln): continue
                        res=[]
                        for m in LIT.finditer(ln):
                            pre=ln[max(0,m.start()-24):m.start()]
                            if CTX.search(pre) and not OKPRE.search(pre): continue
                            y=conv(m.group(0))
                            if y!=m.group(0): res.append((m.start(),m.end(),y))
                        x=ln
                        for a,b,y in reversed(res): x=x[:a]+y+x[b:]
                    if x!=ln: L[i]=x; d=True; L2+=1
                if d: n+=1; open(p,'w',encoding='utf-8').write('\n'.join(L))
    print('files',n,'lines',L2)
