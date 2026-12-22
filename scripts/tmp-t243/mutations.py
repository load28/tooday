import subprocess, sys
W = 'apps/web/src/'
L, S, T, R = W + 'app/route-failure-log.ts', W + 'server.ts', W + 'app/response-free-errors.ts', 'packages/shared/src/log-record.ts'
WEB = ('apps/web', ['bun', 'run', 'test', 'src/app/route-failure-log.test.ts', 'src/server.test.ts'])
TYPES = ('apps/web', ['bun', 'run', 'typecheck'])
SHARED = ('packages/shared', ['bun', 'test', 'src'])
BFF = ('apps/bff', ['bun', 'test', 'src/platform/logging.test.ts'])
FIND = "matches.find(({ status }) => status === 'error')"
M = [
 ('1 콜백이 찍지 않음', S, "  logRouteFailure(context.router.state.matches);\n", "", [WEB]),
 ('2 결과를 돌려주지 않음', S, "return defaultStreamHandler(context)", "defaultStreamHandler(context)", [WEB]),
 ('2b 그린 뒤에 찍음', S, "  logRouteFailure(context.router.state.matches);\n  return defaultStreamHandler(context);", "  const result = defaultStreamHandler(context);\n  logRouteFailure(context.router.state.matches);\n  return result;", [WEB]),
 ('2c 다른 context를 넘김', S, "defaultStreamHandler(context)", "defaultStreamHandler({ ...context })", [WEB]),
 ('2d 기본 진입점을 그대로 씀', S, "createStartHandler(streamHandler)", "createStartHandler(defaultStreamHandler)", [WEB]),
 ('2e 마지막 match만 넘김', S, "context.router.state.matches", "context.router.state.matches.slice(-1)", [WEB]),
 ('2f 첫 match만 넘김', S, "context.router.state.matches", "context.router.state.matches.slice(0, 1)", [WEB]),
 ('2g GET일 때만 찍음', S, "  logRouteFailure(", "  if (context.request.method === 'GET') logRouteFailure(", [WEB]),
 ('2h 실패한 match만 넘김', S, "context.router.state.matches", "context.router.state.matches.filter(({ status }: { status: string }) => status === 'error')", [WEB]),
 ('3 notFound도 실패', L, "status === 'error'", "status !== 'success'", [WEB]),
 ('4 error가 있는 match', L, FIND, "matches.find(({ error }) => error !== undefined)", [WEB]),
 ('5 마지막 match만', L, FIND, "matches.slice(-1).find(({ status }) => status === 'error')", [WEB]),
 ('5b 첫 match만', L, FIND, "matches.slice(0, 1).find(({ status }) => status === 'error')", [WEB]),
 ('6 failedRouteId에 마지막 라우트', L, "failedRouteId: failed.routeId", "failedRouteId: matches.at(-1)?.routeId", [WEB]),
 ('6b routeId에 실패한 라우트', L, "routeId: matches.at(-1)?.routeId", "routeId: failed.routeId", [WEB]),
 ('7 routeId 대신 pathname', L, "routeId: matches.at(-1)?.routeId", "routeId: (matches.at(-1) as any)?.pathname", [WEB]),
 ('7b routeId 대신 id', L, "routeId: matches.at(-1)?.routeId", "routeId: (matches.at(-1) as any)?.id", [WEB]),
 ('7c failedRouteId 대신 id', L, "failedRouteId: failed.routeId", "failedRouteId: (failed as any).id", [WEB]),
 ('7d 쿼리를 더함', L, "    failedRouteId:", "    search: JSON.stringify((failed as any).search),\n    failedRouteId:", [WEB]),
 ('8 오류를 inspect해 실음', L, "(error instanceof Error ? error.stack : undefined)", "inspect(error)", [WEB]),
 ('8b 오류를 JSON으로 실음', L, "(error instanceof Error ? error.stack : undefined)", "JSON.stringify(error)", [WEB]),
 ('8c 오류 객체를 통째로(typecheck)', L, "    message: errorMessage(error),", "    message: errorMessage(error),\n    error,", [TYPES]),
 ('8d 스키마 없이 세 칸을 실음(typecheck)', L, "...readAs(errorTraceSchema, () => errorTraceOf(error))", "trace: errorTraceOf(error)", [TYPES]),
 ('9 meta를 스키마 없이', L, "...readAs(errorTraceSchema, () => errorTraceOf(error))", "...(errorTraceOf(error) as object)", [WEB]),
 ('9b 모르는 칸을 남기는 스키마', T, "errorTraceSchema = v.object(", "errorTraceSchema = v.looseObject(", [WEB]),
 ('10 httpStatus를 뺌', T, "  httpStatus: v.fallback(v.optional(v.number()), undefined),\n", "", [WEB]),
 ('10b requestId를 뺌', T, "  requestId: v.fallback(v.optional(v.string()), undefined),\n", "", [WEB]),
 ('10c causes를 뺌', T, "  causes: v.fallback(v.optional(v.string()), undefined),\n", "", [WEB]),
 ('10d 세 칸을 모두 뺌', L, "    ...readAs(errorTraceSchema, () => errorTraceOf(error)),\n", "", [WEB]),
 ('10e causes가 틀리면 세 칸을 모두 잃음', T, "causes: v.fallback(v.optional(v.string()), undefined)", "causes: v.optional(v.string())", [WEB]),
 ('10f causes의 타입을 보지 않음', T, "causes: v.fallback(v.optional(v.string()), undefined)", "causes: v.optional(v.any())", [WEB]),
 ('11 tRPC가 아닌 오류의 causes를 뺌', T, "return { causes: error instanceof Error ? causesOf(error.cause) : undefined };", "return {};", [WEB]),
 ('12 causes에 원인의 문구', T, "`${error.name}(${error.code})` : error.name", "`${error.name}(${error.code}) ${error.message}` : `${error.name} ${error.message}`", [WEB]),
 ('13 error.message', L, "errorMessage(error)", "(error as Error).message", [WEB]),
 ('13b String(error)', L, "errorMessage(error)", "String(error)", [WEB]),
 ('14 여러 줄 JSON', L, "new Date().toISOString())))", "new Date().toISOString()), null, 2))", [WEB]),
 ('14b JSON이 아님', L, "console.error(JSON.stringify(buildLogRecord('error', 'ssr_route_failed', failure, new Date().toISOString())))", "console.error('ssr_route_failed', failure)", [WEB]),
 ('15 console.log', L, "console.error(", "console.log(", [WEB]),
 ('16 예약 칸 보호를 뺌', R, "RESERVED_LOG_KEYS.has(key) ? `field_${key}` : key", "key", [WEB, SHARED, BFF]),
 ('16b message만 보호를 뺌', R, "'message', 'instance'", "'instance'", [WEB, SHARED, BFF]),
 ('16c instance만 보호를 뺌', R, "'message', 'instance'", "'message'", [SHARED, BFF]),
 ('17 실패가 없어도 찍음', L, "if (!failed) return undefined;", "if (!failed) return { routeId: matches.at(-1)?.routeId };", [WEB]),
 ('18 warn으로', L, "'error', 'ssr_route_failed'", "'warn', 'ssr_route_failed'", [WEB]),
 ('18b 다른 이름', L, "'ssr_route_failed'", "'ssr_failed'", [WEB]),
 ('19 stack을 뺌', L, "    stack: readAs(v.string(), () => (error instanceof Error ? error.stack : undefined)),\n", "", [WEB]),
 ('20 failedRouteId를 뺌', L, "    failedRouteId: failed.routeId,\n", "", [WEB]),
 ('21 errorMessage가 던짐', R, "return `[unprintable ${typeof error}]`;", "throw new Error('x');", [WEB, BFF]),
 ('21b 읽다 던지면 그대로 던짐', L, "  } catch {\n    return undefined;", "  } catch (thrown) {\n    throw thrown;", [WEB]),
 ('21c 스택을 바로 읽음', L, "stack: readAs(v.string(), () => (error instanceof Error ? error.stack : undefined))", "stack: error instanceof Error ? error.stack : undefined", [WEB]),
 ('21d 스택의 타입을 보지 않음', L, "readAs(v.string(),", "readAs(v.any(),", [WEB]),
 ('21e BigInt만 거름', L, "readAs(v.string(),", "readAs(v.custom<string>((x) => typeof x !== 'bigint'),", [WEB]),
 ('21f 맞지 않아도 실음', L, "result.success ? result.output : undefined", "result.output as never", [WEB]),
 ('21g 글자로 바꿈', L, "() => (error instanceof Error ? error.stack : undefined)", "() => (error instanceof Error ? String(error.stack) : undefined)", [WEB]),
 ('21h 한꺼번에 읽음', L, "stack: readAs(v.string(), () => (error instanceof Error ? error.stack : undefined)),\n    ...readAs(errorTraceSchema, () => errorTraceOf(error))", "...readAs(v.looseObject({ stack: v.optional(v.string()) }), () => ({ stack: error instanceof Error ? error.stack : undefined, ...(errorTraceOf(error) as object) }))", [WEB]),
 ('22 시각 대신 빈 값', L, "new Date().toISOString()", "''", [WEB]),
 ('23 칸 순서를 바꿈(BFF 줄)', R, "return { level, time, message, ...", "return { time, level, message, ...", [SHARED, BFF]),
 ('23b instance를 맨 뒤로(BFF 줄)', R, "...(instance === undefined ? {} : { instance }), ...safe }", "...safe, ...(instance === undefined ? {} : { instance }) }", [SHARED]),
 ('24 줄마다 instance 자리(없을 때도)', R, "...(instance === undefined ? {} : { instance })", "instance: instance ?? null", [WEB, SHARED, BFF]),
]
bad = 0
for cwd, command in [WEB, TYPES, SHARED, BFF]:
    result = subprocess.run(command, cwd=cwd, capture_output=True, text=True)
    print('baseline', cwd, command[-1], result.returncode, flush=True)
    if result.returncode != 0: print(result.stdout[-3000:], result.stderr[-3000:]); sys.exit(1)
for name, file, before, after, runs in M:
    source = open(file).read()
    assert before in source, name
    text = source.replace(before, after)
    if 'inspect(' in after: text = "import { inspect } from 'node:util';\n" + text
    open(file, 'w').write(text)
    try:
        for cwd, command in runs:
            code = subprocess.run(command, cwd=cwd, capture_output=True, text=True).returncode
            if code == 0: bad += 1
            print(('MISSED' if code == 0 else 'caught'), '|', name, '|', cwd, flush=True)
    finally:
        open(file, 'w').write(source)
print(len(M), 'mutations,', bad, 'missed')
sys.exit(1 if bad else 0)
