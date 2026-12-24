I='apps/bff/src/index.ts'; P='apps/bff/src/platform/db/postgres.ts'; C='scripts/ci/check-app-connection-limit.ts'
TEST='bun test scripts/ci/check-app-connection-limit.test.ts && cd apps/bff && NO_COLOR=1 bun test src/index.test.ts'
MUTANTS=[
('요청 풀로 점검(main)',I,"execute(readinessDb)","execute(db)"),
('점검하지 않음',I,"      await sql`select 1`.execute(readinessDb);\n",""),
('필수가 아님',I,"    required: true,","    required: false,"),
('응답 상한을 요청과 같게',I,"answerWithinMs: DEFAULT_READINESS_TIMEOUT_MS","answerWithinMs: 30_000"),
('응답 상한 없이',P,"    responseTimeoutMs: answerWithinMs,","    responseTimeoutMs: null,"),
('검사가 점검의 연결을 세지 않음',C,"(poolSize + READINESS_CONNECTIONS)","poolSize"),
('끝날 때 닫지 않음',I,", () => readinessDb.destroy()",""),
('연결 둘',P,"poolSize: READINESS_CONNECTIONS","poolSize: 2"),
]
