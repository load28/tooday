import json, pathlib, subprocess, sys

WEB = pathlib.Path('apps/web/src')
LINK = WEB / 'app/response-free-errors.ts'
TRPC = WEB / 'app/trpc.ts'
PARSE = WEB / 'shared/parse-output.ts'
CACHE = WEB / 'entities/task/server-cache.ts'
TESTS = ['src/app/response-free-errors.test.ts', 'src/shared/parse-output.test.ts', 'src/entities/task/server-cache.test.ts']

NEW_SHAPE = "result: { error: { message, code, data: { code: errorCode, httpStatus, path, appCode } } },"
SIG = "withoutResponse({ shape, data, cause }: AppClientError)"
UNREADABLE_CALL = "return unreadableResponse(cause);"
UNREADABLE = "return new TRPCClientError(['BFF 응답을 읽지 못했습니다', ...causeChain(cause).map(nameWithCode)].join(' ← '));"
TEXT = "['BFF 응답을 읽지 못했습니다', ...causeChain(cause).map(nameWithCode)].join(' ← ')"
FORWARD = "observer.error(withoutResponse(error))"
SAFE = "const problems = result.issues.map((issue) => `${v.getDotPath(issue) ?? '(전체)'}: ${issue.type}`);"
THROW = "throw new Error(`${name} 스키마에 맞지 않습니다: ${problems.join(', ')}`);"
RETURN_LINK = "    observable((observer) =>\n      next(op).subscribe({"
END_LINK = "        complete: () => observer.complete(),\n      }),\n    );"

M = [
 ('1 링크를 뺌', [(TRPC, "      responseFreeErrors,\n", "")]),
 ('2 링크를 httpLink 뒤에 둠', [(TRPC, "      responseFreeErrors,\n", ""), (TRPC, "        headers: () => resolveSsrCookieHeaders(),\n      }),\n", "        headers: () => resolveSsrCookieHeaders(),\n      }),\n      responseFreeErrors,\n")]),
 ('3 원래 오류를 넘김', [(LINK, FORWARD, "observer.error(error)")]),
 ('4a tRPC 오류에 meta를 옮김', [(LINK, SIG, "withoutResponse({ shape, data, cause, meta }: AppClientError)"), (LINK, NEW_SHAPE, NEW_SHAPE + " meta,")]),
 ('4b 읽지 못한 응답에 meta를 옮김', [(LINK, SIG, "withoutResponse({ shape, data, cause, meta }: AppClientError)"), (LINK, UNREADABLE_CALL, "return Object.assign(unreadableResponse(cause), { meta });")]),
 ('5 responseJSON만 옮김', [(LINK, SIG, "withoutResponse({ shape, data, cause, meta }: AppClientError)"), (LINK, UNREADABLE_CALL, "return Object.assign(unreadableResponse(cause), { meta: { responseJSON: meta?.responseJSON } });")]),
 ('6a 원래 오류를 cause로(tRPC 오류)', [(LINK, SIG + ": AppClientError {", "withoutResponse(error: AppClientError): AppClientError {\n  const { shape, data, cause } = error;"), (LINK, NEW_SHAPE, NEW_SHAPE + " cause: error,")]),
 ('6b 원래 오류를 cause로(읽지 못한 응답)', [(LINK, SIG + ": AppClientError {", "withoutResponse(error: AppClientError): AppClientError {\n  const { shape, data, cause } = error;"), (LINK, UNREADABLE_CALL, "return new TRPCClientError(unreadableResponse(cause).message, { cause: error });")]),
 ('7 읽지 못한 응답에 원래 메시지를 씀', [(LINK, SIG, "withoutResponse({ shape, data, message: original }: AppClientError)"), (LINK, UNREADABLE_CALL, "return new TRPCClientError(original);")]),
 ('8 cause를 그대로 실음', [(LINK, UNREADABLE, "return new TRPCClientError(" + TEXT + ", { cause: cause as Error });")]),
 ('8b 원인의 메시지를 적음', [(LINK, "`${error.name}(${error.code})` : error.name", "`${error.message}(${error.code})` : error.message")]),
 ('9 원인을 모두 버림', [(LINK, "...causeChain(cause).map(nameWithCode)", "")]),
 ('9b 첫 원인만 적음', [(LINK, "[cause, ...causeChain(cause.cause)]", "[cause]")]),
 ('9c 코드를 버림', [(LINK, "`${error.name}(${error.code})` : error.name", "error.name : error.name")]),
 ('9d 숫자 코드도 적음', [(LINK, " && typeof error.code === 'string'", "")]),
 ('10 result를 옮기지 않음', [(LINK, NEW_SHAPE, "")]),
 ('10a data.code를 뺌', [(LINK, "data: { code: errorCode, httpStatus", "data: { httpStatus")]),
 ('10b appCode를 뺌', [(LINK, "path, appCode } } }", "path } } }")]),
 ('10c httpStatus를 뺌', [(LINK, "data: { code: errorCode, httpStatus, path", "data: { code: errorCode, path")]),
 ('10d path를 뺌', [(LINK, "httpStatus, path, appCode } } }", "httpStatus, appCode } } }")]),
 ('10e shape을 통째로 옮김', [(LINK, NEW_SHAPE, "result: { error: shape },")]),
 ('10f data를 통째로 옮김', [(LINK, NEW_SHAPE, "result: { error: { message, code, data } },")]),
 ('10g data 확인을 뺌', [(LINK, "if (!shape || !data)", "if (!shape)")]),
 ('10h shape의 code를 뺌', [(LINK, "error: { message, code, data:", "error: { message, data:")]),
 ('11 구독 해제를 돌려주지 않음', [(LINK, RETURN_LINK, "    observable((observer) => {\n      next(op).subscribe({"), (LINK, END_LINK, "        complete: () => observer.complete(),\n      });\n    });")]),
 ('12a complete를 넘기지 않음', [(LINK, "complete: () => observer.complete(),", "")]),
 ('12b next를 넘기지 않음', [(LINK, "next: (value) => observer.next(value),", "")]),
 ('13 issue.message를 씀', [(PARSE, "${issue.type}", "${issue.message}")]),
 ('13b 칸 이름을 뺌', [(PARSE, "${v.getDotPath(issue) ?? '(전체)'}", "(전체)")]),
 ('13c 첫 문제만 적음', [(PARSE, "result.issues.map(", "result.issues.slice(0, 1).map(")]),
 ('14 ValiError를 cause로 실음', [(PARSE, THROW, THROW.replace("`);", "`, { cause: new v.ValiError(result.issues) });"))]),
 ('15a 프로젝트만 고침', [(CACHE, "parseOutput('task', taskSchema, task)", "v.parse(taskSchema, task)")]),
 ('15b 태스크만 고침', [(CACHE, "parseOutput('project', projectSchema, project)", "v.parse(projectSchema, project)")]),
 ('16 틀려도 값을 돌려줌', [(PARSE, THROW, "void problems; void name; return value as v.InferOutput<TSchema>;")]),
 ('16b 스키마 결과 대신 원래 값을 돌려줌', [(PARSE, "return result.output;", "return value as v.InferOutput<TSchema>;")]),
 ('R1 링크를 서버에서만 씀', [(TRPC, "      responseFreeErrors,\n", "      ...(typeof window === 'undefined' ? [responseFreeErrors] : []),\n")]),
 ('R2 링크를 브라우저에서만 씀', [(TRPC, "      responseFreeErrors,\n", "      ...(typeof window === 'undefined' ? [] : [responseFreeErrors]),\n")]),
 ('R3 첫 문제에서 멈춤', [(PARSE, "v.safeParse(schema, value)", "v.safeParse(schema, value, { abortEarly: true })")]),
 ('R4 이름 대신 클래스 이름', [(LINK, ": error.name;", ": error.constructor.name;")]),
 ('R5 이름표를 서로 바꿈', [(CACHE, "parseOutput('task', taskSchema", "parseOutput('project', taskSchema")]),
 ('R6 스택을 옮김', [(LINK, SIG, "withoutResponse({ shape, data, cause, stack }: AppClientError)"), (LINK, UNREADABLE_CALL, "return Object.assign(unreadableResponse(cause), { stack });")]),
]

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
print('전체', len(M), '살아남음', survived)
sys.exit(1 if survived else 0)
