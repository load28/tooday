from harness import *
import sys
A=B+'modules/auth/'; R=A+'router.ts'; S=A+'adapters/sql.ts'; M=A+'adapters/memory.ts'
T=bff(['src/app.test.ts','src/modules/auth/adapters/adapters.test.ts','src/modules/auth/session-cutoff-cache.test.ts','src/auth-abuse.test.ts'])
W=('bunx vitest run src/features/auth/signup-lost-answer.test.tsx','apps/web'); WT=('bunx tsc --noEmit','apps/web')
SS='apps/web/src/features/auth/signup-screen.tsx'; SO='apps/web/src/shared/submit-once.ts'
KEY="          await submitOnce(toSignupRequest(value), ({ id, ...request }) => signup.mutateAsync({ ...request, signupKey: id }));\n"
ALL=([
 ('먼저 묻고 나중에 만들기(겹치면 409)',[(R,"      const created = await users.create({ ...input, requestId: ctx.requestId }).catch(nullIfEmailTaken);\n","      const early = await signInWith(ctx, await users.verifySignup(input), emailHash);\n      if (early) return early;\n      const created = await users.create({ ...input, requestId: ctx.requestId });\n")],T),
 ('이어 주지 않음(옛 동작)',[(R,'await users.verifySignup(input)','null')],T),
 ('SQL: 키를 안 봄',[(S,"      .where('signup_key', '=', signupKey)\n",'')],T),
 ('메모리: 키를 안 봄',[(M,' || record.signupKey !== signupKey','')],T),
 ('SQL: 비밀번호를 안 봄',[(S,"if (!row || !(await this.hasher.verify(password, row.password_hash))) return null;\n    return { user: { id: row.id, email: row.email, name: row.name }, verified: { userId: row.id, version: row.version } };\n  }\n\n  async verifyCredentials","if (!row) return null;\n    return { user: { id: row.id, email: row.email, name: row.name }, verified: { userId: row.id, version: row.version } };\n  }\n\n  async verifyCredentials")],T),
 ('메모리: 비밀번호를 안 봄',[(M,"    if (!(await this.hasher.verify(password, passwordHash))) return null;\n    return { user: toUser(record)","    return { user: toUser(record)")],T),
 ('SQL: 키를 저장하지 않음',[(S,'signup_key: signupKey ?? null','signup_key: null')],T),
 ('메모리: 키를 저장하지 않음',[(M,'signupKey: signupKey ?? null','signupKey: null')],T),
 ('SQL: 키 없는 계정에 키 없이 이어 줌',[(S,"    if (signupKey === undefined) return null;\n    const row",'    const row'),(S,".where('signup_key', '=', signupKey)",".where(sql<boolean>`signup_key is not distinct from ${signupKey ?? null}`)")],T),
 ('메모리: 키 없는 계정에 키 없이 이어 줌',[(M,' || signupKey === undefined || record.signupKey !== signupKey',' || record.signupKey !== (signupKey ?? null)')],T),
 ('SQL: 이메일을 정규화하지 않음',[(S,"      .where('email', '=', normalizeEmail(email))\n      .where('signup_key'","      .where('email', '=', email)\n      .where('signup_key'")],T),
 ('SQL: 이메일을 안 봄',[(S,"      .where('email', '=', normalizeEmail(email))\n      .where('signup_key'","      .where('signup_key'")],T),
 ('다른 실패도 이미 가입으로 봄',[(R,"  if (error instanceof DomainError && error.code === DOMAIN_ERROR_CODES.EMAIL_TAKEN) return null;\n  throw error;",'  return null;')],T),
 ('가입 기록 로그를 세션 뒤로 미룸',[(R,"        ctx.securityEvent('auth_signup', { userId: created.id, emailHash });\n        return respondWithSession(ctx, created, await refreshTokens.issue(created.id));","        const issued = await refreshTokens.issue(created.id);\n        ctx.securityEvent('auth_signup', { userId: created.id, emailHash });\n        return respondWithSession(ctx, created, issued);")],T),
 ('세션을 못 만들어도 로그인 기록을 남김',[(R,"    const session = credentials &&","    if (credentials) ctx.securityEvent('auth_login_succeeded', { userId: credentials.user.id, emailHash });\n    const session = credentials &&"),(R,"    if (!credentials || !session) return null;\n    ctx.securityEvent('auth_login_succeeded', { userId: credentials.user.id, emailHash });","    if (!credentials || !session) return null;")],T),
 ('이어 간 것을 기록하지 않음',[(R,"    if (!credentials || !session) return null;\n    ctx.securityEvent('auth_login_succeeded', { userId: credentials.user.id, emailHash });","    if (!credentials || !session) return null;")],T),
 ('비밀번호가 그대로인지 다시 보지 않음',[(R,'credentials && (await issueVerifiedSession({ users, refreshTokens, verified: credentials.verified }))','credentials && (await refreshTokens.issue(credentials.user.id))')],T),
 ('쿠키를 심지 않음',[(R,"    ctx.setAuthCookies(tokens);\n    return ctx.isNativeClient ? { user, ...tokens } : { user };","    return ctx.isNativeClient ? { user, ...tokens } : { user };")],T),
 ('웹에도 토큰을 줌',[(R,"ctx.isNativeClient ? { user, ...tokens } : { user }","{ user, ...tokens }")],T),
 ('캐시 저장소가 이어 주지 않음',[(A+'session-cutoff-cache.ts','return this.inner.verifySignup(input);','return Promise.resolve(input && null);')],T),
 ('키의 형식을 안 봄',[('packages/shared/src/auth.ts','v.optional(v.pipe(v.string(), v.uuid(), v.toLowerCase()))','v.optional(v.pipe(v.string(), v.toLowerCase()))')],T),
 ('키의 대소문자를 가림',[('packages/shared/src/auth.ts','v.optional(v.pipe(v.string(), v.uuid(), v.toLowerCase()))','v.optional(v.pipe(v.string(), v.uuid()))')],T),
 ('웹: 누를 때마다 새 키',[(SS,KEY,KEY.replace('signupKey: id','signupKey: crypto.randomUUID()'))],W),
 ('웹: 키를 이메일로만 정함',[(SS,KEY,"          await submitOnce({ email: value.email }, ({ id }) => signup.mutateAsync({ ...toSignupRequest(value), signupKey: id }));\n")],W),
 ('웹: 이름 변경을 안 봄',[(SS,KEY,"          await submitOnce({ email: value.email, password: value.password }, ({ id }) => signup.mutateAsync({ ...toSignupRequest(value), signupKey: id }));\n")],W),
 ('웹: 오류마다 키를 버림',[(SO,'if (hasAppErrorCode(error, spentIdCode)) settle();','settle();')],W),
 ('웹: 키를 빠뜨림',[(SS,KEY,"          await signup.mutateAsync(toSignupRequest(value));\n")],WT),
])
MV="    const { passwordHash } = record;\n    if (!(await this.hasher.verify(password, passwordHash))) return null;\n    return { user: toUser(record), verified: { userId: record.id"
ALL+=[
 ('묻다가 난 실패를 409로 답함',[(R,'await users.verifySignup(input)','await users.verifySignup(input).catch(() => null)')],T),
 ('이어 가지 못하면 로그인 실패를 기록함',[(R,"      if (!resumed) throw new DomainError(DOMAIN_ERROR_CODES.EMAIL_TAKEN);","      if (!resumed) ctx.securityEvent('auth_login_failed', { emailHash });\n      if (!resumed) throw new DomainError(DOMAIN_ERROR_CODES.EMAIL_TAKEN);")],T),
 ('이어 가지 못하면 401로 답함',[(R,"      if (!resumed) throw new DomainError(DOMAIN_ERROR_CODES.EMAIL_TAKEN);","      if (!resumed) throw new DomainError(DOMAIN_ERROR_CODES.INVALID_CREDENTIALS);")],T),
 ('라우터가 키를 저장소에 안 넘김',[(R,'users.create({ ...input, requestId','users.create({ ...input, signupKey: undefined, requestId')],T),
 ('로그에 키를 남김',[(R,"ctx.securityEvent('auth_signup', { userId: created.id, emailHash });","ctx.securityEvent('auth_signup', { userId: created.id, emailHash, signupKey: input.signupKey } as never);")],T),
 ('이어 간 것도 가입으로 기록함',[(R,"      if (!resumed) throw","      if (resumed) ctx.securityEvent('auth_signup', { emailHash });\n      if (!resumed) throw")],T),
 ('SQL: 이어 갈 때 감사 기록을 또 남김',[(S,"    if (signupKey === undefined) return null;\n    const row","    if (signupKey === undefined) return null;\n    await this.db.insertInto('audit_events').values({ id: newId(), event: 'auth_signup', user_id: newId(), request_id: null } as never).execute();\n    const row")],T),
 ('메모리: 이어 갈 때 감사 기록을 또 남김',[(M,MV,MV.replace("    return {","    this.auditEvents.push({ event: 'auth_signup', userId: record.id, requestId: null });\n    return {"))],T),
 ('SQL: 버전을 지금 것이 아닌 값으로 줌',[(S,"      .where('signup_key', '=', signupKey)\n      .executeTakeFirst();\n    if (!row ||","      .where('signup_key', '=', signupKey)\n      .executeTakeFirst();\n    if (row) row.version = '';\n    if (!row ||")],T),
 ('메모리: 이메일을 정규화하지 않음',[(M,"const record = this.byId.get(this.idByEmail.get(normalizeEmail(email)) ?? '');\n    if (!record || signupKey","const record = this.byId.get(this.idByEmail.get(email) ?? '');\n    if (!record || signupKey")],T),
 ('메모리: 키보다 비밀번호를 먼저 견줌',[(M,"    if (!record || signupKey === undefined || record.signupKey !== signupKey) return null;\n    const { passwordHash } = record;\n    if (!(await this.hasher.verify(password, passwordHash))) return null;","    if (!record) return null;\n    const { passwordHash } = record;\n    if (!(await this.hasher.verify(password, passwordHash))) return null;\n    if (signupKey === undefined || record.signupKey !== signupKey) return null;")],T),
 ('SQL: 키가 틀려도 비밀번호를 견줌',[(S,"if (!row || !(await this.hasher.verify(password, row.password_hash))) return null;\n    return { user","if (!row) await this.hasher.verify(password, 'none');\n    if (!row || !(await this.hasher.verify(password, row.password_hash))) return null;\n    return { user")],T),
 ('웹: 이름의 공백을 다듬지 않음',[(SS,'name: name.trim()','name')],W),
 ('웹: 비밀번호의 공백을 다듬음',[(SS,'email, password };','email, password: password.trim() };')],W),
 ('웹: 화면을 그릴 때마다 새로 기억함',[(SO,'  const [submitOnce] = useState(() => createSubmitOnce(spentIdCode));\n  return submitOnce;','  return createSubmitOnce(spentIdCode);')],W),
]
rest=ALL[21:]
assert len(ALL)==42
n=sys.argv[1]
web=[m for m in rest if m[0].startswith('웹')]
bff=[m for m in rest if not m[0].startswith('웹')]
print(sh('bunx tsc --noEmit && bunx vitest run src/features/auth','apps/web'))
print(sh('bunx biome check apps packages'))
run(web if n=='web' else bff[int(n)::5])
