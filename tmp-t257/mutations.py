import subprocess, re, sys
C='src/platform/db/close-app-login.ts'; O='src/owner-command.ts'; A='src/platform/db/app-login.ts'
GRANT="  await sql`grant ${sql.id(user)} to current_user`.execute(db);\n"
M=[
 ('세션을 끝낸 뒤 grant',C,[(GRANT,""),("  const remaining",GRANT+"  const remaining")],None),
 ('소유자 대신 앱의 주소로 붙기',O,"url: loadDatabaseUrl()","url: process.env.APP_DATABASE_URL ?? loadDatabaseUrl()"),
 ('nologin 빼기',C,"  await sql`alter role ${sql.id(user)} nologin`.execute(db);\n",""),
 ('grant 빼기',C,GRANT,""),
 ('세션을 끝내지 않기',C,"select pg_terminate_backend(pid, ${sql.lit(SESSION_END_TIMEOUT_MS)})","select pid"),
 ('모든 앱 계정의 세션 끝내기',C,"where usename = ${user}","where usename like 'tooday_app%'"),
 ('남은 세션 무시',C,"if (remaining.rows.length > 0)","if (remaining.rows.length < 0)"),
 ('기다리지 않고 끝내기',C,"pg_terminate_backend(pid, ${sql.lit(SESSION_END_TIMEOUT_MS)})","pg_terminate_backend(pid)"),
 ('drop owned 빼기',C,"  await sql`drop owned by ${sql.id(user)}`.execute(db);\n",""),
 ('drop role 빼기',C,"  await sql`drop role ${sql.id(user)}`.execute(db);\n",""),
 ('막지 않고 지우기만',C,"const blocked = await blockAppLogin(db, user);","const blocked = { endedSessions: 1 };"),
 ('앱이 쓰는 계정 검사 빼기',O,"if (loadAppLogin()?.user === user)","if (loadAppLogin()?.user === '')"),
 ('앱이 쓰는 계정 검사를 지운 뒤에',O,[("  const { endedSessions } = await dropAppLogin(db, user);\n",""),("  if (loadAppLogin()","  const { endedSessions } = await dropAppLogin(db, user);\n  if (loadAppLogin()")],None),
 ('tooday_app도 받기',A,"['tooday_app_1', 'tooday_app_2'] as const","['tooday_app_1', 'tooday_app_2', 'tooday_app'] as const"),
 ('아무 이름이나 받기',O,"v.literal('drop-app-login'), v.picklist(APP_LOGINS)","v.literal('drop-app-login'), v.string() as never"),
 ('모든 사용자의 기록',O,"    .where('user_id', '=', userId)\n",""),
 ('시간순 빼기',O,"    .orderBy('occurred_at')\n",""),
 ('조회 기록 안 남기기',O,"  logSecurityEvent(logger, 'audit_events_read_by_operator'","  if (!events) logSecurityEvent(logger, 'audit_events_read_by_operator'"),
 ('id를 넣은 글자 그대로',O,", v.toLowerCase()",""),
 ('실패해도 0',O,"  process.exitCode = 1;\n",""),
 ('쓰임 오류에도 0',O,"  process.exit(1);\n","  process.exit(0);\n"),
 ('block이 drop까지',O,"await blockAppLogin(db, user)","await dropAppLogin(db, user)"),
 ('drop이 막기만',O,"await dropAppLogin(db, user)","await blockAppLogin(db, user)"),
 ('인자 수를 보지 않기',O,"v.strictTuple([v.literal('drop-app-login')","v.tuple([v.literal('drop-app-login')"),
]
def run():
    r=subprocess.run("bun test src/owner-command.test.ts",shell=True,capture_output=True,text=True); o=r.stdout+r.stderr
    p=re.search(r'(\d+) pass',o); f=re.search(r'(\d+) fail',o)
    return r.returncode,(p and p[1]),(f and f[1])
print('base',run())
for n,f,a,b in M:
    s=open(f).read()
    t=s
    for x,y in (a if isinstance(a,list) else [(a,b)]):
        if x not in t: print('MISS',n)
        t=t.replace(x,y,1)
    open(f,'w').write(t); print(n,run(),flush=True); open(f,'w').write(s)
