from harness import *
import sys
A=B+'modules/auth/'; R=A+'router.ts'; S=A+'adapters/sql.ts'; M=A+'adapters/memory.ts'
T=bff(['src/app.test.ts','src/auth-abuse.test.ts','src/resource-protection.test.ts','src/password-policy.test.ts','src/modules/auth','src/platform/db/migrations.test.ts'])
W=('bunx tsc --noEmit && bunx vitest run','apps/web')
SS='apps/web/src/features/auth/signup-screen.tsx'; SC='apps/web/src/entities/auth/server-cache.ts'; RT='apps/web/src/router.tsx'
LIMIT="      await ctx.rateLimit('signupIp', rateLimitIpSubject(ctx.clientIp), 'auth.signup');\n"
EVENT="    ctx.securityEvent('auth_login_succeeded', { userId: credentials.user.id, emailHash });"
SIGN="signup: (input: SignupInput) => authenticate((signal) => transport.signup(input, signal)),"
POLICY="      assertPasswordAllowed({ password: input.password, email: input.email });\n"
ALL=([
 ('키를 실으면 가입 한도를 세지 않음',[(R,LIMIT,LIMIT.replace('await ctx','if (!input.signupKey) await ctx'))],T),
 ('키를 실으면 비밀번호 정책을 안 봄',[(R,POLICY,POLICY.replace('assertP','if (!input.signupKey) assertP'))],T),
])
run(ALL)
