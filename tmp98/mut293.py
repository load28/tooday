import subprocess
B='apps/bff/src/';W='apps/web/src/'
L=B+'modules/auth/session-liveness.ts'
bff='cd apps/bff && bun test src/session-store-outage.test.ts src/modules/auth/session-liveness.test.ts src/modules/auth/session-cutoff-cache.test.ts 2>&1'
web='cd apps/web && bunx vitest run src/app/trpc.test.ts src/router.test.ts 2>&1'
M=[
('확인 못 하면 들여보냄',[(L,"return { status: 'unverifiable' };","return { status: 'live', claims };")],bff),
('확인 못 하면 옛 401',[(L,"return { status: 'unverifiable' };","return { status: 'rejected' };")],bff),
('폐기된 세션도 503',[(L,"claims } : { status: 'rejected' };\n  } catch","claims } : { status: 'unverifiable' };\n  } catch")],bff),
('토큰이 틀려도 503',[(L,"{ claims, ...deps }) : { status: 'rejected' }","{ claims, ...deps }) : { status: 'unverifiable' }")],bff),
('조회·쓰기만 고침',[(B+'trpc/init.ts',"ctx.hasCredential) throw notSignedIn(ctx)","ctx.hasCredential) throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED)")],bff),
('사용자 확인만 고침',[(B+'trpc/init.ts',"if (!userId) throw notSignedIn(ctx)","if (!userId) throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED)")],bff),
('SSE는 옛 401',[(B+'modules/auth/middleware.ts',"session.status === 'unverifiable'","false")],bff),
('SSE 핑이 확인 못 해도 이어 감',[(B+'modules/auth/middleware.ts',".status === 'live',",".status !== 'rejected',")],bff),
('컨텍스트에서 던짐(공개 조회·로그인까지 막힘)',[(B+'trpc/context.ts',"    const userId = session.status","    if (session.status === 'unverifiable') throw new Error('x');\n    const userId = session.status")],bff),
('쿠키를 지움',[(B+'trpc/init.ts',"  if (!ctx.userId && ctx.hasCredential) throw","  if (!ctx.userId && ctx.hasCredential) ctx.clearAuthCookies();\n  if (!ctx.userId && ctx.hasCredential) throw")],bff),
('웹은 옛 401을 돌려줌',[(W+'app/trpc.ts',"const refreshed = await refreshSession();","let refreshed: boolean; try { refreshed = await refreshSession(); } catch { return unauthorized; }")],web),
('웹은 한도(429)만 옛대로',[(W+'app/trpc.ts',"const refreshed = await refreshSession();","let refreshed: boolean; try { refreshed = await refreshSession(); } catch (e) { if (e instanceof RefreshThrottledError) return unauthorized; throw e; }")],web),
('웹은 알 수 없으면 세션 상실',[(W+'app/trpc.ts',"await refreshSession();\n  if (init","await refreshSession().catch(() => false);\n  if (init")],web),
]
for name,edits,cmd in [m for m in M if m[2]==web or '핑' in m[0] or '쿠키' in m[0]]:
    olds={p:open(p).read() for p,_,_ in edits}
    for p,a,b in edits:
        s=open(p).read(); assert a in s,(name,a); open(p,'w').write(s.replace(a,b,1))
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True)
    for p,s in olds.items(): open(p,'w').write(s)
    f=[l.strip()[:120] for l in r.stdout.splitlines() if l.startswith('(fail)') or l.strip().startswith('FAIL')]
    print('CAUGHT' if r.returncode else 'SURVIVED',name,'|',len(f),'|',' ## '.join(f[:3]),flush=True)
