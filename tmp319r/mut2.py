import subprocess
S='apps/bff/src/modules/auth/adapters/sql.ts'
L="    return lastTokens.some((row) => !isRowExpired(row, now));"
MUT=[
('any row counts',"      .where('superseded_at', 'is', null)\n      .execute();","      .execute();"),
('expiry ignored',L,"    return lastTokens.some((row) => now > 0 && !!row && !!isRowExpired);"),
('first row absent is live',L,"    return !lastTokens.some((row) => isRowExpired(row, now));"),
('every',L,"    return lastTokens.every((row) => !isRowExpired(row, now));"),
('inverted',L,"    return lastTokens.some((row) => isRowExpired(row, now));"),
('absolute only',L,"    return lastTokens.some((row) => row.absolute_expires_at.getTime() > now);"),
('session ignored',"      .where('session_id', '=', sessionId)\n      .where('superseded_at', 'is', null)\n      .execute();","      .where('superseded_at', 'is', null)\n      .execute();"),
('isRowExpired: idle ignored',"expiresAt: row.expires_at.getTime(), absoluteExpiresAt: row.absolute","expiresAt: row.absolute_expires_at.getTime(), absoluteExpiresAt: row.absolute"),
('isRowExpired: absolute ignored (rows never exceed it)',"absoluteExpiresAt: row.absolute_expires_at.getTime() },\n    now","absoluteExpiresAt: row.expires_at.getTime() },\n    now"),
('rotate ignores expiry',"const expired = isRowExpired(row, now);","const expired = isRowExpired(row, 0);"),
]
for n,a,b in MUT:
    s=open(S).read()
    if s.count(a)!=1: print('## BADPATTERN',n,s.count(a)); continue
    open(S,'w').write(s.replace(a,b))
    p=subprocess.run('cd apps/bff && NO_COLOR=1 bun test src/modules/auth/adapters/adapters.test.ts',shell=True,capture_output=True,text=True); open(S,'w').write(s)
    f=[l for l in (p.stdout+p.stderr).splitlines() if l.startswith('(fail)')]
    print('##','CAUGHT' if f else 'SURVIVED',n,'|',f[0][:130] if f else '',flush=True)
