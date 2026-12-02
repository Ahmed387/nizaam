# -*- coding: utf-8 -*-
import os,re,sys,subprocess
sys.path.insert(0,os.path.dirname(__file__))
from fusha_convert import convert
ROOTS=['src','supabase/functions']
dry='--dry' in sys.argv
changed=0; lines=0
for base in ROOTS:
    for root,_,fs in os.walk(base):
        for f in fs:
            if not f.endswith(('.ts','.tsx')) or '.test.' in f or f.endswith('.d.ts'): continue
            p=os.path.join(root,f)
            src=open(p,encoding='utf-8').read().split('\n')
            out=[];dirty=False
            for ln in src:
                st=ln.strip()
                if st.startswith(('//','*','/*','{/*')) or not re.search('[؀-ۿ]',ln): out.append(ln);continue
                n=convert(ln)
                if n!=ln: dirty=True;lines+=1
                out.append(n)
            if dirty:
                changed+=1
                if not dry: open(p,'w',encoding='utf-8').write('\n'.join(out))
print('files',changed,'lines',lines,'(dry)' if dry else '')
