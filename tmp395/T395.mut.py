A='apps/bff/src/app.ts'
G='apps/bff/src/platform/http-guards.ts'
TEST='cd apps/bff && bun test src/app.security.test.ts'
MUTANTS=[
('고침을 뺌',A,"      maxAge: PREFLIGHT_MAX_AGE_SECONDS,\n",""),
('밀리초로 적음',A,"= 2 * 60 * 60;","= 2 * 60 * 60 * 1000;"),
('10분으로 적음',A,"= 2 * 60 * 60;","= 10 * 60;"),
('X-Client를 허락',A,"'Content-Type', 'Authorization'","'Content-Type', 'Authorization', 'X-Client'"),
('물은 머리글을 그대로 허락',A,"      allowHeaders: ['Content-Type', 'Authorization'],\n",""),
('물은 메서드를 그대로 허락',A,"      credentials: true,\n","      credentials: true,\n      allowMethods: (_, c) => ['POST', c.req.header('Access-Control-Request-Method') ?? ''],\n"),
('POST를 허락하지 않음',A,"      credentials: true,\n","      credentials: true,\n      allowMethods: ['GET'],\n"),
('아무 출처나 허락',A,"      origin: deps.config.allowedOrigins,\n","      origin: (origin) => origin,\n"),
('쿠키를 허락하지 않음',A,"      credentials: true,\n",""),
('출처 검사를 뺌',A,"  app.use('*', cookieOriginGuard(deps.config, log));\n",""),
('출처가 있으면 통과',G,"    if (originHeader !== undefined && originHeader !== '') {\n","    if (originHeader !== undefined && originHeader !== '') {\n      return next();\n"),
]
MUTANTS=[m for m in MUTANTS if m[0] in ('고침을 뺌','출처 검사를 뺌')]
