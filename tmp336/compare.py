import re,sys
from collections import Counter
D='apps/web/src/entities/task/'
NEW=['server-cache','task-sync','task-sync-cursor','commands','aggregates','project-load','open-collection']
def cases(src,where=''):
    ls=src.split('\n'); path=[]; out=[]; rest=[]; i=0
    while i<len(ls):
        l=ls[i]; ind=len(l)-len(l.lstrip())
        if re.match(r'\s*it(\.each)?\b',l):
            j=i
            while not (len(ls[j])-len(ls[j].lstrip())==ind and ls[j].strip()=='});'): j+=1
            out.append('\n'.join(x[ind:] if x.strip() else '' for x in ls[i:j+1])); i=j+1; continue
        if l.strip(): rest.append(l.strip())
        i+=1
    return out,rest
def strip_imports(s): return re.sub(r"^import [\s\S]*?from '[^']+';\n",'',s,flags=re.M)
old=strip_imports(open(sys.argv[1]).read()); new='\n'.join(strip_imports(open(D+f+'.test.ts').read()) for f in NEW)+'\n'+strip_imports(open(D+'server-cache.fixture.ts').read())
(o,ro),(n,rn)=cases(old),cases(new)
print('it 블록',len(o),len(n),'본문이 다른 것',list((Counter(o)-Counter(n)).keys()),list((Counter(n)-Counter(o)).keys()))
print('expect',old.count('expect('),new.count('expect('))
rn=[re.sub(r'^export ','',x) for x in rn]
print('it 밖에서 빠진 줄',list((Counter(ro)-Counter(rn)).elements())); print('it 밖에 더해진 줄',*list((Counter(rn)-Counter(ro)).elements()),sep='\n  ')
