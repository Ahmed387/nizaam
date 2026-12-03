import sys,glob,os
def rep(pairs):
    miss=0
    for f,a,b in pairs:
        ps=[f] if os.path.exists(f) else glob.glob('/tmp/ar/**/'+os.path.basename(f),recursive=True)
        ps=[p for p in ps if 'node_modules' not in p]
        if not ps: print('NOFILE',f); miss+=1; continue
        done=False
        for p in ps:
            s=open(p,encoding='utf-8').read()
            if a in s: open(p,'w',encoding='utf-8').write(s.replace(a,b)); done=True
        if not done: print('MISS',f,a[:50]); miss+=1
    print('done, missed',miss)
