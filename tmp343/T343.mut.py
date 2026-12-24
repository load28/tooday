R='apps/bff/src/platform/readiness.ts'; I='apps/bff/src/index.ts'; L='apps/bff/src/platform/logging.ts'; P='apps/bff/src/platform/db/postgres.ts'
TEST='cd apps/bff && NO_COLOR=1 bun test src/platform/readiness.test.ts src/index.test.ts src/app.test.ts src/platform/logging.test.ts src/platform/db/postgres.test.ts 2>&1'
REC="      logger.info('readiness_check_recovered', { check, failedForMs: Math.round(performance.now() - outage.startedAt) });\n"
MUTANTS=[
('매번 남김',R,"      if (outage.loggedReasons.has(reason)) return;\n",""),
('바로 앞 까닭과만 견줌',R,"      outage.loggedReasons.add(reason);\n","      outage.loggedReasons.clear();\n      outage.loggedReasons.add(reason);\n"),
('까닭이 바뀌어도 안 남김',R,"if (outage.loggedReasons.has(reason)) return;","if (outage.loggedReasons.size > 0) return;"),
('까닭을 메시지로만 가림',R,"failure.code ?? failure.message;","failure.message;"),
('까닭을 코드로만 가림',R,"failure.code ?? failure.message;","String(failure.code);"),
('되어도 장애를 안 비움',R,"      outage = null;\n",""),
('다시 된 것을 안 남김',R,REC,""),
('될 때마다 남김',R,"      if (!outage) return;\n","      outage ??= { startedAt: performance.now(), loggedReasons: new Set() };\n"),
('시간을 마지막 실패부터 잼',R,"      const failure = errorFields(error);","      outage.startedAt = performance.now();\n      const failure = errorFields(error);"),
('종료 중의 실패도 남김',R,"if (!draining) outageLog.failed(error);","outageLog.failed(error);"),
('코드를 안 남김',R,"{ check, ...failure }","{ check, message: failure.message }"),
('메시지를 안 남김',R,"{ check, ...failure }","{ check, code: failure.code }"),
('점검 이름을 안 남김',R,"{ check, ...failure }","{ ...failure }"),
('다시 된 줄에 점검 이름을 안 남김',R,"{ check, failedForMs","{ failedForMs"),
('점검이 장애를 함께 씀',R,"const watched = checks.map((item) => ({ item, outageLog: createOutageLog(logger, item.name) }));","const shared = createOutageLog(logger, checks[0]?.name ?? '');\n  const watched = checks.map((item) => ({ item, outageLog: shared }));"),
('선택 점검은 안 남김',R,"if (!draining) outageLog","if (!draining && item.required) outageLog"),
('info로 남김',R,"logger.warn('readiness","logger.info('readiness"),
('다시 된 것을 warn으로 남김',R,"logger.info('readiness","logger.warn('readiness"),
('까닭을 응답에 실음',R,"checks: Object.fromEntries(results.map(([item, status]) => [item.name, status])),","checks: Object.fromEntries(results.map(([item, status]) => [item.name, status])), reason: 'x',"),
('index가 로거를 안 넘김',I,"  { logger },\n);","  { logger: { info() {}, warn() {}, error() {} } },\n);"),
('글자가 아닌 코드도 남김',L," && typeof error.code === 'string' ? error.code"," ? (error.code as string)"),
('Error가 아닌 값의 코드도 읽음',L,"error instanceof Error && 'code' in error &&","typeof error === 'object' && error !== null && 'code' in error &&"),
('코드 읽기가 던짐',L,"""  try {
    return error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
  } catch {
    return undefined;
  }""","""  return error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : undefined;"""),
('오류를 통째로 실음',L,"return code === undefined ? { message } : { code, message };","return { ...(error as object), ...(code === undefined ? { message } : { code, message }) };"),
('연결 오류의 필드를 안 실음',P,"logger.warn('database_connection_error', errorFields(error))","logger.warn('database_connection_error')"),
]
