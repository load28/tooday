import subprocess,os
A='src/platform/db/app-login.ts';C='src/platform/db/app-login-accounts.ts';J='src/migrate.ts'
M=[('기준',None,'',''),
('걸지 않기',A,"        connection limit ${sql.lit(APP_LOGIN_CONNECTION_LIMIT)}\n        password","        password"),
('새 계정에만',A,"        connection limit ${sql.lit(APP_LOGIN_CONNECTION_LIMIT)}\n        password","        ${rows.length === 0 ? sql`connection limit ${sql.lit(APP_LOGIN_CONNECTION_LIMIT)}` : sql``}\n        password"),
('-1 걸기',A,"        connection limit ${sql.lit(APP_LOGIN_CONNECTION_LIMIT)}","        connection limit -1"),
('1 작게',A,"        connection limit ${sql.lit(APP_LOGIN_CONNECTION_LIMIT)}","        connection limit ${sql.lit(APP_LOGIN_CONNECTION_LIMIT - 1)}"),
('쓰지 않는 계정 빼기',J,"    await limitExistingAppLogins(db);\n",""),
('한도가 없는 것만 고치기',A,"rolconnlimit <> ${APP_LOGIN_CONNECTION_LIMIT}","rolconnlimit < 0"),
('첫 계정만 고치기',A,"rolname in (${sql.join(APP_LOGINS)})","rolname = ${APP_LOGINS[0]}"),
('로그에서 한도 빼기',J,"      connectionLimit: APP_LOGIN_CONNECTION_LIMIT,\n",""),
('로그에 서버 값 대신 한도',J,"await serverMaxConnections(db)","APP_LOGIN_CONNECTION_LIMIT"),
('상수만 140',C,"= 150","= 140"),
]
for n,f,a,b in M:
    s=None
    if f:
        s=open(f).read(); assert s.count(a)>=1,n; open(f,'w').write(s.replace(a,b,1))
    r=subprocess.run(['bun','test','src/migrate.test.ts','src/platform/db/app-login.test.ts','src/owner-command.test.ts'],capture_output=True,text=True)
    o=r.stdout+r.stderr
    print('통과' if r.returncode==0 else '실패',n,[l[:110] for l in o.splitlines() if l.startswith('(fail)')][:4],[l for l in o.splitlines() if ' pass' in l][-1:],flush=True)
    if n=='기준' and r.returncode: print(o[-4000:])
    if s: open(f,'w').write(s)
