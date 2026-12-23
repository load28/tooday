import subprocess
W='apps/web/src/'
M=[
('앱 화면은 서버가 언제나 단정',[(W+'routes/_app/route.tsx',"  ssr: isUserKnownToServer,\n","")]),
('첫 주소는 서버가 언제나 단정',[(W+'routes/index.tsx',"  ssr: isUserKnownToServer,\n","")]),
('서버의 익명 판단을 브라우저로 넘김',[(W+'entities/auth/server-cache.ts',".filter(({ user }) => user !== null)","")]),
('서버가 아무도 그리지 않음',[(W+'routes/-known-user.ts',"!== null","!== null && false")]),
('판단이 거꾸로',[(W+'routes/-known-user.ts',"!== null","=== null")]),
]
for name,edits in M:
    olds={p:open(p).read() for p,_,_ in edits}
    for p,a,b in edits:
        s=open(p).read(); assert a in s; open(p,'w').write(s.replace(a,b,1))
    r=subprocess.run('bun test ./scripts/signed-in-screens.test.ts 2>&1',shell=True,capture_output=True,text=True)
    for p,s in olds.items(): open(p,'w').write(s)
    print('CAUGHT' if r.returncode else 'SURVIVED',name,'|',' ## '.join(l[:140] for l in r.stdout.splitlines() if l.startswith('(fail)'))[:900],flush=True)
