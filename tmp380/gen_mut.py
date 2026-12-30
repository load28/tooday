import re,itertools,sys
sys.path.insert(0,'tmp380')
from scripts import scripts
def mutants():
    for f,s,m,ks,ar in scripts():
        lua,off=m[4],m.start(4)
        for n in ks+ar:
            occ=[x for x in re.finditer(r'(?<![\w.])'+n+r'(?!\w)(?! = )',lua) if not re.search(r"'[^'\n]*$",lua[:x.start()].split('\n')[-1].replace("'GET'",'')) or True]
            if not occ: yield ('선언하고 안 씀!',f,s,s+'\nthrow 1')
            for i,x in enumerate(occ):
                a=off+x.start()
                yield (f'오타 {m[1]} {n} #{i+1}',f,s,s[:a]+n+'X'+s[a+len(n):])
            start=off+(lua.rindex('}',0,lua.index('\n'))+1 if lua.startswith('${') else 0)
            yield (f'가림 {m[1]} {n}',f,s,s[:start]+f"\nlocal {n} = 'other'"+s[start:])
        # 부르는 곳의 값 맞바꿈
        call=re.search(m[1]+r'\.run\(',s); names=ks+ar
        seg_start=call.end(); end=s.index(';\n',seg_start)
        pos={}
        for n in names:
            x=re.search(r'(?<![\w.])'+n+r'(?::\s*((?:[^,(){}]|\((?:[^()]|\([^()]*\))*\)|\$\{[^}]*\})+))?(?=\s*[,}])',s[seg_start:end])
            assert x,(m[1],n)
            pos[n]=(seg_start+x.start(),seg_start+x.end(),(x[1] or n).strip())
        for a,b in itertools.combinations(names,2):
            t=s
            for n,v in sorted(((a,pos[b][2]),(b,pos[a][2])),key=lambda q:-pos[q[0]][0]):
                t=t[:pos[n][0]]+f'{n}: {v}'+t[pos[n][1]:]
            yield (f'맞바꿈 {m[1]} {a}<->{b}',f,s,t)
if __name__=='__main__':
    L=list(mutants())
    from collections import Counter
    print(len(L),Counter(x[0].split()[0] for x in L))
    if len(sys.argv)>1:
        for x in L:
            print(x[0]); 
