import subprocess, sys
W = 'apps/web/src/'
L, S, T, R = W + 'app/route-failure-log.ts', W + 'server.ts', W + 'app/response-free-errors.ts', 'packages/shared/src/log-record.ts'
WEB = ('apps/web', ['bun', 'run', 'test', 'src/app/route-failure-log.test.ts', 'src/server.test.ts', 'src/app/response-free-errors.test.ts'])
SHARED = ('packages/shared', ['bun', 'test', 'src'])
BFF = ('apps/bff', ['bun', 'test', 'src/platform/logging.test.ts'])
STATE = 'context.router.state.matches'
M = [
 ('a1 server passes only the last match', S, STATE, STATE + '.slice(-1)', [WEB]),
 ('a2 server passes only the first match', S, STATE, STATE + '.slice(0, 1)', [WEB]),
 ('a3 server logs only GET', S, '  logRouteFailure(', "  if (context.request.method === 'GET') logRouteFailure(", [WEB]),
 ('a4 fetch drops options', S, 'fetch: createStartHandler(streamHandler)', 'fetch: (request) => createStartHandler(streamHandler)(request)', [WEB]),
 ('b1 stack first line only', L, 'error.stack :', "error.stack?.split('\\n')[0] :", [WEB]),
 ('b2 stack with the cause', L, 'error.stack :', '`${error.stack} ${error.cause}` :', [WEB]),
 ('b3 only Error values', L, "if (!failed) return", "if (!(failed?.error instanceof Error)) return", [WEB]),
 ('b4 second argument', L, "new Date().toISOString())));", "new Date().toISOString())), matches.length);", [WEB]),
 ('b5 stack only for tRPC errors', L, 'error instanceof Error ? error.stack', "error instanceof Error && error.name === 'TRPCClientError' ? error.stack", [WEB]),
 ('b6 message of the first Error line only', L, 'errorMessage(failed.error)', "errorMessage(failed.error).split(' ')[0]", [WEB]),
 ('c1 meta of any error', T, 'error instanceof TRPCClientError ? error.meta : undefined)', '(error as any)?.meta)', [WEB]),
 ('c2 request id not checked', T, 'acceptRequestId(response?.headers.get(REQUEST_ID_HEADER) ?? undefined)', '(response?.headers.get(REQUEST_ID_HEADER) ?? undefined)', [WEB]),
 ('c3 inner cause dropped', T, "return cause.cause instanceof Error ? `${nameWithCode(cause)} ← ${nameWithCode(cause.cause)}` : nameWithCode(cause);", 'return nameWithCode(cause);', [WEB]),
 ('d1 level unprotected', R, "'level', 'time'", "'time'", [SHARED, BFF]),
 ('d2 time unprotected', R, "'level', 'time'", "'level'", [SHARED, BFF]),
 ('d3 undefined kept as null', R, '] = value;', '] = value ?? null;', [WEB, SHARED, BFF]),
]
for cwd, command in [WEB, SHARED, BFF]:
    r = subprocess.run(command, cwd=cwd, capture_output=True, text=True)
    print('baseline', cwd, r.returncode, flush=True)
    if r.returncode: print(r.stdout[-2000:], r.stderr[-2000:]); sys.exit(1)
for name, file, before, after, runs in M:
    source = open(file).read()
    assert before in source, name
    open(file, 'w').write(source.replace(before, after))
    try:
        codes = [subprocess.run(c, cwd=d, capture_output=True, text=True).returncode for d, c in runs]
        print('caught' if any(codes) else 'MISSED', '|', name, '|', codes, flush=True)
    finally:
        open(file, 'w').write(source)
