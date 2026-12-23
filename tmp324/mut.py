import subprocess,re,sys
R='apps/web/src/entities/task/'
SC='sync-cursor.ts';SV='server-cache.ts';CF='change-feed.ts';HS='held-scopes.ts'
M=[
('커서: 더 이른 스냅샷 무시',SC,[("cursor = Math.min(cursor ?? seq, seq);","cursor ??= seq;")]),
('커서: 늦은 스냅샷으로 나아감',SC,[("cursor = Math.min(cursor ?? seq, seq);","cursor = seq;")]),
('커서: 물러난 것을 안 알림',SC,[("return rewinds;","return false;")]),
('커서: 첫 스냅샷도 물러남으로 봄',SC,[("cursor !== null && seq < cursor;","cursor === null || seq < cursor;")]),
('커서: 같은 자리도 물러남으로 봄',SC,[("seq < cursor;","seq <= cursor;")]),
('커서: 당기는 사이의 스냅샷 무시',SC,[("cursor = Math.min(pulled.cursor, earliestInstalled);","cursor = pulled.cursor;")]),
('커서: 마지막 스냅샷만 봄',SC,[("earliestInstalled = Math.min(earliestInstalled, seq);","earliestInstalled = seq;")]),
('커서: 물러난 스냅샷만 기억',SC,[("earliestInstalled = Math.min(earliestInstalled, seq);","if (rewinds) earliestInstalled = Math.min(earliestInstalled, seq);")]),
('커서: 덜 간 것을 안 알림',SC,[("pulled.hasMore || cursor < pulled.cursor","pulled.hasMore")]),
('커서: 남은 쪽을 안 알림',SC,[("pulled.hasMore || cursor < pulled.cursor","cursor < pulled.cursor")]),
('커서: 앞의 스냅샷을 기억',SC,[("      earliestInstalled = Number.POSITIVE_INFINITY;\n      const","      const")]),
('커서: 당기기 전에 나아감',SC,[("      const pulled = await pull(cursor ?? 0);\n      cursor =","      const from = cursor ?? 0;\n      const pulled = await pull(from).catch((e) => { cursor = from; throw e; });\n      cursor =")]),
('물러난 뒤 안 당김',SV,[("    if (rewinds && realtime) feed.pullOrRetry();\n","")]),
('범위를 받을 때마다 당김',SV,[("if (rewinds && realtime)","if (realtime)")]),
('서버 렌더도 당김',SV,[("if (rewinds && realtime)","if (rewinds)")]),
('서버 렌더도 연결함',SV,[("    if (realtime) feed.connect();","    feed.connect();")]),
('물러난 뒤 당기기의 실패를 버림',SV,[("realtime) feed.pullOrRetry();","realtime) void feed.pull().catch(() => {});")]),
('다시 맞춘 뒤 가장 늦은 커서',SV,[("Math.min(...snapshots","Math.max(...snapshots")]),
('다시 맞춘 뒤 이어 당기지 않음',SV,[("cursor: await resync(), hasMore: true","cursor: await resync(), hasMore: false")]),
('다시 맞춘 뒤 집계 그대로',SV,[("    await applySnapshots(snapshots, heldIn(asked));\n    aggregates.invalidate();","    await applySnapshots(snapshots, heldIn(asked));")]),
('다시 맞춘 것을 액션이 모름',SV,[("    resyncs += 1;\n","")]),
('새로 받은 범위를 다시 안 물음',SV,[("  async function resync(): Promise<number> {\n","  async function resync(): Promise<number> {\n    const known = scopes.loaded();\n"),("scopes.loaded().find((scope) => scope.kind","known.find((scope) => scope.kind")]),
('새로 받은 범위를 묻지만 비우지 않음',SV,[("applySnapshots(snapshots, heldIn(asked))","applySnapshots(snapshots, heldIn(asked.slice(0, 1)))")]),
('다른 범위를 물을 때만 봄',SV,[("filter(({ id }) => onlyHere.has(id))","filter(() => onlyHere.size >= 0)")]),
('있던 행을 넣을 때만 고름',SV,[("{ ...held, tasks: held.tasks.filter(({ id }) => onlyHere.has(id)) }","{ ...held, tasks: heldIn([scope]).tasks.filter(({ id }) => onlyHere.has(id)) }")]),
('업무 델타를 넣기 전에 커서를 전진',SV,[("    await applyTaskChanges(delta.tasks);","    void applyTaskChanges(delta.tasks);")]),
('프로젝트 델타를 넣기 전에 커서를 전진',SV,[("    await applyProjectChanges(delta.projects);","    void applyProjectChanges(delta.projects);")]),
('스냅샷을 넣기 전에 커서를 알림',SV,[("    await applySnapshots([snapshot], {","    void applySnapshots([snapshot], {")]),
('다시 읽기를 쪽마다 함',SV,[("    if (!hasMore) await recheckOvertaken();","    await recheckOvertaken();")]),
('다시 읽기를 안 함',SV,[("    if (!hasMore) await recheckOvertaken();\n","")]),
('다시 읽기를 델타보다 먼저 함',SV,[("    const { hasMore } = await cursor.advance(pullChanges);\n    if (!hasMore) await recheckOvertaken();","    await recheckOvertaken();\n    const { hasMore } = await cursor.advance(pullChanges);")]),
('다시 읽기를 기다리지 않음',SV,[("    if (!hasMore) await recheckOvertaken();","    if (!hasMore) void recheckOvertaken();")]),
('받는 중인 범위를 다시 안 읽음',SV,[("    scopes.readPendingAgain();\n","")]),
('받는 중인 범위를 다 맞춘 뒤에 알림',SV,[("    scopes.readPendingAgain();\n    await applySnapshots(snapshots, heldIn(asked));","    await applySnapshots(snapshots, heldIn(asked));\n    scopes.readPendingAgain();")]),
('다시 읽으라는 말을 넣기 전에만 봄',HS,[("      await install(snapshot);\n    } while (entry.outdated);","      if (entry.outdated) continue;\n      await install(snapshot);\n      break;\n    } while (true);")]),
('다시 읽으라는 말을 안 지움',HS,[("      entry.outdated = false;\n","")]),
('다시 읽은 뒤 안 정리함',SV,[("      overtaken.delete(action);\n      prune();\n","      overtaken.delete(action);\n")]),
('건너뛴 답을 하나만 다시 읽음',SV,[("      overtaken.delete(action);\n","      overtaken.clear();\n")]),
('만들기의 건너뛴 답은 다시 안 읽음',SV,[("      if (action.resyncs !== resyncs) {","      if (action.resyncs !== resyncs && task.version > 1) {")]),
('집계를 델타의 업무로만 봄',SV,[("    aggregates.noteDelta(delta);","    aggregates.noteDelta({ ...delta, tasks: [] });")]),
('당기기가 실패하면 집계를 안 고침',CF,[(".finally(onPulled)",".then(onPulled)")]),
('쪽마다 집계를 고침',CF,[("      const { hasMore } = await readPage();","      const { hasMore } = await readPage();\n      onPulled();")]),
('델타를 겹쳐 당김',CF,[("pulling ??= readPages()","pulling = readPages()")]),
('모두 한 줄로',SV,[("    const snapshot = await transport.snapshot(scope, abort.signal);","    const turn = line; let end = () => {}; line = new Promise((r) => { end = () => r(undefined); }); await turn;\n    const snapshot = await transport.snapshot(scope, abort.signal).finally(end);"),("  const acting = new Set<Action>();","  const acting = new Set<Action>();\n  let line: Promise<unknown> = Promise.resolve();")]),
('스냅샷이 델타를 기다림',SV,[("    const held = heldIn([scope]);\n","    const held = heldIn([scope]);\n    await feed.pull().catch(() => {});\n")]),
('받은 표시를 넣기 전에 함',HS,[("      await install(snapshot);\n    }","      markLoaded(entry.scope);\n      await install(snapshot);\n    }")]),
('버린 범위의 답도 넣음',HS,[("      if (!isHeld(entry)) return;\n      await install","      await install")]),
('함께 잡으면 두 번 물음',HS,[("entry.pending ??= read(entry)","entry.pending = read(entry)")]),
]
def run(name):
    o=subprocess.run('cd apps/web && timeout 100 bunx --no-install vitest run src/entities/task src/app 2>&1',shell=True,capture_output=True,text=True,errors='replace'); o=o.stdout
    f=sorted({re.sub(r'\x1b\[[0-9;]*m','',l).strip()[:200] for l in o.splitlines() if 'FAIL' in l})
    done='Tests' in o
    print(f'## {"잡음" if f or not done else "살아남음"} {name}: {len(f)}{"" if done else " (멈춤)"} | {" ‖ ".join(x.split(" > ",1)[-1] for x in f[:4])}',flush=True)
k,n=map(int,sys.argv[1].split('/')); pick=sys.argv[2] if len(sys.argv)>2 else ''
M=[m for m in M if re.search(pick,m[0])]
if n==0:
    name,p,edits=M[0]; s=open(R+p).read()
    for a,b in edits: assert s.count(a)==1; s=s.replace(a,b)
    open(R+p,'w').write(s); print('## 심은 변이',name); sys.exit()
if k==0: run('기준')
for name,p,edits in M[k::n]:
    s=open(R+p).read(); t=s
    for a,b in edits:
        assert t.count(a)==1,(name,t.count(a)); t=t.replace(a,b)
    open(R+p,'w').write(t); run(name); open(R+p,'w').write(s)
