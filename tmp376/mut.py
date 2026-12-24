import re,subprocess,sys,json
A='apps/bff/src/modules/auth/adapters/'
FILES={'old':['sql.ts'],'new':['sql/users.ts','sql/refresh-tokens.ts']}
LOCK_WHERE="where id = (select user_id from refresh_tokens where session_id = ${sessionId} limit 1)"
M=[
('가입: 유니크 위반을 알아보지 못한다',"error.code === '23505'","error.code === '99999'"),
('가입 재시도: 가입 키를 보지 않는다',"\n      .where('signup_key', '=', signupKey)",""),
('로그인: 없는 이메일이면 검증을 건너뛴다',"const valid = await verifyPasswordUniformly(password, row?.password_hash ?? null, this.hasher);","const valid = row !== undefined && (await verifyPasswordUniformly(password, row.password_hash, this.hasher));"),
('비밀번호 재확인: 틀려도 통과',"if (!row || !(await this.hasher.verify(password, row.password_hash))) return null;\n    return { userId, version","if (!row) return null;\n    return { userId, version"),
('현재 비밀번호인지: 버전을 보지 않는다',"\n      .where(passwordVersion, '=', version)\n      .executeTakeFirst();\n    return row","\n      .executeTakeFirst();\n    return row"),
('비밀번호 교체: 버전을 보지 않는다',"\n        .where(passwordVersion, '=', version)\n        .returning(passwordVersion","\n        .returning(passwordVersion"),
('비밀번호 교체: 가입 키를 비우지 않는다',", signup_key: null })"," })"),
('비밀번호 교체: 무효화 시각을 쓰지 않는다',"password_hash: passwordHash, sessions_valid_after: new Date(validAfterSeconds * 1000), signup_key: null","password_hash: passwordHash, signup_key: null"),
('계정 삭제: 버전을 보지 않는다',"tx.deleteFrom('users').where('id', '=', userId).where(passwordVersion, '=', version)","tx.deleteFrom('users').where('id', '=', userId)"),
('무효화 시각: 모든 사용자에게 쓴다',"\n        .where('id', '=', userId)\n        .returning('id')","\n        .returning('id')"),
('세션 잠금: 사용자 행을 잠그지 않는다',"\n    for key share",""),
('세션 잠금: advisory 잠금을 잡지 않는다',"select pg_advisory_xact_lock(${SESSION_LOCK_NAMESPACE}, hashtext(${sessionId})) from users","select ${SESSION_LOCK_NAMESPACE}::int from users"),
('세션 잠금: advisory를 사용자 행보다 먼저 잡는다',"  const { rows } = await sql`\n    select pg_advisory_xact_lock(${SESSION_LOCK_NAMESPACE}, hashtext(${sessionId})) from users","  await sql`select pg_advisory_xact_lock(${SESSION_LOCK_NAMESPACE}, hashtext(${sessionId}))`.execute(tx);\n  const { rows } = await sql`\n    select id from users"),
('세션 잠금: 토큰 행부터 잠근다',"  const { rows } = await sql`\n    select pg_adv","  await sql`select 1 from refresh_tokens where session_id = ${sessionId} for update`.execute(tx);\n  const { rows } = await sql`\n    select pg_adv"),
('세션 잠금: 주기 작업과 같은 키 공간',"SESSION_LOCK_NAMESPACE = 7002","SESSION_LOCK_NAMESPACE = 7001"),
('회전: 세션 잠금 없이',"      if (!(await lockSession(tx, sessionId))) return null;\n",""),
('폐기: 세션 잠금 없이',"      if (!(await lockSession(tx, sessionId))) return;\n",""),
('폐기: 지운 뒤에 잠근다',"      if (!(await lockSession(tx, sessionId))) return;\n      await tx.deleteFrom('refresh_tokens').where('session_id', '=', sessionId).execute();\n","      await tx.deleteFrom('refresh_tokens').where('session_id', '=', sessionId).execute();\n      await lockSession(tx, sessionId);\n"),
('회전: 유예를 보지 않는다',"if (record?.superseded_at && now - record.superseded_at.getTime() < this.reuseGraceMs)","if (record?.superseded_at && now < 0)"),
('회전: 재사용이어도 세션을 두기',"        await tx.deleteFrom('refresh_tokens').where('session_id', '=', sessionId).execute();\n        reuse","        reuse"),
('회전: 재사용을 알리지 않는다',"if (reuse) onReuseDetected?.(reuse);",""),
('회전: 같은 키의 재시도에 답하지 않는다',"if (repeated) return toRefreshToken(repeated, current);",""),
('회전: 이미 회전된 행도 다시 표시한다',"\n        .where('superseded_at', 'is', null)\n        .returning('token_hash')","\n        .returning('token_hash')"),
('회전: 새 토큰의 씨앗을 남기지 않는다',"successor_seed: next.seed","successor_seed: null"),
('회전: 옛 행의 만료를 늘리지 않는다',", expires_at: new Date(rotated.expiresAt) })"," })"),
('만료: 만료를 보지 않는다',"unrotated.find((row) => !isRowExpired(row, now))","unrotated.find(() => now > 0)"),
('재시도: 이미 쓰인 새 토큰인지 보지 않는다',"hashRefreshToken(successor) === current.token_hash ? successor : null","current ? successor : null"),
('세션 찾기: 행이 없으면 토큰을 읽지 않는다',"row?.session_id ?? sessionIdOfToken(token)","row?.session_id ?? null"),
('모두 폐기: truncate 대신 delete',"truncate table refresh_tokens","delete from refresh_tokens"),
('청소: 절대 만료를 보지 않는다'," or absolute_expires_at <= ${now}",""),
('청소: 한도를 보지 않는다',"\n        limit ${limit}",""),
('사용자 전체 폐기: 첫 세션만',"for (const { session_id } of sessions)","for (const { session_id } of sessions.slice(0, 1))"),
('저장: 세션 시작 시각을 새로 쓴다',"session_created_at: new Date(token.sessionCreatedAt)","session_created_at: new Date()"),
]
def uuid(s): return re.sub(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{22}','<uuid>',s)
def names(out,kind='fail'):
    return sorted(uuid(re.sub(r' \[[\d.]+m?s\]$','',l.strip()))[7:] for l in re.sub(r'\x1b\[[0-9;]*m','',out).splitlines() if l.startswith(f'({kind})'))
def main():
    which,k,n,*scope=sys.argv[1:]; k,n=int(k),int(n)
    for i,(name,a,b) in enumerate(M):
        if i%n!=k: continue
        hit=[(f,open(A+f).read()) for f in FILES[which]]; hit=[(f,s) for f,s in hit if a in s]
        if len(hit)!=1 or hit[0][1].count(a)!=1: print(f'@@{which} '+json.dumps([i,name,'못 넣음',[f for f,_ in hit]],ensure_ascii=False)); continue
        f,s=hit[0]; open(A+f,'w').write(s.replace(a,b))
        try:
            r=subprocess.run(['timeout','-k','5','400','bun','test','--timeout','20000',*scope],cwd='apps/bff',capture_output=True,text=True,errors='replace')
        finally: open(A+f,'w').write(s)
        print(f'@@{which} '+json.dumps([i,name,'시간 초과' if r.returncode in(124,137) else r.returncode,names(r.stdout+r.stderr)],ensure_ascii=False),flush=True)
if __name__=='__main__': main()
