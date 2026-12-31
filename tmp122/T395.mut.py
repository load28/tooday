A='apps/bff/src/app.ts'
TEST='cd apps/bff && tsc --noEmit && bun test src/app.security.test.ts src/app.test.ts'
MUTANTS=[
('고침을 뺌',A,"      maxAge: PREFLIGHT_MAX_AGE_SECONDS,\n",""),
('밀리초로 적음',A,"= 2 * 60 * 60;","= 2 * 60 * 60 * 1000;"),
('X-Client를 허락',A,"'Content-Type', 'Authorization'","'Content-Type', 'Authorization', 'X-Client'"),
('아무 출처나 허락',A,"      origin: deps.config.allowedOrigins,\n","      origin: (origin) => origin,\n"),
]
