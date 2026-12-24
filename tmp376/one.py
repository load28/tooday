import json,re,subprocess,sys
sys.path.insert(0,'tmp376')
from mut import M,A,names
for i in map(int,sys.argv[1:]):
    name,a,b=M[i]
    hit=[f for f in ('sql/users.ts','sql/refresh-tokens.ts') if a in open(A+f).read()]
    assert len(hit)==1,hit
    s=open(A+hit[0]).read(); assert s.count(a)==1
    open(A+hit[0],'w').write(s.replace(a,b))
    print(subprocess.run(['git','diff','-U0','--','apps'],capture_output=True,text=True).stdout)
    r=subprocess.run(['timeout','-k','5','900','bun','test','src'],cwd='apps/bff',capture_output=True,text=True,errors='replace')
    open(A+hit[0],'w').write(s)
    out=r.stdout+r.stderr
    print('@@ '+json.dumps([i,name,r.returncode,names(out),re.findall(r'^ *\d+ (?:pass|fail|skip|todo)$|^Ran .*$',re.sub(r'\x1b\[[0-9;]*m','',out),flags=re.M)],ensure_ascii=False),flush=True)
