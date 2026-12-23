import re,subprocess,sys
side,part,parts=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]); turn=0; B='apps/bff/src/'; T=B+'platform/testing.ts'; A=B+'app.ts'; S=B+'platform/security-events.ts'; P=B+'platform/db/pool-lease.ts'; X=B+'app.test.ts'
FILES=['app.security','app','auth-abuse','modules/auth/password-limit','modules/auth/refresh-token-sweeper','modules/auth/session-cutoff-cache','modules/task/tombstone-sweeper','platform/db/audit-retention','platform/db/pool-lease','platform/log-throttle','platform/periodic-job','platform/rate-limit/failover','platform/security-events']
def run(files=FILES):
    out={}
    for f in files:
        r=subprocess.run(['bun','test','src/'+f+'.test.ts'],cwd='apps/bff',capture_output=True,text=True); o=r.stdout+r.stderr
        fails=sorted({re.sub(r' \[[0-9.]+m?s\]$','',l)[7:] for l in o.splitlines() if l.startswith('(fail)')})
        out[f]=(r.returncode,fails)
    return out
def mutate(name,edits,files=FILES,show=None):
    global turn
    turn+=1
    if turn%parts!=part or '경고 줄이는' not in name: return
    saved={}
    for path,rx,rep in edits:
        s=open(path).read(); saved.setdefault(path,s)
        n,c=re.subn(rx,lambda m:m.expand(rep),s,count=1,flags=re.S); assert c,(name,rx); open(path,'w').write(n)
    out=run(files)
    for p,s in saved.items(): open(p,'w').write(s)
    red={f:v for f,v in out.items() if v[0]}
    print(f"[{side}] {'잡음' if red else '못 잡음'} | {name} | 실패 {sum(len(v[1]) for v in red.values())} | {', '.join(f'{f}:{len(v[1])}' for f,v in red.items())}",flush=True)
    if show:
        for f,v in red.items():
            for t in v[1]:
                if re.search(show,t): print('     -',t,flush=True)
base=run(); print(f'[{side}] 기준',{f:v for f,v in base.items() if v[0]} or '모두 통과',flush=True)
MW=r'const app = new Hono\(\);'
def leak(level,expr): return r"const app = new Hono();\n  app.use('*', async (c, next) => {\n    %s\n    await next();\n  });"%expr.replace('LEVEL',level)
SECRET='로그에 없다|로그에는 없다|forbidden_origin|auth_logout_all|이메일·비밀번호는 없다|SSE 상한 초과도|비밀번호|토큰|평문'
APP=['app.security','app','auth-abuse']
for lv in ['info','warn','error']:
    mutate(f'쿠키와 인증 헤더를 {lv} 필드로 남김',[(A,MW,leak(lv,"log.LEVEL('leak', { cookie: c.req.header('cookie'), authorization: c.req.header('authorization') });"))],APP,SECRET)
    mutate(f'요청 본문을 {lv} 필드로 남김',[(A,MW,leak(lv,"log.LEVEL('leak', { body: await c.req.raw.clone().text() });"))],APP,SECRET)
mutate('쿠키와 인증 헤더를 info의 이름에 실음',[(A,MW,leak('info',"log.LEVEL(`leak ${c.req.header('cookie')} ${c.req.header('authorization')}`);"))],APP,SECRET)
mutate('응답 상한 때 info 한 줄을 더 남김',[(P,r"logger\.warn\('database_query_timeout'",r"logger.info('extra');\n        logger.warn('database_query_timeout'")])
mutate('연결을 빌릴 때마다 info를 남김',[(P,r"(function lease\([^\n]*\{\n)",r"\1  logger.info('extra');\n")])
mutate('연결을 빌릴 때마다 error를 남김',[(P,r"(function lease\([^\n]*\{\n)",r"\1  logger.error('extra');\n")])
mutate('보안 이벤트를 info로도 남김',[(S,r"log\.warn\(name",r"log.info('extra');\n  log.warn(name")])
mutate('보안 이벤트를 모두 info로 낮춤',[(S,r"log\.warn\(name",r"log.info(name")],show='T280|가입')
mutate('auth_signup만 info로 낮춤',[(S,r"log\.warn\(name",r"log[name === 'auth_signup' ? 'info' : 'warn'](name")],show='가입')
mutate('auth_login_succeeded만 info로 낮춤',[(S,r"log\.warn\(name",r"log[name === 'auth_login_succeeded' ? 'info' : 'warn'](name")],show='가입')
GUARD=r"if \(error\.code !== 'INTERNAL_SERVER_ERROR'\) return;"
mutate('모든 tRPC 오류를 error로 남김',[(A,GUARD,'')],show='T245|T247|가입')
mutate('tRPC 내부 오류를 warn으로 낮춤',[(A,r"log\.error\('trpc_internal_error'",r"log.warn('trpc_internal_error'")],show='가입')
mutate('tRPC 내부 오류를 남기지 않음',[(A,GUARD,'if (error) return;')],show='가입')
mutate('경고 줄이는 도구가 info로 남김',[(B+'platform/log-throttle.ts',r"logger\.warn\(event",r"(logger as never as { info: typeof logger.warn }).info(event")])
if side=='new':
    R=r"lines\.push\(\{ level, message, fields \}\)"
    for a,b in [('info','warn'),('warn','info'),('warn','error'),('error','warn'),('error','info'),('info','error')]:
        mutate(f'도구가 {a}를 {b}로 적음',[(T,rf"{a}: record\('{a}'\)",f"{a}: record('{b}')")])
    for a in ['info','warn','error']: mutate(f'도구가 {a}를 버림',[(T,rf"{a}: record\('{a}'\)",f"{a}: () => {{}}")])
    mutate('도구가 아무것도 적지 않음',[(T,R,'undefined')])
    mutate('도구가 필드를 버림',[(T,R,'lines.push({ level, message })')])
    mutate('도구가 error의 필드만 버림',[(T,R,"lines.push(level === 'error' ? { level, message } : { level, message, fields })")])
    mutate('도구가 info의 필드만 버림',[(T,R,"lines.push(level === 'info' ? { level, message } : { level, message, fields })")])
    mutate('도구가 첫 줄만 적음',[(T,R,'(lines.length === 0 && lines.push({ level, message, fields }))')])
    mutate('도구가 앞에 끼워 넣음',[(T,R,'lines.unshift({ level, message, fields })')])
    mutate('도구가 같은 이름을 한 번만 적음',[(T,R,'(!lines.some((line) => line.message === message) && lines.push({ level, message, fields }))')])
    mutate('도구의 기록을 모두가 함께 씀',[(T,r"export function recordingLogger\(\) \{\n(  const lines[^\n]*\n)",r"\1export function recordingLogger() {\n")])
    NAMES=(X,r"const logged = \(\) => lines\.map\(\(\{ level, message \}\) => `\$\{level\} \$\{message\}`\);","const logged = () => lines.map(({ message }) => `${message.startsWith('trpc') ? 'error' : 'warn'} ${message}`);")
    mutate('시안처럼 이름만 비교 + auth_signup만 info로',[NAMES,(S,r"log\.warn\(name",r"log[name === 'auth_signup' ? 'info' : 'warn'](name")],['app'],'가입')
    mutate('시안처럼 이름만 비교 + 내부 오류를 warn으로',[NAMES,(A,r"log\.error\('trpc_internal_error'",r"log.warn('trpc_internal_error'")],['app'],'가입')
    mutate('openSignedIn이 warn을 봄',[(X,r"level === 'error'\);\n    const app",r"level === 'warn');\n    const app")],['app'],'T245|T247')
