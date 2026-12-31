A='apps/bff/src/app.ts'
G='apps/bff/src/platform/http-guards.ts'
TEST='cd apps/bff && bun test src/app.security.test.ts'
O="      origin: deps.config.allowedOrigins,\n"
def remember(src):
    a=src.replace(O,"      origin: (o) => { if (!deps.config.allowedOrigins.includes(o)) return null; known().add(o); return o; },\n")
    b=a.replace("  app.use('*', cookieOriginGuard(deps.config, log));\n","  app.use('*', (c, next) => (known().has(c.req.header('Origin') ?? '') ? next() : cookieOriginGuard(deps.config, log)(c, next)));\n")
    c=b.replace("export interface AppDeps","const known = (): Set<string> => ((globalThis as any).known ??= new Set<string>());\nexport interface AppDeps",1)
    assert a!=src and b!=a and c!=b
    return c
MUTANTS=[
('사전 요청으로 허락한 출처를 기억해 검사를 건너뜀',A,remember,None),
('상수만 두고 넣지 않음(절반)',A,"      maxAge: PREFLIGHT_MAX_AGE_SECONDS,\n","      ...(PREFLIGHT_MAX_AGE_SECONDS ? {} : {}),\n"),
('첫 출처만 허락(절반)',A,O,"      origin: deps.config.allowedOrigins.slice(0, 1),\n"),
('앞부분만 같은 출처도 허락',A,O,"      origin: (o) => (deps.config.allowedOrigins.some((a) => o.startsWith(a)) ? o : null),\n"),
('Authorization을 뺌',A,"['Content-Type', 'Authorization']","['Content-Type']"),
('업무 경로에만 maxAge(절반)',A,"      maxAge: PREFLIGHT_MAX_AGE_SECONDS,\n    }),\n  );\n","    }),\n  );\n  app.use(`${TRPC_ENDPOINT}/task.update`, async (c, next) => {\n    await next();\n    c.header('Access-Control-Max-Age', String(PREFLIGHT_MAX_AGE_SECONDS));\n  });\n"),
('쿠키가 있으면 출처를 보지 않음(절반)',G,"    const originHeader = c.req.header('Origin');\n","    const originHeader = c.req.header('Origin');\n    if (authCookieNames.some((name) => getCookie(c, name) !== undefined)) return next();\n"),
('노출 머리글을 뺌',A,"      exposeHeaders: ['Retry-After'],\n",""),
]
