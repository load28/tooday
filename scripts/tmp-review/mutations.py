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
 ('a5 server drops the last match', S, STATE, STATE + '.slice(0, -1)', [WEB]),
 ('b1 stack first line only', L, 'error.stack :', "error.stack?.split('\\n')[0] :", [WEB]),
 ('b2 stack with the cause', L, 'error.stack :', '`${error.stack} ${error.cause}` :', [WEB]),
 ('e1 no shape check', L, 'return result.success ? result.output : undefined;', 'return read() as v.InferOutput<TSchema>;', [WEB]),
 ('e2 read throws out', L, '  } catch {\n    return undefined;', '  } catch (error) {\n    throw error;', [WEB]),
 ('e3 stack read outside readAs', L, 'readAs(v.string(), () => (error instanceof Error ? error.stack : undefined))', '(error instanceof Error ? error.stack : undefined)', [WEB]),
 ('e4 trace read outside readAs', L, '...readAs(errorTraceSchema, () => errorTraceOf(error))', '...(errorTraceOf(error) as LogFields)', [WEB]),
 ('e5 stack any value but bigint', L, 'readAs(v.string(), ', "readAs(v.custom((x) => typeof x !== 'bigint') as v.GenericSchema<string>, ", [WEB]),
 ('e6 causes without fallback', T, 'causes: v.fallback(v.optional(v.string()), undefined)', 'causes: v.optional(v.string())', [WEB]),
 ('e7 causes any', T, 'causes: v.fallback(v.optional(v.string()), undefined)', 'causes: v.any()', [WEB]),
 ('e8 httpStatus without fallback', T, 'httpStatus: v.fallback(v.optional(v.number()), undefined)', 'httpStatus: v.optional(v.number())', [WEB]),
 ('e9 plain cause lost', T, 'return { causes: error instanceof Error ? causesOf(error.cause) : undefined };', 'return {};', [WEB]),
 ('e10 loose schema', T, 'errorTraceSchema = v.object(', 'errorTraceSchema = v.looseObject(', [WEB]),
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
