import re,subprocess,sys,json
A='apps/bff/src/modules/auth/adapters/'
W=sys.argv[1]
F={'old':{'mu':'memory.ts','mt':'memory.ts','fx':'adapters.test.ts','st':'sql/refresh-tokens.ts'},'new':{'mu':'memory/users.ts','mt':'memory/refresh-tokens.ts','fx':'stores.fixture.ts','st':'sql/refresh-tokens.ts'}}[W]
SC={'old':['adapters.test.ts'],'new':['users.test.ts','refresh-tokens.test.ts']}[W]+['sql/refresh-tokens.test.ts','sql/users.test.ts']
M=[
('none','mu','',''),
('version-is-raw-hash','mu',"return new Bun.CryptoHasher('sha256').update(passwordHash).digest('hex');",'return passwordHash;'),
('toUser-name','mu','return { id, email, name };','return { id, email, name: name && email };'),
('cutoff-no-audit','mu','    this.auditEvents.push({ event, userId, requestId });\n',''),
('signup-audit-request','mu',"event: 'auth_signup', userId: record.id, requestId }","event: 'auth_signup', userId: record.id, requestId: null }"),
('users-shared-map','mu','  private readonly idByEmail = new Map<string, string>();','  private static readonly shared = new Map<string, string>();\n  private readonly idByEmail = InMemoryUserStore.shared;'),
('replace-returns-old-version','mu','return { verified: { userId: record.id, version: passwordVersion(passwordHash) }, validAfterSeconds };','return { verified, validAfterSeconds };'),
('tokens-shared-map','mt','  private readonly tokens = new Map<string, TokenRecord>();','  private static readonly shared = new Map<string, TokenRecord>();\n  private readonly tokens = InMemoryRefreshTokenStore.shared;'),
('grace-returns-null','mt','        throw new DomainError(DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED);','        return null;'),
('unknown-in-session-ignored','mt','      this.revokeSession(current.sessionId);\n','      if (!record) return null;\n      this.revokeSession(current.sessionId);\n'),
('grace-boundary','mt','record.supersededAt < this.reuseGraceMs','record.supersededAt <= this.reuseGraceMs'),
('grace-default','mt','    reuseGraceMs = 0,','    reuseGraceMs = 20_000,'),
('delete-counts-double','mt','deleted += 1;','deleted += 2;'),
('expired-boundary','mt','if (isRefreshTokenExpired(record, now)) {','if (isRefreshTokenExpired(record, now - 1_000)) {'),
('fixture-memory-hasher','fx','new InMemoryUserStore(hasher)','new InMemoryUserStore(hasher && undefined)'),
('fixture-sql-grace','fx','new SqlRefreshTokenStore({ db, idleTtlMs, absoluteTtlMs, reuseGraceMs })','new SqlRefreshTokenStore({ db, idleTtlMs, absoluteTtlMs, reuseGraceMs: reuseGraceMs * 0 })'),
('sql-revoke-first-only','st','for (const { session_id } of sessions) {','for (const { session_id } of sessions.slice(0, 1)) {'),
('sql-single-connection','st','const current = await this.findCurrent(tx, sessionId, now);','const current = await this.findCurrent(this.db, sessionId, now);'),
('sql-raw-hash','st','this.toRow(rotated)','{ ...this.toRow(rotated), token_hash: rotated.token }'),
]
M=[m for m in M if m[0]=='grace-boundary']*15
for n,k,a,b in M:
    p=A+F[k]; s=open(p).read()
    if a and s.count(a)!=1: print('@@'+W,json.dumps([n,'NOT APPLIED',s.count(a)]),flush=True); continue
    open(p,'w').write(s.replace(a,b) if a else s)
    r=subprocess.run(['timeout','300','bun','test','--timeout','20000','-t','memory',*['./src/modules/auth/adapters/'+x for x in SC if 'sql/' not in x]],cwd='apps/bff',capture_output=True,text=True,errors='replace')
    open(p,'w').write(s)
    L=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr).splitlines()
    g=lambda k:sorted(re.sub(r' \[[\d.]+m?s\]$','',l)[7:] for l in L if l.startswith(f'({k})'))
    print('@@'+W,json.dumps([n,r.returncode,len(g('pass')),g('fail')],ensure_ascii=False),flush=True)
    if n=='none': print('@@names-'+W,json.dumps(g('pass'),ensure_ascii=False),flush=True)
