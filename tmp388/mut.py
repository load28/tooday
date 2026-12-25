import subprocess
A='apps/bff/src/app.ts';L='apps/bff/src/trpc/compressed-lists.ts';RT='apps/bff/src/modules/task/router.ts';SQ='apps/bff/src/modules/task/adapters/sql/sync-reader.ts';MR='apps/bff/src/modules/task/adapters/memory/sync-reader.ts';C='apps/bff/src/trpc/cache.ts'
O="  app.on('GET', COMPRESSED_LIST_PATHS, compress());\n"
G="['snapshot', 'range', 'changes', 'project', 'projects']"
def W(cond): return f"  app.use(`${{TRPC_ENDPOINT}}/*`, async (c, next) => ({cond} ? compress()(c, next) : next()));\n"
M=[('바꾸지 않음',A,[(O,O)]),
('byId도 압축(받은 id가 그대로 답에)',L,[(G,G[:-1]+", 'byId']")]),
('이름이 앞에 오는 묶은 요청까지(startsWith)',A,[(O,W('COMPRESSED_LIST_PATHS.some((p) => c.req.path.startsWith(p))'))]),
('묶은 요청 중 목록만 든 것까지',A,[(O,W("c.req.path.slice(6).split(',').every((p) => COMPRESSED_LIST_PATHS.includes(`${TRPC_ENDPOINT}/${p}`))"))]),
('공개 설정도 압축',A,[(O,O+"  app.get(`${TRPC_ENDPOINT}/pub.appConfig`, compress());\n")]),
('SSE 경로에도 compress',A,[(O,O+"  app.get(SYNC_EVENTS_PATH, compress());\n")]),
('CORS보다 앞에 둠',A,[(O,''),("  // 쿠키 인증에는 credentials CORS가 필수\n",O)]),
('모두에게(Accept-Encoding을 보지 않고)',A,[(O,"  app.on('GET', COMPRESSED_LIST_PATHS, async (c, next) => { await next(); c.res = new Response(c.res.body!.pipeThrough(new CompressionStream('gzip')), c.res); c.res.headers.set('Content-Encoding', 'gzip'); c.header('Vary', 'Origin, Accept-Encoding'); });\n")]),
('Vary 없이',A,[(O,"  app.on('GET', COMPRESSED_LIST_PATHS, async (c, next) => { await compress()(c, next); c.res.headers.set('Vary', 'Origin'); });\n")]),
('project가 받은 id를 하나 더 적음',RT,[('return { project, tasks: taskList };','return { project, tasks: taskList, asked: input.projectId } as ProjectDetailResponse;')]),
('SQL 저장소만 받은 커서를 되돌려 적음',SQ,[('cursor: window.upTo, hasMore','cursor: Math.max(cursor, window.upTo), hasMore')]),
('changes가 받은 limit을 되돌려 적음',MR,[('cursor: window.upTo, hasMore: pageEnd !== undefined }','cursor: window.upTo, hasMore: pageEnd !== undefined, limit }')]),
('목록의 답에 사용자 id',RT,[('return taskSync.range({ userId: ctx.userId, ...input });','return { ...(await taskSync.range({ userId: ctx.userId, ...input })), userId: ctx.userId } as TaskRangeResponse;')]),
]
def run(name,cmd,file,subs):
    src=open(file).read();s=src
    for a,b in subs:
        assert s.count(a)==1,(name,a,s.count(a)); s=s.replace(a,b)
    open(file,'w').write(s)
    try:r=subprocess.run(cmd,shell=True,capture_output=True,text=True,errors='replace',timeout=400)
    finally:open(file,'w').write(src)
    o=r.stdout+r.stderr
    bad=sorted({l.strip()[:150] for l in o.splitlines() if '(fail)' in l or 'error:' in l})
    print(f"## [변이] {'잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
import sys
K=sys.argv[1]
if K=='new':
    for m in M: run(m[0]+' [새 테스트]','cd apps/bff; NO_COLOR=1 bun test src/compressed-lists.test.ts',m[1],m[2])
else:
    for m in M:
        if m[0].startswith(tuple(K.split('+'))): run(m[0]+' [BFF 전체]','cd apps/bff; NO_COLOR=1 bun test 2>&1',m[1],m[2])
