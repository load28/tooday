from harness import *
import sys
A=B+'modules/auth/'; R=A+'router.ts'; S=A+'adapters/sql.ts'; M=A+'adapters/memory.ts'
T=bff(['src/app.test.ts','src/auth-abuse.test.ts','src/resource-protection.test.ts','src/password-policy.test.ts','src/modules/auth','src/platform/db/migrations.test.ts'])
W=('bunx tsc --noEmit && bunx vitest run','apps/web')
SS='apps/web/src/features/auth/signup-screen.tsx'; SC='apps/web/src/entities/auth/server-cache.ts'; RT='apps/web/src/router.tsx'
LIMIT="      await ctx.rateLimit('signupIp', rateLimitIpSubject(ctx.clientIp), 'auth.signup');\n"
EVENT="    ctx.securityEvent('auth_login_succeeded', { userId: credentials.user.id, emailHash });"
SIGN="signup: (input: SignupInput) => authenticate((signal) => transport.signup(input, signal)),"
ALL=([
 ('고치지 않은 코드(기준)',[(R,'Promise<AuthResponse | null> => {','Promise<AuthResponse | null> => {')],T),
 ('도메인 오류는 모두 이미 가입으로 봄(503도 409)',[(R,' && error.code === DOMAIN_ERROR_CODES.EMAIL_TAKEN) return null;',') return null;')],T),
 ('이어 가기가 가입 한도를 세지 않음',[(R,LIMIT,"      const early = await signInWith(ctx, await users.verifySignup(input), hashEmail(input.email));\n      if (early) return early;\n"+LIMIT)],T),
 ('이어 가면 앞의 세션을 모두 폐기함',[(R,"    const session = credentials &&","    if (credentials) await refreshTokens.revokeAllForUser(credentials.user.id);\n    const session = credentials &&")],T),
 ('이어 가면 보낸 이름으로 답함',[(R,"      return resumed;","      return { ...resumed, user: { ...resumed.user, name: input.name } };")],T),
 ('이어 간 로그에 emailHash가 없음',[(R,EVENT,EVENT.replace(', emailHash',''))],T),
 ('이어 간 로그에 키를 남김',[(R,'await users.verifySignup(input), emailHash)',"await users.verifySignup(input), emailHash + (input.signupKey ?? ''))")],T),
 ('네이티브만 이어 줌',[(R,'await users.verifySignup(input)','ctx.isNativeClient ? await users.verifySignup(input) : null')],T),
 ('SQL: 비밀번호를 바꾸면 키를 지움',[(S,'.set({ password_hash: passwordHash, sessions','.set({ signup_key: null, password_hash: passwordHash, sessions')],T),
 ('0016에 유니크를 검',[(B+'platform/db/migrations.ts',"addColumn('signup_key', 'uuid')","addColumn('signup_key', 'uuid', (c) => c.unique())")],T),
 ('0016의 열이 text',[(B+'platform/db/migrations.ts',"addColumn('signup_key', 'uuid')","addColumn('signup_key', 'text')")],T),
 ('SQL만: 겹친 가입의 유니크 위반을 그대로 던짐',[(S,"if (isUniqueViolation(error)) throw new DomainError(DOMAIN_ERROR_CODES.EMAIL_TAKEN);","")],T),
 ('SQL만: 키가 있으면 겹친 가입을 던짐',[(S,"if (isUniqueViolation(error)) throw","if (!signupKey && isUniqueViolation(error)) throw")],T),
 ('메모리만: 해시 뒤의 겹침을 안 봄',[(M,"signupKey: signupKey ?? null,\n","signupKey: signupKey ?? crypto.randomUUID(),\n")],T),
 ('웹: 고치지 않은 코드(기준)',[(SS,'name: name.trim()','name: name.trim()')],W),
 ('웹: 409에 키를 버리지 않음',[(SS,'useSubmitOnce(APP_ERROR_CODES.EMAIL_TAKEN)','useSubmitOnce(APP_ERROR_CODES.PROJECT_NOT_FOUND)')],W),
 ('웹: 라우터의 통신이 키를 떨어뜨림',[(RT,'signup: async (input, signal) => (await rpc.auth.signup.mutate(input,','signup: async ({ signupKey: _k, ...input }, signal) => (await rpc.auth.signup.mutate(input,')],W),
 ('웹: 캐시 명령이 키를 새로 만듦',[(SC,SIGN,SIGN.replace('transport.signup(input,','transport.signup({ ...input, signupKey: crypto.randomUUID() },'))],W),
 ('웹: 캐시 명령이 저절로 한 번 더 보냄',[(SC,SIGN,SIGN.replace('transport.signup(input, signal)','transport.signup(input, signal).catch(() => transport.signup(input, signal))'))],W),
 ('웹: 이름 안쪽의 공백도 줄임',[(SS,'name: name.trim()',"name: name.trim().replace(/\\s+/g, '')")],W),
 ('웹: 이메일을 소문자로 바꿔 보냄',[(SS,'name: name.trim(), email,','name: name.trim(), email: email.toLowerCase(),')],W),
])
pick,part,parts=sys.argv[1],int(sys.argv[2]),int(sys.argv[3])
run([m for m in ALL if m[0].startswith('웹')==(pick=='web')][part::parts])
