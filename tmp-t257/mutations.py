import subprocess, re, sys
C='src/platform/db/close-app-login.ts'; O='src/owner-command.ts'; A='src/platform/db/app-login.ts'
GRANT="  await sql`grant ${sql.id(user)} to current_user`.execute(db);\n"
PERF="        perform pg_terminate_backend(pid) from pg_stat_activity where usename = ${sql.lit(user)};\n"
WAIT="  await sql`select pg_terminate_backend(pid, ${sql.lit(SESSION_END_TIMEOUT_MS)}) ${sessions}`.execute(db);\n"
M=[
 ('다시 시도 없애기',C,"DENY_LOGIN_ATTEMPTS = 10","DENY_LOGIN_ATTEMPTS = 1"),
 ('두 번만 시도',C,"DENY_LOGIN_ATTEMPTS = 10","DENY_LOGIN_ATTEMPTS = 2"),
 ('잠금 시간 초과만 다시 시도',C,"if (attempts === 1) throw","if (attempts === 1 || (error as { code?: string }).code !== '55P03') throw"),
 ('신호와 nologin을 두 문장으로',C,[(PERF,""),("    await sql`\n      do","    await sql`select pg_terminate_backend(pid) from pg_stat_activity where usename = ${user}`.execute(db);\n    await sql`\n      do")],None),
 ('다시 시도를 블록 안으로',C,[("DENY_LOGIN_ATTEMPTS = 10","DENY_LOGIN_ATTEMPTS = 1"),("do $$ begin\n","do $$ begin for i in 1..10 loop begin\n"),(" nologin;\n      end $$"," nologin; exit; exception when others then if i = 10 then raise; end if; end; end loop;\n      end $$")],None),
 ('신호 빼기(nologin을 먼저)',C,PERF,""),
 ('grant를 막기 뒤로',C,[(GRANT,""),(WAIT,GRANT+WAIT)],None),
 ('grant 빼기',C,GRANT,""),
 ('nologin 빼기',C,"        alter role ${sql.id(user)} nologin;\n",""),
 ('끝나기를 기다리지 않기',C,"pg_terminate_backend(pid, ${sql.lit(SESSION_END_TIMEOUT_MS)})","pg_terminate_backend(pid)"),
 ('기다리는 단계 빼기',C,WAIT,""),
 ('블록 뒤에 세기',C,[("  const open = await sql`select pid ${sessions}`.execute(db);\n",""),("  await denyLogin(db, user);\n","  await denyLogin(db, user);\n  const open = await sql`select pid ${sessions}`.execute(db);\n")],None),
 ('모든 앱 계정의 세션 끝내기',C,"where usename = ${sql.lit(user)}","where usename like 'tooday_app%'"),
 ('남은 세션 무시',C,"if (remaining.rows.length > 0)","if (remaining.rows.length < 0)"),
 ('drop owned 빼기',C,"  await sql`drop owned by ${sql.id(user)}`.execute(db);\n",""),
 ('drop role 빼기',C,"  await sql`drop role ${sql.id(user)}`.execute(db);\n",""),
 ('막지 않고 지우기만',C,"const blocked = await blockAppLogin(db, user);","const blocked = { endedSessions: 1 };"),
]
def run():
    r=subprocess.run("timeout 170 bun test src/owner-command.test.ts",shell=True,capture_output=True,text=True); o=r.stdout+r.stderr
    p=re.search(r'(\d+) pass',o); f=re.search(r'(\d+) fail',o)
    return r.returncode,(p and p[1]),(f and f[1])
print('base',run())
shard=int(sys.argv[1])
for n,f,a,b in M[shard::4]:
    s=open(f).read()
    t=s
    for x,y in (a if isinstance(a,list) else [(a,b)]):
        if x not in t: print('MISS',n)
        t=t.replace(x,y,1)
    open(f,'w').write(t); print(n,run(),flush=True); open(f,'w').write(s)
