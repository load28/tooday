import re,subprocess,sys
part,parts=int(sys.argv[1]),int(sys.argv[2])
B='apps/bff/src/'; BASE='a22bf150'
FILES=['app.security','app','auth-abuse','modules/auth/password-limit','modules/auth/refresh-token-sweeper','modules/auth/session-cutoff-cache','modules/task/tombstone-sweeper','platform/db/audit-retention','platform/db/pool-lease','platform/log-throttle','platform/periodic-job','platform/rate-limit/failover','platform/security-events']
paths=[B+f+'.test.ts' for f in FILES]
new={p:open(p).read() for p in paths}
old={p:subprocess.run(['git','show',f'{BASE}:{p}'],capture_output=True,text=True,check=True).stdout for p in paths}
def put(d):
    for p,s in d.items(): open(p,'w').write(s)
def run():
    r=subprocess.run(['bun','test']+['./src/'+f+'.test.ts' for f in FILES],cwd='apps/bff',capture_output=True,text=True)
    o=r.stdout+r.stderr
    f={re.sub(r' \[[0-9.]+m?s\]$','',l)[7:] for l in o.splitlines() if l.startswith('(fail)')}
    n=re.search(r'Ran (\d+) tests',o)
    return f,(n.group(1) if n else '?')
def both():
    put(old); a=run(); put(new); b=run(); return a,b
A=B+'app.ts';S=B+'platform/security-events.ts';P=B+'platform/db/pool-lease.ts';T=B+'platform/log-throttle.ts';L=B+'platform/logging.ts';J=B+'platform/periodic-job.ts';W=B+'modules/auth/refresh-token-sweeper.ts';K=B+'platform/testing.ts'
QT=r"logger\.warn\('database_query_timeout', \{ timeoutMs: error\.timeoutMs \}\);"
SEC=r"log\.warn\(name, \{ category: 'security', \.\.\.present \}\);"
THR=r"logger\.warn\(event, \{ \.\.\.fields, suppressed: window\?\.suppressed \?\? 0 \}\);"
INT=r"log\.error\('trpc_internal_error', "
APP=r"const app = new Hono\(\);|const app = new Hono<[^\n]*>\(\);"
def leak(lv): return r"\g<0>\n  app.use('*', async (c, next) => {\n    await next();\n    const text = (c.res.headers.get('content-type') ?? '').includes('json') ? await c.res.clone().text() : '';\n    log.%s('late', { sent: `${c.req.header('cookie')} ${c.req.header('authorization')}`, answer: text });\n  });"%lv
def leakin(lv): return r"\g<0>\n  app.use('*', async (c, next) => {\n    log.%s('early', { body: c.req.method === 'POST' ? await c.req.raw.clone().text() : '' });\n    await next();\n  });"%lv
M=[
('응답 상한 warn을 error로',P,QT,"logger.error('database_query_timeout', { timeoutMs: error.timeoutMs });"),
('응답 상한 warn을 info로',P,QT,"logger.info('database_query_timeout', { timeoutMs: error.timeoutMs });"),
('응답 상한 필드를 버림',P,QT,"logger.warn('database_query_timeout');"),
('응답 상한 warn을 두 번',P,QT,r"\g<0>\g<0>"),
('쿼리가 실패할 때마다 error를 더 남김',P,r"\} catch \(error\) \{",r"\g<0> logger.error('extra');"),
('이미 버린 연결에 쿼리가 오면 info를 더 남김',P,r"if \(brokenBy\) throw",r"if (brokenBy) logger.info('extra');\n    \g<0>"),
('보안 이벤트 warn을 error로',S,SEC,"log.error(name, { category: 'security', ...present });"),
('보안 이벤트 warn을 두 번',S,SEC,r"\g<0>\g<0>"),
('보안 이벤트를 error로도 남김',S,SEC,r"\g<0>log.error(name, { category: 'security', ...present });"),
('보안 이벤트의 category를 버림',S,SEC,"log.warn(name, { ...present });"),
('auth_login_succeeded만 error로',S,SEC,"log[name === 'auth_login_succeeded' ? 'error' : 'warn'](name, { category: 'security', ...present });"),
('경고 줄이는 도구가 error로 남김',T,THR,"(logger as any).error(event, { ...fields, suppressed: window?.suppressed ?? 0 });"),
('경고 줄이는 도구가 두 번 남김',T,THR,r"\g<0>\g<0>"),
('경고 줄이는 도구가 호출자 필드를 버림',T,THR,"logger.warn(event, { suppressed: window?.suppressed ?? 0 });"),
('건너뛴 경고를 info로 남김',T,r"window\.suppressed \+= 1;",r"\g<0> (logger as any).info?.(event, fields);"),
('경고를 남길 때 info도 남김',T,THR,r"\g<0> (logger as any).info?.(event, fields);"),
('tRPC 내부 오류를 두 번',A,INT,r"log.error('trpc_internal_error', {}); \g<0>"),
('tRPC 내부 오류를 info로',A,INT,"log.info('trpc_internal_error', "),
('처리되지 않은 오류를 warn으로',A,r"log\.error\('unhandled_error'","log.warn('unhandled_error'"),
('요청 로그를 warn으로',L,r"log\.info\('request'","log.warn('request'"),
('응답 본문과 인증 헤더를 info로 흘림',A,APP,leak('info')),
('응답 본문과 인증 헤더를 warn으로 흘림',A,APP,leak('warn')),
('응답 본문과 인증 헤더를 error로 흘림',A,APP,leak('error')),
('요청 본문을 info로 흘림',A,APP,leakin('info')),
('요청 본문을 error로 흘림',A,APP,leakin('error')),
('토큰 정리 로그를 warn으로',W,r"logger\.info\(","logger.warn("),
]
R=r"lines\.push\(\{ level, message, fields \}\)"
TOOL=[('도구가 아무것도 적지 않음',R,'undefined'),('도구가 warn과 error를 맞바꿈',R,"lines.push({ level: level === 'warn' ? 'error' : level === 'error' ? 'warn' : level, message, fields })"),('도구가 warn의 필드만 버림',R,"lines.push(level === 'warn' ? { level, message } : { level, message, fields })"),('도구가 마지막 줄만 남김',R,'lines.splice(0, lines.length, { level, message, fields })'),('도구가 같은 줄을 두 번 적음',R,'lines.push({ level, message, fields }, { level, message, fields })')]
(a,na),(b,nb)=both(); print('기준 | 옛',len(a),na,'| 새',len(b),nb,a|b,flush=True)
for i,(name,p,rx,rep) in enumerate(M):
    if i%parts!=part: continue
    s=open(p).read(); n,c=re.subn(rx,rep,s,flags=re.S)
    if not c: print('!! 적용 안 됨',name,flush=True); continue
    open(p,'w').write(n); (a,_),(b,_)=both(); open(p,'w').write(s)
    lost=a-b; gain=b-a
    print(f"{'!! 잃음' if lost else ('둘 다 못 잡음' if not a and not b else '유지')} | {name} | 적용 {c} | 옛 {len(a)} 새 {len(b)} | 잃은 것 {sorted(lost)}",flush=True)
    for t in sorted(gain)[:40]: print('     + ',t,flush=True)
    if '흘림' in name:
        for t in sorted(b): print('     = ',t,flush=True)
for i,(name,rx,rep) in enumerate(TOOL):
    if i%parts!=part: continue
    s=open(K).read(); n,c=re.subn(rx,lambda m:rep,s); assert c
    open(K,'w').write(n); f,_=run(); open(K,'w').write(s)
    print(f"도구 | {name} | 실패 {len(f)}",flush=True)
    for t in sorted(f): print('     = ',t,flush=True)
