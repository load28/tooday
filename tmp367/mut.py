import subprocess,sys,os,xml.etree.ElementTree as E,collections,re,time
A='apps/bff/src/'; AR=A+'modules/auth/router.ts'; TR=A+'modules/task/router.ts'; SE=A+'sync-events.ts'; AP=A+'app.ts'
MT=A+'modules/task/adapters/memory/'; S='packages/shared/src/'
M=[
('signup-login-no-cookie',AR,"    ctx.setAuthCookies(tokens);\n    return ctx.isNativeClient ? { user","    return ctx.isNativeClient ? { user"),
('signup-no-resume',AR,"await signInWith(ctx, await users.verifySignup(input), emailHash)","await signInWith(ctx, null, emailHash)"),
('signup-no-event',AR,"        ctx.securityEvent('auth_signup', { userId: created.id, emailHash });\n",""),
('anonymous-401',AR,"        return { user: null };","        throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED);"),
('refresh-no-clear',AR,"        ctx.clearAuthCookies();\n        throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED);\n      }\n      const tokens = await tokenPairFor(session);\n      ctx.setAuthCookies(tokens);\n      return ctx.isNativeClient ? { ok: true, ...tokens }","        throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED);\n      }\n      const tokens = await tokenPairFor(session);\n      ctx.setAuthCookies(tokens);\n      return ctx.isNativeClient ? { ok: true, ...tokens }"),
('refresh-key-ignored',AR,"input.refreshKey ?? crypto.randomUUID()","crypto.randomUUID()"),
('logout-no-revoke',AR,"refreshTokens.revoke(presented)","Promise.resolve(presented)"),
('password-no-revoke-all',AR,"        await refreshTokens.revokeAllForUser(ctx.userId);\n",""),
('password-same-allowed',AR,"if (input.newPassword === input.currentPassword)","if (input.newPassword === '')"),
('reauth-no-limit',AR,"    await ctx.rateLimit('reauthUser', ctx.userId, path, ctx.userId);\n",""),
('logout-all-no-event',AR,"      ctx.securityEvent('auth_logout_all', { userId: ctx.userId });\n",""),
('delete-no-clear',AR,"      ctx.clearAuthCookies();\n      // 삭제 뒤에도","      // 삭제 뒤에도"),
('cutoff-off',A+'modules/auth/session-cutoff.ts',"return (issuedSeconds ?? 0) < cutoffSeconds;","return false;"),
('cutoff-same-second',A+'modules/auth/session-cutoff.ts',"return (issuedSeconds ?? 0) < cutoffSeconds;","return (issuedSeconds ?? 0) <= cutoffSeconds;"),
('memory-reuse-keeps-session',A+'modules/auth/adapters/memory.ts',"      this.revokeSession(current.sessionId);\n",""),
('audit-off',A+'platform/db/audit.ts',"if (changed !== undefined) {","if (changed !== undefined && event === 'auth_signup') {"),
('create-any-project',TR,"if (input.projectId !== null)","if (input.projectId === '')"),
('project-detail-no-guard',TR,"throw new DomainError(DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND)","throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND)"),
('delete-no-signal',TR,"      await tasks.remove({ userId: ctx.userId, id: input.id });\n      sync.notify(ctx.userId);\n","      await tasks.remove({ userId: ctx.userId, id: input.id });\n"),
('insights-window',A+'modules/task/insights.ts',"current: { from: addDays(today, -days), to: addDays(today, -1) }","current: { from: addDays(today, -days), to: today }"),
('insights-delta',A+'modules/task/insights.ts',"const MIN_PREV_SAMPLE = 5;","const MIN_PREV_SAMPLE = 500;"),
('memory-unsorted',MT+'tasks.ts',"return a.date.localeCompare(b.date) || a.startAt.localeCompare(b.startAt);","return b.date.localeCompare(a.date);"),
('memory-project-quota',MT+'projects.ts',"quota: this.quota,","quota: this.quota + 1,"),
('memory-task-quota',MT+'tasks.ts',"quota: this.quota,","quota: this.quota + 1,"),
('changes-no-more',MT+'sync-reader.ts',"hasMore: pageEnd !== undefined","hasMore: false"),
('sse-no-recheck',SE,"      if (!(await isSessionStillLive())) break;\n",""),
('sse-fixed-retry',SE,"SSE_RECONNECT_MIN_MS + Math.floor(Math.random() * SSE_RECONNECT_SPREAD_MS)","SSE_RECONNECT_MIN_MS"),
('sse-fixed-lifetime',SE,"return maxLifetimeMs - Math.floor(Math.random() * maxLifetimeMs * SSE_LIFETIME_JITTER_RATIO);","return maxLifetimeMs;"),
('ready-200',AP,"report.ready ? 200 : 503","200"),
('ready-cacheable',AP,"    c.header('Cache-Control', 'no-store');\n",""),
('unhandled-no-stack',AP,"      stack: error instanceof Error ? error.stack : undefined,\n",""),
('cache-batch',A+'trpc/cache.ts',"paths.every((path)","paths.some((path)"),
('cache-errors',A+'trpc/cache.ts',"    errors.length === 0 &&\n",""),
('title-201',S+'task.ts',"v.maxLength(TASK_TITLE_MAX_LENGTH)","v.maxLength(TASK_TITLE_MAX_LENGTH + 1)"),
('range-any',S+'task.ts',"days >= 0 && days <= TASK_RANGE_MAX_DAYS","days <= TASK_RANGE_MAX_DAYS"),
('id-any',S+'fields.ts',"v.uuid('id는 UUID 형식이어야 합니다'), ",""),
('id-case',S+'fields.ts',", v.toLowerCase()",""),
('nul-allowed',S+'text.ts',"v.excludes('\\u0000', ","v.excludes('\\u0000\\u0000\\u0000', "),
]
def check():
    for n,f,a,b in M:
        c=open(f).read().count(a)
        assert c==1,(n,f,c)
    assert len({m[0] for m in M})==len(M)
NEW='app auth-signup auth-session auth-refresh account-protection account-audit task request-input task-sync task-insights'.split()
def run(files,out):
    if os.path.exists(out): os.remove(out)
    subprocess.run(['bun','test',*files,'--reporter=junit','--reporter-outfile='+out],cwd='apps/bff',stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    r=E.parse(out).getroot(); al=collections.Counter(); bad=collections.Counter()
    for t in r.iter('testcase'):
        al[t.get('name')]+=1
        if t.find('failure') is not None or t.find('error') is not None: bad[t.get('name')]+=1
    return al,bad
def compare(n):
    o,ob=run(['./src/zz-old-app.test.ts'],'/tmp/o.xml'); w,wb=run([f'./src/{x}.test.ts' for x in NEW],'/tmp/w.xml')
    same='SAME' if o==w and ob==wb else 'DIFF'
    print(f'{n}: tests {sum(o.values())}/{sum(w.values())} failed {sum(ob.values())}/{sum(wb.values())} {same}',flush=True)
    if same=='DIFF': print('   only old',dict(ob-wb),'only new',dict(wb-ob),flush=True)
if __name__=='__main__':
    check()
    if len(sys.argv)>1:
        k,n=int(sys.argv[1]),int(sys.argv[2])
        if k==0: compare('none')
        for name,f,a,b in M[k::n]:
            s=open(f).read(); open(f,'w').write(s.replace(a,b))
            try: compare(name)
            finally: open(f,'w').write(s)
