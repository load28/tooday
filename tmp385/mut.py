import subprocess,sys
D='src/features/auth/'
A,L,C,X=[D+f+'.tsx' for f in('account-sheet-actions','logout-sheets','change-password-sheet','delete-account-sheet')]
S,Y=D+'settings-screen.tsx',D+'settings-security.tsx'
P='isPending={logout.isPending}'
NEW=[('바꾸지 않음',A,'useT();','useT();'),('둘 다 대기 끊김',L,P,'isPending={false}'),
('로그아웃만 대기 끊김',L,P,"isPending={action === 'logoutAll' && logout.isPending}"),
('모든 기기만 대기 끊김',L,P,"isPending={action === 'logout' && logout.isPending}")]
def cut(v): return (' loading={%s.isPending}'%v,''),(' disabled={%s.isPending}'%v,'')
OLD=[]
for f,v in((S,'logout'),(Y,'logoutAll')):
    for a,b in cut(v): OLD.append((v+a,f,a,b))
OLD=[('바꾸지 않음',S,'useT();','useT();')]+OLD
which,k,n=sys.argv[1],int(sys.argv[2]),int(sys.argv[3])
sh=lambda c:subprocess.run(c,shell=True,capture_output=True,text=True,errors='replace')
for i,(name,f,a,b) in enumerate(NEW if which=='new' else OLD):
    if i%n!=k: continue
    src=open(f).read()
    if a not in src: print('## 못 찾음',name); continue
    open(f,'w').write(src.replace(a,b))
    v=sh('NO_COLOR=1 timeout -k 5 300 vitest run src/features/auth'); c=sh('tsc --noEmit')
    open(f,'w').write(src)
    bad=sorted({l.strip()[-90:] for l in v.stdout.splitlines()+v.stderr.splitlines() if ' FAIL ' in l})
    print(f"## {'살아남음' if v.returncode==0 and c.returncode==0 else '잡음'} | {name} | 테스트 실패 {len(bad)}(exit {v.returncode}) tsc {'오류' if c.returncode else '통과'} | {' // '.join(bad[:4])}",flush=True)
