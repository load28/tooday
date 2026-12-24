import sys,collections,threading
sys.path.insert(0,'tmp367')
import mut,subprocess,re
n,f,a,b=[m for m in mut.M if m[0]=='password-no-revoke-all'][0]
s=open(f).read()
print('anchor in this head',s.count(a),flush=True)
assert s.count(a)==1
open(f,'w').write(s.replace(a,b))
T='성공하면 모든 기존 세션|auth.changePassword로 세션이 끝났으면'
for name,files in [('old',['./src/zz-old-app.test.ts']),('new',['./src/auth-refresh.test.ts','./src/account-protection.test.ts'])]:
    c=collections.Counter()
    for _ in range(25):
        r=subprocess.run(['bun','test',*files,'-t',T],cwd='apps/bff',capture_output=True,text=True).stderr
        c[tuple(sorted('refresh' if '갱신 키' in x else 'change' for x in re.findall(r'^\(fail\) (.*)$',r,re.M)))]+=1
        if not re.search(r'Ran 2 tests',r): print(r[-300:])
    print(name,dict(c),flush=True)
