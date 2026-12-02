import json,sys,importlib.util,re
spec=importlib.util.spec_from_file_location('r',sys.argv[1]); m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
sel=json.load(open('/tmp/ar/work/sel.json',encoding='utf-8'))
ok=bad=0
for i,new in m.R.items():
    s=sel[i]; p=s['f']; L=open(p,encoding='utf-8').read().split('\n'); ln=L[s['l']-1]
    old=s['t']
    # keep delimiters of old
    if old not in ln: print('MISS',i,p,s['l']); bad+=1; continue
    L[s['l']-1]=ln.replace(old,new,1); open(p,'w',encoding='utf-8').write('\n'.join(L)); ok+=1
print('applied',ok,'missed',bad)
