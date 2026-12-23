import subprocess
R='apps/bff/src/'; A='modules/auth/router.ts'; C='trpc/context.ts'
RET="retryIdempotent(() => refreshTokens.revoke(presented), retryWindow)"
V="const claims = accessToken ? await accessTokens.verify(accessToken) : null;"
L=[
('쿠키만 다시 안 함',A,"await "+RET,"await (ctx.refreshToken ? refreshTokens.revoke(presented) : "+RET+")"),
('본문만 다시 안 함',A,"await "+RET,"await (ctx.refreshToken ? "+RET+" : refreshTokens.revoke(presented))"),
('네이티브만 다시 함',A,"await "+RET,"await (ctx.isNativeClient ? "+RET+" : refreshTokens.revoke(presented))"),
('액세스 쿠키를 안 봄',C,V,V.replace("accessToken ?","accessToken && c.req.header('Authorization') ?")),
('헤더를 안 봄',C,V,V.replace("accessToken ?","accessToken && !c.req.header('Authorization') ?")),
]
def run(n):
    o=subprocess.run('cd apps/bff && bun test src/session-store-outage.test.ts src/auth-abuse.test.ts 2>&1',shell=True,capture_output=True,text=True,errors='replace').stdout
    f=sorted({l[7:].split(' [')[0] for l in o.splitlines() if l.startswith('(fail)')})
    print(f'## {"잡음" if f else "살아남음"} {n}: {f if f else [l for l in o.splitlines() if l.endswith((" pass"," fail"))]}',flush=True)
run('기준')
for n,p,a,b in L:
    s=open(R+p).read(); assert s.count(a)==1,n
    open(R+p,'w').write(s.replace(a,b)); run(n); open(R+p,'w').write(s)
