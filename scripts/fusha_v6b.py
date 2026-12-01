import os,re,sys
sys.path.insert(0,os.path.dirname(__file__))
from fusha_v6 import conv,LOGIC,KEYMAP,EX
LIT=re.compile(r'"(?:[^"\\\n]|\\.)*"|`[^`\n]*`|\'(?:[^\'\\\n]|\\.)*\'')
CTX=re.compile(r'(?:includes|startsWith|endsWith|indexOf|test|match|replace|replaceAll|eq|neq|ilike|like|or|in)\(\s*$|(?:===|!==|==|!=)\s*$|case\s+$|\[\s*$|:\s*$')
n=0;L2=0
for base in ('src','supabase/functions'):
    for root,_,fs in os.walk(base):
        for f in fs:
            p=os.path.join(root,f)
            if not f.endswith(('.ts','.tsx')) or any(x in p for x in EX) or '.test.' in f or f=='types.ts': continue
            L=open(p,encoding='utf-8').read().split('\n'); out=[]; d=False
            for ln in L:
                st=ln.strip()
                if st.startswith(('//','*','/*','{/*')) or not re.search('[؀-ۿ]',ln) or not (LOGIC.search(ln) or KEYMAP.search(ln)): out.append(ln);continue
                if re.search(r'/[^/\n]*[ء-ي][^/\n]*/[gimsu]*',ln) and not re.search(r'["`\'][^"`\']*[ء-ي]',ln): out.append(ln);continue
                res=[];last=0;ch=False
                for m in LIT.finditer(ln):
                    pre=ln[max(0,m.start()-24):m.start()]
                    if CTX.search(pre) and not re.search(r'(?:return|error|toast\.\w+|description|title|label|text|message)\s*[:(]?\s*$',pre):
                        continue
                    x=conv(m.group(0))
                    if x!=m.group(0): res.append((m.start(),m.end(),x)); ch=True
                if ch:
                    s=ln
                    for a,b,x in reversed(res): s=s[:a]+x+s[b:]
                    out.append(s); d=True; L2+=1
                else: out.append(ln)
            if d: n+=1; open(p,'w',encoding='utf-8').write('\n'.join(out))
print('files',n,'lines',L2)
