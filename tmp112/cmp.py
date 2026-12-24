import re,sys,glob
D='apps/bff/src/'
new=[D+f for f in 'app auth-signup auth-session auth-refresh account-protection account-audit task request-input task-sync task-insights'.split()]
def its(t):
    ls=t.split('\n');o=[]
    for i,l in enumerate(ls):
        m=re.match(r'( *)(it|it\.each)\(',l)
        if m:
            j=next(k for k in range(i+1,len(ls)) if ls[k].startswith(m[1]) and re.match(r'\}?\)?.*\);$',ls[k][len(m[1]):]) and not ls[k][len(m[1]):].startswith(' ') and ls[k][len(m[1])] in '})')
            o.append(re.sub(r'\s+|,(?=\s*[)\]}])','','\n'.join(ls[i:j+1])))
    return o
a=its(open('/tmp/old.ts').read());b=[x for f in new for x in its(open(f+'.test.ts').read())]
print('## it 블록',len(a),len(b),'같음',sorted(a)==sorted(b))
sq=lambda t:sorted(x for x in (re.sub(r'\s','',l) for l in t.split('\n')) if x)
from collections import Counter
A=Counter(sq(open('/tmp/old.ts').read()));B=Counter(x for f in [*(n+'.test.ts' for n in new),D+'app.fixture.ts',D+'task.fixture.ts'] for x in sq(open(f).read()))
print('## 옛에만',dict((A-B)));print('## 새에만',dict((B-A)))
print('## expect',open('/tmp/old.ts').read().count('expect('),sum(open(f+'.test.ts').read().count('expect(') for f in new))
