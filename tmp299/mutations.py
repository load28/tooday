from harness import *
import sys
A=B+'modules/auth/'; R=A+'router.ts'; S=A+'adapters/sql.ts'; M=A+'adapters/memory.ts'
T=bff(['src/app.test.ts','src/auth-abuse.test.ts','src/password-policy.test.ts','src/modules/auth'])
W=('bunx tsc --noEmit && bunx vitest run src/router.test.ts src/features/auth src/entities/auth','apps/web')
SS='apps/web/src/features/auth/signup-screen.tsx'; SC='apps/web/src/entities/auth/server-cache.ts'; RT='apps/web/src/router.tsx'
LIMIT="      await ctx.rateLimit('signupIp', rateLimitIpSubject(ctx.clientIp), 'auth.signup');\n"
POLICY="      assertPasswordAllowed({ password: input.password, email: input.email });\n"
SIGN="signup: (input: SignupInput) => authenticate((signal) => transport.signup(input, signal)),"
SAME=[(SS,'name: name.trim()','name: name.trim()')]
BFF0=[
 ('BFF 고치지 않은 코드(기준)',SAME,T),
 ('키를 실으면 가입 한도를 세지 않음',[(R,LIMIT,LIMIT.replace('await ctx','if (!input.signupKey) await ctx'))],T),
 ('키를 실으면 비밀번호 정책을 안 봄',[(R,POLICY,POLICY.replace('assertP','if (!input.signupKey) assertP'))],T),
 ('이어 가면 보낸 이름으로 답함',[(R,"      return resumed;","      return { ...resumed, user: { ...resumed.user, name: input.name } };")],T),
]
BFF1=[
 ('SQL만 키를 비우지 않음',[(S,', signup_key: null })',' })')],T),
 ('메모리만 키를 비우지 않음',[(M,'    record.signupKey = null;\n','')],T),
 ('비우지 않고 새 무작위 키로 바꿈(같은 동작)',[(S,'signup_key: null })','signup_key: crypto.randomUUID() })')],T),
]
WEB=[
 ('웹 고치지 않은 코드(기준)',SAME,W),
 ('웹: 라우터의 통신이 키를 떨어뜨림',[(RT,'signup: async (input, signal) => (await rpc.auth.signup.mutate(input,','signup: async ({ signupKey: _k, ...input }, signal) => (await rpc.auth.signup.mutate(input,')],W),
 ('웹: 캐시 명령이 키를 새로 만듦',[(SC,SIGN,SIGN.replace('transport.signup(input,','transport.signup({ ...input, signupKey: crypto.randomUUID() },'))],W),
 ('웹: 409에 키를 버리지 않음',[(SS,'useSubmitOnce(APP_ERROR_CODES.EMAIL_TAKEN)','useSubmitOnce(APP_ERROR_CODES.PROJECT_NOT_FOUND)')],W),
 ('웹: 이름 안쪽의 공백도 지움',[(SS,'name: name.trim()',"name: name.trim().replace(/\\s+/g, '')")],W),
]
run({'bff0':BFF0,'bff1':BFF1,'web':WEB}[sys.argv[1]])
