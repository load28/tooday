import subprocess
A='src/platform/db/app-login.ts'
M=[('기준','',''),
('막힌 로그인 열기',"alter role ${sql.id(user)} connection limit","alter role ${sql.id(user)} login connection limit"),
('맞아도 다시 쓰기'," and rolconnlimit <> ${APP_LOGIN_CONNECTION_LIMIT}",""),
('한도가 없는 것만',"rolconnlimit <> ${APP_LOGIN_CONNECTION_LIMIT}","rolconnlimit < 0"),
('첫 계정만',"rolname in (${sql.join(APP_LOGINS)})","rolname = ${APP_LOGINS[0]}"),
('부르지 않기',"  for (const { user } of rows) {","  for (const { user } of rows.slice(0, 0)) {")]
s=open(A).read()
for n,a,b in M:
    assert s.count(a)>=1; open(A,'w').write(s.replace(a,b) if a else s)
    r=subprocess.run(['bun','test','src/migrate.test.ts'],capture_output=True,text=True); o=r.stdout+r.stderr
    print('통과' if r.returncode==0 else '실패',n,sorted({l[6:].split(' [')[0][-60:] for l in o.splitlines() if l.startswith('(fail)')}),flush=True)
    if n=='기준' and r.returncode: print(o[-3000:])
