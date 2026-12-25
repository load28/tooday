import re,subprocess,sys,json,os
A='apps/bff/src/modules/auth/adapters/'
FILES={'old':['memory.ts','sql/users.ts','sql/refresh-tokens.ts','adapters.test.ts'],'new':['memory/users.ts','memory/refresh-tokens.ts','sql/users.ts','sql/refresh-tokens.ts','stores.fixture.ts']}
SCOPE={'old':['adapters.test.ts','sql/users.test.ts','sql/refresh-tokens.test.ts'],'new':['users.test.ts','refresh-tokens.test.ts','sql/users.test.ts','sql/refresh-tokens.test.ts']}
U="    if (this.idByEmail.has(normalizedEmail)) {\n      throw new DomainError(DOMAIN_ERROR_CODES.EMAIL_TAKEN);\n    }\n"
M=[
('사용자 가입: 앞의 중복 확인을 뺀다',U+"    const record",'    const record'),
('사용자 가입: 해시 뒤의 중복 확인을 뺀다',U+"    this.byId.set",'    this.byId.set'),
('사용자 가입: 이메일을 정규화하지 않는다','const normalizedEmail = normalizeEmail(email);','const normalizedEmail = email;'),
('사용자 가입: 가입 키를 저장하지 않는다','signupKey: signupKey ?? null,','signupKey: null,'),
('사용자 가입: 감사 기록이 없다',"    this.auditEvents.push({ event: 'auth_signup', userId: record.id, requestId });\n",''),
('사용자 가입 재시도: 가입 키를 견주지 않는다','if (!record || signupKey === undefined || record.signupKey !== signupKey) return null;','if (!record) return null;'),
('사용자 가입 재시도: 비밀번호를 견주지 않는다','if (!(await this.hasher.verify(password, passwordHash))) return null;','await this.hasher.verify(password, passwordHash);'),
('사용자 가입 재시도: 이메일을 정규화하지 않는다',"this.byId.get(this.idByEmail.get(normalizeEmail(email)) ?? '')","this.byId.get(this.idByEmail.get(email) ?? '')"),
('사용자 로그인: 없는 이메일이면 검증을 건너뛴다','const valid = await verifyPasswordUniformly(password, passwordHash, this.hasher);','const valid = passwordHash !== null && (await verifyPasswordUniformly(password, passwordHash, this.hasher));'),
('사용자 로그인: 이메일을 정규화하지 않는다','const id = this.idByEmail.get(normalizeEmail(email));','const id = this.idByEmail.get(email);'),
('사용자 로그인: 틀린 비밀번호를 통과시킨다','if (!valid || !record || passwordHash === null) return null;','if ((!valid && !record) || !record || passwordHash === null) return null;'),
('사용자 재확인: 틀린 비밀번호를 통과시킨다','if (passwordHash === undefined || !(await this.hasher.verify(password, passwordHash))) return null;','if (passwordHash === undefined) return null;'),
('사용자 재확인: 검증이 끝난 뒤의 해시로 버전을 낸다','return { userId, version: passwordVersion(passwordHash) };',"return { userId, version: passwordVersion(this.byId.get(userId)?.passwordHash ?? '') };"),
('사용자 확인 결과: 버전을 견주지 않는다','return record && passwordVersion(record.passwordHash) === version ? record : undefined;','return version ? record : undefined;'),
('사용자 비밀번호 교체: 해시 전에 확인한다',"    const passwordHash = await this.hasher.hash(newPassword);\n    const validAfterSeconds = currentSessionCutoffSeconds();\n    const record = this.findVerified(verified);\n","    const record = this.findVerified(verified);\n    const passwordHash = await this.hasher.hash(newPassword);\n    const validAfterSeconds = currentSessionCutoffSeconds();\n"),
('사용자 비밀번호 교체: 무효화 시각을 해시 전에 읽는다',"    const passwordHash = await this.hasher.hash(newPassword);\n    const validAfterSeconds = currentSessionCutoffSeconds();\n","    const validAfterSeconds = currentSessionCutoffSeconds();\n    const passwordHash = await this.hasher.hash(newPassword);\n"),
('사용자 비밀번호 교체: 무효화 시각을 쓰지 않는다',"    record.sessionsValidAfter = validAfterSeconds;\n    record.signupKey","    record.signupKey"),
('사용자 비밀번호 교체: 가입 키를 지우지 않는다',"    record.signupKey = null;\n",''),
('사용자 비밀번호 교체: 감사 기록이 없다',"    this.auditEvents.push({ event: 'auth_password_changed', userId: record.id, requestId });\n",''),
('사용자 삭제: 이메일을 풀어 주지 않는다',"    this.idByEmail.delete(record.email);\n",''),
('사용자 삭제: 계정을 남긴다',"    this.byId.delete(record.id);\n",''),
('사용자 삭제: 감사 기록이 없다',"    this.auditEvents.push({ event: 'auth_account_deleted', userId: record.id, requestId });\n",''),
('사용자 무효화 시각 읽기: 없는 사용자도 있다고 한다','return { exists: false, validAfterSeconds: null };','return { exists: true, validAfterSeconds: null };'),
('사용자 무효화 시각 쓰기: 저장하지 않는다',"    record.sessionsValidAfter = validAfterSeconds;\n    this.auditEvents","    this.auditEvents"),
('사용자 무효화 시각 쓰기: 없는 사용자도 감사 기록을 남긴다',"    if (!record) return;\n    record.sessionsValidAfter","    if (!record) {\n      this.auditEvents.push({ event, userId, requestId });\n      return;\n    }\n    record.sessionsValidAfter"),
('사용자 findById: 늘 없다고 한다','return record ? toUser(record) : null;','return record && !id ? toUser(record) : null;'),
('토큰 재시도: 갱신 키를 견주지 않는다','return !!successor && successor.refreshKey === refreshKey && successor.token === current?.token;','return !!successor && refreshKey !== undefined && successor.token === current?.token;'),
('토큰 재시도: 새 토큰이 이미 쓰였는지 보지 않는다','successor.refreshKey === refreshKey && successor.token === current?.token','successor.refreshKey === refreshKey && !!current'),
('토큰 재시도: 같은 키에도 답하지 않는다',"      if (isRepeatOf(record, refreshKey, current)) return current;\n",''),
('토큰 재시도: 새 토큰을 기억하지 않는다','current.successor = refreshKey === undefined ? null : { token: next.token, refreshKey };','current.successor = null;'),
('토큰 사용자 찾기: 회전된 토큰도 돌려준다','if (stored.supersededAt === null) return stored.userId;','return stored.userId;'),
('토큰 사용자 찾기: 재시도를 알아보지 못한다','return isRepeatOf(stored, refreshKey, this.currentOf(stored.sessionId, Date.now())) ? stored.userId : null;','return null;'),
('토큰 회전: 유예를 보지 않는다','now - record.supersededAt < this.reuseGraceMs','now < 0'),
('토큰 회전: 유예가 끝나지 않는다','now - record.supersededAt < this.reuseGraceMs','this.reuseGraceMs > 0'),
('토큰 회전: 재사용이어도 세션을 둔다',"      this.revokeSession(current.sessionId);\n      onReuse","      onReuse"),
('토큰 회전: 재사용을 알리지 않는다',"      onReuseDetected?.({ userId: current.userId, sessionId: current.sessionId });\n",''),
('토큰 회전: 옛 토큰에 표시하지 않는다',"    current.supersededAt = now;\n",''),
('토큰 회전: 옛 토큰의 만료를 늘리지 않는다',"    current.expiresAt = next.expiresAt;\n",''),
('토큰 회전: 새 토큰을 저장하지 않는다',"    this.tokens.set(next.token, { ...next, supersededAt: null, successor: null });\n",''),
('토큰 발급: idle과 absolute를 바꿔 넣는다',"      idleTtlMs: this.idleTtlMs,\n      absoluteTtlMs: this.absoluteTtlMs,","      idleTtlMs: this.absoluteTtlMs,\n      absoluteTtlMs: this.idleTtlMs,"),
('토큰 폐기: 그 토큰만 지운다','if (sessionId) this.revokeSession(sessionId);','if (sessionId) this.tokens.delete(token);'),
('토큰 사용자 전체 폐기: 모두 지운다','if (record.userId === userId) this.tokens.delete(token);','if (userId || record.userId) this.tokens.delete(token);'),
('토큰 사용자 전체 폐기: 하나만 지운다',"      if (record.userId === userId) this.tokens.delete(token);\n","      if (record.userId === userId) {\n        this.tokens.delete(token);\n        break;\n      }\n"),
('토큰 모두 폐기: 지우지 않는다',"    this.tokens.clear();\n",''),
('토큰 지금 것: 만료를 보지 않는다',' && !isRefreshTokenExpired(record, now)) return record;',' && now > 0) return record;'),
('토큰 지금 것: 회전된 것도 고른다','record.sessionId === sessionId && record.supersededAt === null &&','record.sessionId === sessionId &&'),
('토큰 청소: 한도를 보지 않는다',"      if (deleted >= limit) break;\n",''),
('토큰 청소: 한도보다 하나 더 지운다','if (deleted >= limit) break;','if (deleted > limit) break;'),
('토큰 청소: 살아 있는 것도 지운다','if (isRefreshTokenExpired(record, now)) {','if (now > 0) {'),
('토큰 세션 폐기: 다른 세션도 지운다','if (record.sessionId === sessionId) this.tokens.delete(token);','if (sessionId || record.sessionId) this.tokens.delete(token);'),
('SQL 토큰: 갱신 키 재료 대신 새 토큰의 원문을 저장한다','successor_seed: next.seed','successor_seed: next.token as never'),
('SQL 토큰: 새 토큰의 재료를 남기지 않는다','successor_seed: next.seed','successor_seed: null'),
('SQL 토큰: 같은 키의 재시도에 답하지 않는다','if (repeated) return toRefreshToken(repeated, current);',''),
('SQL 토큰: 유예를 보지 않는다','if (record?.superseded_at && now - record.superseded_at.getTime() < this.reuseGraceMs)','if (record?.superseded_at && now < 0)'),
('SQL 토큰: 재사용을 알리지 않는다','if (reuse) onReuseDetected?.(reuse);',''),
('SQL 토큰 청소: 한도를 보지 않는다',"\n        limit ${limit}",''),
('SQL 토큰: 폐기가 세션을 잠그지 않는다',"      if (!(await lockSession(tx, sessionId))) return;\n",''),
('SQL 사용자: 유니크 위반을 알아보지 못한다',"error.code === '23505'","error.code === '99999'"),
('SQL 사용자: 비밀번호 교체가 버전을 보지 않는다',"\n        .where(passwordVersion, '=', version)\n        .returning(passwordVersion","\n        .returning(passwordVersion"),
('SQL 사용자: 비밀번호 교체가 가입 키를 비우지 않는다',', signup_key: null })',' })'),
('SQL 사용자: 삭제가 버전을 보지 않는다',"tx.deleteFrom('users').where('id', '=', userId).where(passwordVersion, '=', version)","tx.deleteFrom('users').where('id', '=', userId)"),
('목록에서 memory를 뺀다',"    name: 'memory',","    name: 'memory-drop',"),
('목록에서 sql을 뺀다',"    name: 'sql(postgres)',","    name: 'sql-drop',"),
]
def uuid(s): return re.sub(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{22}','<uuid>',s)
def lines(out): return re.sub(r'\x1b\[[0-9;]*m','',out).splitlines()
def names(out,kind='fail'):
    return sorted(uuid(re.sub(r' \[[\d.]+m?s\]$','',l.strip()))[7:] for l in lines(out) if l.startswith(f'({kind})'))
def apply(which,name,a,b):
    kind=(lambda f: f.startswith('sql/')) if name.startswith('SQL') else (lambda f: 'test' in f or 'fixture' in f) if name.startswith('목록') else (lambda f: f.startswith('memory'))
    hit=[(f,open(A+f).read()) for f in FILES[which] if kind(f)]; hit=[(f,s) for f,s in hit if a in s]
    if len(hit)!=1 or hit[0][1].count(a)!=1: return None,[(f,s.count(a)) for f,s in hit]
    f,s=hit[0]; t=s.replace(a,b)
    if '-drop' in b:
        key=b.strip().split("'")[1]
        if 'export const IMPLEMENTATIONS' in t: t=t.replace("\n];\n",f"\n].filter(({{ name }}) => name !== '{key}');\n",1)
        else: t=t.replace("\n];\n",f"\n].filter(({{ name }}) => name !== '{key}');\n",1)
    return f,(s,t)
def main():
    which,k,n,*scope=sys.argv[1:]; k,n=int(k),int(n)
    scope=scope or ['./src/modules/auth/adapters/'+f for f in SCOPE[which]]
    pick=os.environ.get('PICK'); todo=[int(x) for x in pick.split(',')] if pick else range(len(M))
    for i in [x for x in todo if x%n==k]:
        name,a,b=M[i]; f,r=apply(which,name,a,b)
        if f is None: print(f'@@{which} '+json.dumps([i,name,'못 넣음',r],ensure_ascii=False),flush=True); continue
        s,t=r; open(A+f,'w').write(t)
        try: r=subprocess.run(['timeout','-k','5','400','bun','test','--timeout','20000',*scope],cwd='apps/bff',capture_output=True,text=True,errors='replace')
        finally: open(A+f,'w').write(s)
        o=r.stdout+r.stderr
        print(f'@@{which} '+json.dumps([i,name,'시간 초과' if r.returncode in(124,137) else r.returncode,len(names(o,'pass')),names(o)],ensure_ascii=False),flush=True)
def dry():
    for i,(n,a,b) in enumerate(M):
        for w in ('old','new'):
            os.chdir(sys.argv[2] if w=='old' else sys.argv[3]); f,r=apply(w,n,a,b)
            if f is None: print(w,i,n,r)
    print(len(M))
if __name__=='__main__': dry() if sys.argv[1]=='dry' else main()
