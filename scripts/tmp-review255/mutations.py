import json, pathlib, subprocess, sys

WEB = pathlib.Path('apps/web/src')
LINK = WEB / 'app/response-free-errors.ts'
TRPC = WEB / 'app/trpc.ts'
PARSE = WEB / 'shared/parse-output.ts'
CACHE = WEB / 'entities/task/server-cache.ts'
TESTS = ['src/app/response-free-errors.test.ts', 'src/shared/parse-output.test.ts', 'src/entities/task/server-cache.test.ts', 'src/router.test.ts']

ROUTER = WEB / 'router.tsx'
RESULT = "    result: { error: { message, code, data: { code: errorCode, httpStatus, path, appCode } } },\n    meta,\n"
UNREADABLE = "return new TRPCClientError(UNREADABLE_RESPONSE_MESSAGE, { meta });"
TRACE = "const meta = traceOf(error);"
FORWARD = "observer.error(withoutResponse(error))"
SAFE_THROW = "throw new Error(`${name} 스키마에 맞지 않습니다: ${problems.join(', ')}`);"
CODE = "`${error.name}(${error.code})` : error.name"
TWO = "return cause.cause instanceof Error ? `${nameWithCode(cause)} ← ${nameWithCode(cause.cause)}` : nameWithCode(cause);"
RETURN_LINK = "    observable((observer) =>\n      next(op).subscribe({"
END_LINK = "        complete: () => observer.complete(),\n      }),\n    );"
HEADERS = "        headers: () => resolveSsrCookieHeaders(),\n      }),\n"
LINE = "      responseFreeErrors,\n"

M = [
 ('1 링크를 뺌', [(TRPC, LINE, "")]),
 ('2 링크를 httpLink 뒤에 둠', [(TRPC, LINE, ""), (TRPC, HEADERS, HEADERS + LINE)]),
 ('S2 링크를 서버에서만 씀', [(TRPC, LINE, "      ...(typeof window === 'undefined' ? [responseFreeErrors] : []),\n")]),
 ('3 원래 오류를 넘김', [(LINK, FORWARD, "observer.error(error)")]),
 ('4 meta를 통째로 옮김', [(LINK, TRACE, "const meta = error.meta;")]),
 ('5 responseJSON을 함께 담음', [(LINK, TRACE, "const meta = { ...traceOf(error), responseJSON: error.meta?.responseJSON };")]),
 ('5b response를 함께 담음', [(LINK, TRACE, "const meta = { ...traceOf(error), response: error.meta?.response };")]),
 ('6a 원래 오류를 cause로(tRPC 오류)', [(LINK, RESULT, RESULT + "    cause: error,\n")]),
 ('6b 원래 오류를 cause로(읽지 못한 응답)', [(LINK, UNREADABLE, "return new TRPCClientError(UNREADABLE_RESPONSE_MESSAGE, { meta, cause: error });")]),
 ('7 읽지 못한 응답에 원래 메시지를 씀', [(LINK, UNREADABLE, "return new TRPCClientError(error.message, { meta });")]),
 ('7b 원인을 메시지에 붙임', [(LINK, UNREADABLE, "return new TRPCClientError([UNREADABLE_RESPONSE_MESSAGE, meta.causes].filter(Boolean).join(' ← '), { meta });")]),
 ('8 cause를 그대로 실음', [(LINK, UNREADABLE, "return new TRPCClientError(UNREADABLE_RESPONSE_MESSAGE, { meta, cause: error.cause as Error });")]),
 ('8b 원인의 메시지를 적음', [(LINK, CODE, "`${error.message}(${error.code})` : error.message")]),
 ('9 원인을 버림', [(LINK, "causes: causesOf(cause),", "causes: undefined,")]),
 ('9b 원인의 원인을 뺌', [(LINK, TWO, "return nameWithCode(cause);")]),
 ('9c 코드를 버림', [(LINK, CODE, "error.name : error.name")]),
 ('9d 숫자 코드도 적음', [(LINK, " && typeof error.code === 'string'", "")]),
 ('9e 원인을 재귀로 읽음', [(LINK, TWO, "return [nameWithCode(cause), causesOf(cause.cause)].filter(Boolean).join(' ← ');")]),
 ('T1 HTTP 상태를 뺌', [(LINK, "httpStatus: response?.status,", "httpStatus: undefined,")]),
 ('T2 요청 id를 뺌', [(LINK, "requestId: acceptRequestId(response?.headers.get(REQUEST_ID_HEADER) ?? undefined),", "requestId: undefined,")]),
 ('T3 요청 id를 검사 없이 담음', [(LINK, "acceptRequestId(response?.headers.get(REQUEST_ID_HEADER) ?? undefined)", "response?.headers.get(REQUEST_ID_HEADER) ?? undefined")]),
 ('T4a tRPC 오류에 meta를 안 담음', [(LINK, RESULT, RESULT.replace("    meta,\n", ""))]),
 ('T4b 읽지 못한 응답에 meta를 안 담음', [(LINK, UNREADABLE, "return new TRPCClientError(UNREADABLE_RESPONSE_MESSAGE);")]),
 ('10 result를 옮기지 않음', [(LINK, RESULT, "    meta,\n")]),
 ('10a data.code를 뺌', [(LINK, "data: { code: errorCode, httpStatus", "data: { httpStatus")]),
 ('10b appCode를 뺌', [(LINK, "path, appCode } } }", "path } } }")]),
 ('10c httpStatus를 뺌', [(LINK, "data: { code: errorCode, httpStatus, path", "data: { code: errorCode, path")]),
 ('10d path를 뺌', [(LINK, "httpStatus, path, appCode } } }", "httpStatus, appCode } } }")]),
 ('10e shape을 통째로 옮김', [(LINK, RESULT, "    result: { error: shape },\n    meta,\n")]),
 ('10f data를 통째로 옮김', [(LINK, RESULT, "    result: { error: { message, code, data } },\n    meta,\n")]),
 ('10g data 확인을 뺌', [(LINK, "if (!shape || !data)", "if (!shape)")]),
 ('10h shape의 code를 뺌', [(LINK, "error: { message, code, data:", "error: { message, data:")]),
 ('11 구독 해제를 돌려주지 않음', [(LINK, RETURN_LINK, "    observable((observer) => {\n      next(op).subscribe({"), (LINK, END_LINK, "        complete: () => observer.complete(),\n      });\n    });")]),
 ('12a complete를 넘기지 않음', [(LINK, "complete: () => observer.complete(),", "")]),
 ('12b next를 넘기지 않음', [(LINK, "next: (value) => observer.next(value),", "")]),
 ('13 issue.message를 씀', [(PARSE, "${issue.type}", "${issue.message}")]),
 ('13b 칸 이름을 뺌', [(PARSE, "${v.getDotPath(issue) ?? '(전체)'}", "(전체)")]),
 ('13c 첫 문제만 적음', [(PARSE, "result.issues.map(", "result.issues.slice(0, 1).map(")]),
 ('14 ValiError를 cause로 실음', [(PARSE, SAFE_THROW, SAFE_THROW.replace("`);", "`, { cause: new v.ValiError(result.issues) });"))]),
 ('15a 태스크를 v.parse로', [(CACHE, "parseOutput('task', taskSchema, task)", "v.parse(taskSchema, task)")]),
 ('15b 프로젝트를 v.parse로', [(CACHE, "parseOutput('project', projectSchema, project)", "v.parse(projectSchema, project)")]),
 ('15c hydrate를 v.parse로', [(ROUTER, "parseOutput('hydration', hydrationSchema, state)", "v.parse(hydrationSchema, state)")]),
 ('16 틀려도 값을 돌려줌', [(PARSE, SAFE_THROW, "void problems; void name; return value as v.InferOutput<TSchema>;")]),
 ('16b 스키마 결과 대신 원래 값을 돌려줌', [(PARSE, "return result.output;", "return value as v.InferOutput<TSchema>;")]),
 ('R3 첫 문제에서 멈춤', [(PARSE, "v.safeParse(schema, value)", "v.safeParse(schema, value, { abortEarly: true })")]),
 ('R4 이름 대신 클래스 이름', [(LINK, ": error.name;", ": error.constructor.name;")]),
 ('R6 스택을 옮김', [(LINK, UNREADABLE, "return Object.assign(new TRPCClientError(UNREADABLE_RESPONSE_MESSAGE, { meta }), { stack: error.stack });")]),
 ('R7 응답 주소를 함께 담음', [(LINK, TRACE, "const meta = { ...traceOf(error), url: error.meta?.response instanceof Response ? error.meta.response.url : undefined };")]),
 ('R8 요청 id 길이 제한을 품', [(pathlib.Path('packages/shared/src/request-id.ts'), "/^[A-Za-z0-9._-]{8,64}$/", "/[A-Za-z0-9._-]{8,64}/")]),
]

ALL = len(M)
M = M[int(sys.argv[1])::6] if len(sys.argv) > 1 else M
OUTPUT = pathlib.Path('apps/web/.vitest/json/output.json')

def run():
    OUTPUT.unlink(missing_ok=True)
    p = subprocess.run(['bun', 'run', '--cwd', 'apps/web', 'test', '--reporter=json', *TESTS], capture_output=True, text=True, timeout=240)
    if not OUTPUT.exists(): return p.returncode, None, (p.stdout + p.stderr)[-1500:]
    data = json.loads(OUTPUT.read_text())
    failed = [(a['title'], (a['failureMessages'] or [''])[0].split('\n')[0][:160]) for f in data['testResults'] for a in f['assertionResults'] if a['status'] == 'failed']
    broken = [f['message'][:300] for f in data['testResults'] if f['status'] == 'failed' and not f['assertionResults']]
    return p.returncode, failed, broken

code, failed, broken = run()
print('기준', code, failed, broken, flush=True)
if code: sys.exit(1)
survived = []
for name, edits in M:
    originals = {path: path.read_text() for path, _, _ in edits}
    try:
        for path, old, new in edits:
            text = path.read_text()
            assert text.count(old) == 1, (name, old, text.count(old))
            path.write_text(text.replace(old, new))
        code, failed, broken = run()
    finally:
        for path, text in originals.items(): path.write_text(text)
    status = '실패함' if failed else ('실행 안 됨' if code else '살아남음')
    if status != '실패함': survived.append(name)
    print(f'## {name}: {status} {len(failed or [])}개')
    for title, message in (failed or [])[:4]: print('   -', title, '|', message)
    if broken: print('   broken', broken)
    sys.stdout.flush()
print('전체', ALL, '이 조각', len(M), '살아남음', survived)
sys.exit(1 if survived else 0)
