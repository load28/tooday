import subprocess,sys
W='apps/web/src/'; R=W+'router.tsx'; T=W+'app/trpc.ts'; A=W+'entities/auth/server-cache.ts'; K=W+'routes/-known-user.ts'; G=W+'routes/_app/route.tsx'; I=W+'routes/index.tsx'
C="    if (checkingUser && !auth.hasUser()) return;\n"
B="    void endSession().then(() => router.navigate({ to: '/login', replace: true }));\n  });\n  // "
def cond(x): return (C,"    if (%s) return;\n"%x)
UNIT=[
('조건 없이 언제나 옮김',R,C,""),
('첫 PR의 조건(업무 캐시)',R,*cond("!taskCacheSession.userId")),
('확인은 언제나 넘김',R,*cond("checkingUser")),
('모르면 어떤 요청이든 넘김',R,*cond("!auth.hasUser()")),
('아는 사용자를 업무 캐시로 봄',R,*cond("checkingUser && !taskCacheSession.userId")),
('둘 중 하나면 넘김',R,*cond("checkingUser || !auth.hasUser()")),
('아는 사용자일 때 넘김',R,*cond("checkingUser && auth.hasUser()")),
('처리 전체 없음',R,C+B,"  });\n  // "),
('비우기만 함',R,C+B,C+"    void endSession();\n  });\n  // "),
('옮기기만 함',R,C+B,C+"    void router.navigate({ to: '/login', replace: true });\n  });\n  // "),
('언제나 확인이라고 알림',T,"checkingUser: isAuthRequest(input, [USER_CHECK])","checkingUser: true"),
('언제나 확인이 아니라고 알림',T,"checkingUser: isAuthRequest(input, [USER_CHECK])","checkingUser: false"),
('서버의 없음을 넘김',A,".filter(({ user }) => user !== null)",""),
('아무 행도 넘기지 않음',A,"user !== null)","user !== null && false)"),
]
CH=[
('첫 PR의 조건(업무 캐시)',R,*cond("!taskCacheSession.userId")),
('처리 전체 없음',R,C+B,"  });\n  // "),
('_app의 ssr 없음',G,"  ssr: isUserKnownToServer,\n",""),
('_app을 언제나 브라우저가 그림',G,"ssr: isUserKnownToServer","ssr: false"),
('첫 주소의 ssr 없음',I,"  ssr: isUserKnownToServer,\n",""),
('서버의 없음을 넘김',A,".filter(({ user }) => user !== null)",""),
('서버가 아무도 모름',K,"!== null","!== null && false"),
('판단이 거꾸로',K,"!== null","=== null"),
('_app의 표시 없음',G,"  pendingComponent: SessionCheck,\n",""),
('첫 주소를 언제나 브라우저가 그림',I,"ssr: isUserKnownToServer","ssr: false"),
('첫 주소의 표시 없음',I,"  pendingComponent: SessionCheck,\n",""),
]
kind,part=sys.argv[1],int(sys.argv[2]) if len(sys.argv)>2 else 0
unit=kind=='unit'
cmd='cd apps/web && bunx vitest run src/app/session-lost.test.ts src/entities/auth/server-cache.test.ts 2>&1' if unit else 'docker exec $(docker ps -q --filter publish=6379) redis-cli flushall >/dev/null; bun test ./scripts/signed-in-screens.test.ts 2>&1'
for n,(name,p,a,b) in enumerate(UNIT if unit else CH):
    if not unit and n%3!=part: continue
    old=open(p).read(); assert old.count(a)==1,(name,old.count(a)); open(p,'w').write(old.replace(a,b))
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True,errors='replace'); open(p,'w').write(old)
    print('CAUGHT' if r.returncode else 'SURVIVED',name,'|',' ## '.join(l.strip()[:150] for l in r.stdout.splitlines() if l.startswith('(fail)') or 'FAIL ' in l)[:1500],flush=True)
