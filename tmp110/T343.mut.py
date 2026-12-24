R='apps/bff/src/platform/readiness.ts'; I='apps/bff/src/index.ts'
TEST='cd apps/bff && NO_COLOR=1 bun test src/platform/readiness.test.ts src/index.test.ts src/app.test.ts 2>&1'
MUTANTS=[
('매번 남김',R,"      if (outage.reasons.has(reason)) return;\n",""),
('까닭이 바뀌어도 안 남김',R,"if (outage.reasons.has(reason)) return;","if (outage.reasons.size > 0) return;"),
('까닭을 메시지로만 가림',R,"failure.code ?? failure.message;","failure.message;"),
('되어도 장애를 안 비움',R,"      outage = null;\n",""),
('다시 된 것을 안 남김',R,"      logger.info('readiness_check_recovered', { ...fields, failedForMs: Math.round(performance.now() - outage.startedAt) });\n",""),
('될 때마다 남김',R,"      if (!outage) return;\n","      outage ??= { startedAt: performance.now(), reasons: new Set() };\n"),
('시간을 마지막 실패부터 잼',R,"      const failure = failureFields(error);","      outage.startedAt = performance.now();\n      const failure = failureFields(error);"),
('종료 중의 실패도 남김',R,"if (!draining) outages.failed(error);","outages.failed(error);"),
('코드를 안 남김',R,"? { code: error.code, message }","? { message }"),
('글자가 아닌 코드도 남김',R," && typeof error.code === 'string'",""),
('점검 이름을 안 남김',R,"{ check: item.name }","{}"),
('점검이 장애를 함께 씀',R,"const watched = checks.map((item) => ({ item, outages: createOutageLog(logger, { check: item.name }) }));","const shared = createOutageLog(logger, { check: checks[0]?.name });\n  const watched = checks.map((item) => ({ item, outages: shared }));"),
('선택 점검은 안 남김',R,"if (!draining) outages","if (!draining && item.required) outages"),
('info로 남김',R,"logger.warn('readiness","logger.info('readiness"),
('index가 로거를 안 넘김',I,"  { logger },\n);","  { logger: { info() {}, warn() {}, error() {} } },\n);"),
]
