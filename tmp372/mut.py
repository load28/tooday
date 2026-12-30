import subprocess
A='apps/bff/src/app.ts';L='apps/bff/src/trpc/compressed-lists.ts';R='apps/bff/src/modules/task/adapters/memory/sync-reader.ts'
O="  app.on('GET', COMPRESSED_LIST_PATHS, compress());\n"
G="['snapshot', 'range', 'changes', 'project', 'projects']"
N=['snapshot','range','changes','project','projects']
E="  app.get(\n    SYNC_EVENTS_PATH,"
M=[('바꾸지 않음',A,[(O,O)]),('압축하지 않음',A,[(O,'')]),
('모든 답을 압축',A,[(O,"  app.use('*', compress());\n")]),
('업무의 답을 모두 압축(배치·인사이트)',A,[(O,"  app.use(`${TRPC_ENDPOINT}/*`, async (c, next) => (c.req.path.includes('task.') ? compress()(c, next) : next()));\n")]),
('배치까지 압축',A,[(O,"  app.use(`${TRPC_ENDPOINT}/*`, async (c, next) => (COMPRESSED_LIST_PATHS.some((p) => c.req.path.endsWith(p.slice(6))) ? compress()(c, next) : next()));\n")]),
('경로의 앞만 비교',A,[(O,"  app.use(`${TRPC_ENDPOINT}/*`, async (c, next) => (COMPRESSED_LIST_PATHS.some((p) => c.req.path.startsWith(p)) ? compress()(c, next) : next()));\n")]),
('라우터 뒤로 옮김',A,[(O,''),(E,O+E)]),
('deflate만 허용',A,[("compress());","compress({ encoding: 'deflate' }));")]),
("POST에만",A,[("app.on('GET', COMP","app.on('POST', COMP")]),
('insights도',L,[(G,G[:-1]+", 'insights']")]),
('changes가 받은 커서를 되돌려 적음',R,[('cursor: window.upTo, hasMore','cursor: Math.max(cursor, window.upTo), hasMore')]),
('snapshot이 받은 범위를 되돌려 적음',R,[('return this.withProjectsAndCursor(userId, this.tasksIn(userId, scope));','return this.withProjectsAndCursor(userId, this.tasksIn(userId, scope)).then((read) => ({ ...read, scope }));')]),
('range가 받은 범위를 되돌려 적음',R,[('return this.withProjectsAndCursor(input.userId, this.tasks.listRange(input));','return this.withProjectsAndCursor(input.userId, this.tasks.listRange(input)).then((read) => ({ ...read, from: input.from }));')]),
]+[(f'{n} 빠짐',L,[(G,'['+', '.join(f"'{x}'" for x in N if x!=n)+']')]) for n in N]
def run(name,cmd,file,subs):
    src=open(file).read();s=src
    for a,b in subs:
        assert s.count(a)==1,(name,a,s.count(a)); s=s.replace(a,b)
    open(file,'w').write(s)
    try:r=subprocess.run(cmd,shell=True,capture_output=True,text=True,errors='replace',timeout=400)
    finally:open(file,'w').write(src)
    o=r.stdout+r.stderr
    bad=sorted({l.strip()[:130] for l in o.splitlines() if '(fail)' in l or 'error TS' in l})
    print(f"## [변이] {'잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
for m in M: run(m[0],'cd apps/bff; NO_COLOR=1 bun test src/compressed-lists.test.ts',m[1],m[2])
T='cd apps/bff; ../../node_modules/.bin/tsc --noEmit'
run('타입: 바꾸지 않음',T,L,[(G,G)])
run('타입: 없는 이름',T,L,[(G,G[:-1]+", 'nope']")])
run('타입: 라우터에서 이름을 바꿈',T,'apps/bff/src/modules/task/router.ts',[('    projects: protectedProcedure','    projectList: protectedProcedure')])

run('타입: byId를 더하고 표는 그대로',T,L,[(G,G[:-1]+", 'byId']")])
run('타입: 이름을 빼고 표는 그대로',T,L,[(G,"['snapshot', 'range', 'changes', 'project']")])
