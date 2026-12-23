from harness import *
import sys
A=B+'modules/auth/'; R=A+'router.ts'; S=A+'adapters/sql.ts'; M=A+'adapters/memory.ts'
T=bff(['src/app.test.ts','src/modules/auth/adapters/adapters.test.ts','src/auth-abuse.test.ts','src/password-policy.test.ts'])
W=('bunx tsc --noEmit && bunx vitest run src/router.test.ts src/features/auth src/entities/auth src/app/create-replay.test.ts','apps/web')
SS='apps/web/src/features/auth/signup-screen.tsx'; SC='apps/web/src/entities/auth/server-cache.ts'; RT='apps/web/src/router.tsx'
LIMIT="      await ctx.rateLimit('signupIp'"; POLICY="      assertPasswordAllowed({ password: input.password, email: input.email });\n      const emailHash"
K="signup_key: null })\n        .where('id', '=', userId)\n        .where(passwordVersion"
MR="    const record = this.findVerified(verified);\n    if (!record) return null;\n    record.passwordHash"
BFF=[
 ('R2 키가 있으면 가입 한도를 안 셈',[(R,LIMIT,"      if (!input.signupKey) await ctx.rateLimit('signupIp'")],T),
 ('R2 키가 있으면 비밀번호 정책을 건너뜀',[(R,POLICY,"      if (!input.signupKey) assertPasswordAllowed({ password: input.password, email: input.email });\n      const emailHash")],T),
 ('S1 SQL만 키를 안 비움',[(S,', signup_key: null })\n        .where',' })\n        .where')],T),
 ('S1 메모리만 키를 안 비움',[(M,'    record.signupKey = null;\n','')],T),
 ('S1 메모리: 거절돼도 비움',[(M,MR,MR.replace("    if (!record)","    const any = this.byId.get(verified.userId);\n    if (any) any.signupKey = null;\n    if (!record)"))],T),
 ('S1 SQL: 무효화 시각만 바꿔도 비움',[(S,'.set({ sessions_valid_after: new Date(validAfterSeconds * 1000) })','.set({ sessions_valid_after: new Date(validAfterSeconds * 1000), signup_key: null })')],T),
 ('S1 메모리: 무효화 시각만 바꿔도 비움',[(M,"    record.sessionsValidAfter = validAfterSeconds;\n    this.auditEvents.push({ event, userId, requestId });","    record.sessionsValidAfter = validAfterSeconds;\n    record.signupKey = null;\n    this.auditEvents.push({ event, userId, requestId });")],T),
 ('S1 메모리: 모두의 키를 비움',[(M,'    record.signupKey = null;\n','    for (const each of this.byId.values()) each.signupKey = null;\n')],T),
 ('S3 보낸 이름으로 답함',[(R,"signInWith(ctx, await users.verifySignup(input), emailHash);","signInWith(ctx, await users.verifySignup(input).then((c) => c && { ...c, user: { ...c.user, name: input.name } }), emailHash);")],T),
]
WEB=[
 ('R1 통신 포트가 키를 뺌',[(RT,'signup: async (input, signal) =>','signup: async ({ signupKey: _k, ...input }, signal) =>')],W),
 ('R1 명령이 새 키를 만듦',[(SC,'transport.signup(input, signal)','transport.signup({ ...input, signupKey: crypto.randomUUID() }, signal)')],W),
 ('S2 409에도 키를 둠',[(SS,'useSubmitOnce(APP_ERROR_CODES.EMAIL_TAKEN)','useSubmitOnce(APP_ERROR_CODES.TASK_NOT_FOUND)')],W),
 ('S3 이름 안쪽 공백까지 지움',[(SS,'name: name.trim()',"name: name.replaceAll(' ', '')")],W),
]
if sys.argv[1]=='web':
    print(sh('bunx biome check apps packages')); code,out=sh(*W); print('BASE',code,out[-600:]); assert code==0
    run(WEB)
else:
    print(sh('bunx tsc --noEmit','apps/bff')); run(BFF[int(sys.argv[1])::3])
