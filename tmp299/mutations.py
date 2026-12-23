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
MG=("psql \"${PG_TEST_URL%/*}/postgres\" -qc 'drop database if exists tooday_test with (force)' -c 'create database tooday_test' && bun test src/platform/db src/modules/auth/adapters",'apps/bff'); MF=B+'platform/db/migrations.ts'
ALL=([
 ('새 DB에서 고치지 않은 코드(기준)',[(R,'Promise<AuthResponse | null> => {','Promise<AuthResponse | null> => {')],MG),
 ('새 DB에서 0016에 유니크를 검',[(MF,"addColumn('signup_key', 'uuid')","addColumn('signup_key', 'uuid', (c) => c.unique())")],MG),
 ('새 DB에서 0016의 열이 text',[(MF,"addColumn('signup_key', 'uuid')","addColumn('signup_key', 'text')")],MG),
 ('키를 실으면 가입 한도를 세지 않음',[(R,LIMIT,LIMIT.replace('await ctx','if (!input.signupKey) await ctx'))],T),
 ('키를 실으면 비밀번호 정책을 안 봄',[(R,POLICY,POLICY.replace('assertP','if (!input.signupKey) assertP'))],T),
])
import sys
run(ALL[:3] if sys.argv[1]=='db' else ALL[3:])
