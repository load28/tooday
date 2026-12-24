import re,subprocess,sys,os
D='apps/web/src/entities/task/'; C=D+'server-cache.ts'; T=D+'task-sync.ts'; S=D+'source-rows.ts'
M=[
('프로젝트를 실어 오는 화면을 안 알림',C,"    sync.projectsCarriedBy(opened);\n",""),
('프로젝트를 바로 묻지 않음',C,"    sync.askProjectsNow();\n",""),
('끝낼 때 범위를 먼저 비움',C,"      await db.cleanup();\n      sync.clearScopes();","      sync.clearScopes();\n      await db.cleanup();"),
('끝낼 때 신호를 안 끊음',C,"      sync.disconnect();\n",""),
('끝낼 때 범위를 안 비움',C,"      sync.clearScopes();\n",""),
('액션 전에 원본을 안 엶',C,"          await openProjectSource();\n          return await work","          return await work"),
('늘 실시간',C,"options.realtime !== false","true"),
('넘겨받은 프로젝트 조회를 안 엶',C,"    if (options.initial.cursor !== null) void openCollection(projectView()).catch(() => {});\n",""),
('빈 커서에도 프로젝트 조회를 엶',C,"if (options.initial.cursor !== null) void","void"),
('액션 동안 원본을 안 붙잡음',C,"[tasks.subscribeChanges(() => {}), projects.subscribeChanges(() => {})]","[] as { unsubscribe(): void }[]"),
('끝난 세션에서도 엶',C,"    sync.assertActive();\n",""),
('넘겨받은 커서를 버림',T,"createSyncCursor(initial?.cursor ?? null)","createSyncCursor(null)"),
('빈 커서에도 프로젝트를 준비됨으로',T,"initial?.cursor !== null ? initial?.projects : undefined","initial?.projects"),
('넘겨받은 업무를 버림',T,"let taskSeed = initial?.tasks;","let taskSeed = initial?.tasks.slice(0, 0);"),
('원본이 없어도 당김',T," && sourceCount > 0",""),
('당긴 뒤 집계를 안 봄',T,"onPulled: aggregates.refreshIfOutdated","onPulled: () => {}"),
('넘겨받은 범위를 버림',T," }, initial?.scopes);"," }, undefined);"),
('도는 액션의 업무를 안 받음',T,"isActing(task.id) || scopes.covers(task)","scopes.covers(task)"),
('범위의 새 업무를 안 받음',T,"isActing(task.id) || scopes.covers(task)","isActing(task.id)"),
('실시간이 아니어도 연결',T,"    if (realtime) feed.connect();","    feed.connect();"),
('원본이 닫혀도 안 끊음',T,"    if (sourceCount === 0) feed.disconnect();\n",""),
('앞선 액션을 다시 안 읽음',T,"    if (!hasMore) await recheckOvertaken();\n",""),
('다시 읽은 뒤 정리 안 함',T,"      overtaken.delete(action);\n      prune();","      overtaken.delete(action);"),
('집계에 델타를 안 알림',T,"    aggregates.noteDelta(delta);\n",""),
('델타를 넣은 뒤에 알림',T,"    aggregates.noteDelta(delta);\n    // 양쪽 컬렉션의 적용이 끝나기 전에는 커서를 전진시키지 않는다.\n    await rows.applyDelta(delta);","    await rows.applyDelta(delta);\n    aggregates.noteDelta(delta);"),
('델타가 다 들어가기를 안 기다림',T,"    await rows.applyDelta(delta);","    void rows.applyDelta(delta);"),
('다시 맞춘 횟수를 안 셈',T,"    resyncs += 1;\n",""),
('받는 중인 범위를 다시 안 물음',T,"    scopes.readPendingAgain();\n",""),
('다시 맞출 때 없는 행을 안 뺌',T,"rows.heldIn(asked)","{ tasks: [], projects: [] }"),
('다시 맞춘 뒤 집계를 안 물음',T,"    aggregates.invalidate();\n",""),
('가장 늦은 커서',T,"Math.min(...snapshots","Math.max(...snapshots"),
('물은 뒤에 있던 행을 고름',T,"    const held = rows.heldIn([scope]);\n    const projectsArrived = projectLoad.arriving();\n    return { scope, held, projectsArrived, snapshot: await fetchSnapshot(scope) };","    const projectsArrived = projectLoad.arriving();\n    const snapshot = await fetchSnapshot(scope);\n    return { scope, held: rows.heldIn([scope]), projectsArrived, snapshot };"),
('다른 범위의 행도 뺌',T,"held.tasks.filter(({ id }) => onlyHere.has(id))","held.tasks"),
('물러난 커서로 안 당김',T,"    if (rewinds && realtime) feed.pullOrRetry();\n","    void rewinds;\n"),
('받은 뒤 연결 안 함',T,"    connect();\n    if (rewinds","    if (rewinds"),
('프로젝트가 왔다고 안 알림',T,"    projectsArrived();\n  }","  }"),
('저장을 집계에 안 알림',T,"    aggregates.reportTask(task);\n    if (action","    if (action"),
('앞선 액션을 기억 안 함',T,"    overtaken.add(action);\n",""),
('앞선 액션 뒤 안 당김',T,"    overtaken.add(action);\n    feed.pullOrRetry();","    overtaken.add(action);"),
('도는 중에도 정리',T,"    if (acting.size > 0) return;\n",""),
('놓은 범위를 안 놓음',T,"          holds.get(subset)?.release();\n",""),
('원본을 닫을 때 범위를 안 비움',T,"          scopes.clear();\n",""),
('원본을 닫을 때 행을 안 비움',T,"          rows.tasks.detach();\n",""),
('넘겨받은 프로젝트의 순서를 버림',T,"stamp: cursor.current() ?? 0","stamp: 0"),
('프로젝트 읽기를 안 멈춤',T,"        projectLoad.stop();\n",""),
('액션이 돈다고 안 적음',T,"      acting.add(action);\n",""),
('액션 뒤 정리 안 함',T,"        acting.delete(action);\n        prune();","        acting.delete(action);"),
('끝난 세션에서도 액션',T,"Promise<T> {\n      assertActive();","Promise<T> {"),
('저장의 답을 바로 보임',T,"rows.tasks.applyWithSave(","void rows.tasks.apply("),
('만든 업무를 안 넣음',T,"const applied = rows.tasks.apply([byVersion(task)]);","const applied = Promise.resolve();"),
('지운 것을 집계에 안 알림',T,"      aggregates.reportTask({ id, version: Number.POSITIVE_INFINITY });\n",""),
('지운 업무를 안 뺌',T,"      await rows.tasks.remove([{ id, stamp: Number.POSITIVE_INFINITY }]);\n",""),
('만든 프로젝트를 집계에 안 알림',T,"      aggregates.reportProject({ id: project.id, syncSeq });\n",""),
('만든 프로젝트를 안 넣음',T,"const applied = rows.projects.apply([{ row: project, stamp: syncSeq }]);","const applied = Promise.resolve();"),
('답을 받은 뒤 세션을 안 봄',T,"signal);\n    assertActive();\n    return snapshot;","signal);\n    return snapshot;"),
('델타의 삭제를 안 뺌',S,"    await taskRows.remove(changes","    if (false) await taskRows.remove(changes"),
('가진 업무의 변경을 안 받음',S,"(taskRows.has(change.id) || acceptsNew(change))","acceptsNew(change)"),
('프로젝트의 삭제를 안 뺌',S,"    await projectRows.remove(changes","    if (false) await projectRows.remove(changes"),
('델타의 프로젝트를 안 넣음',S,"      await applyProjectChanges(projects);\n",""),
('다른 범위가 가진 행도 고름',S," && !matchesAny(task, others)",""),
('답에 없는 업무를 안 뺌',S,"      await taskRows.forget(missingFrom(answered.tasks, held.tasks));\n",""),
('답에 없는 프로젝트를 안 뺌',S,"      await projectRows.forget(missingFrom(answered.projects, held.projects));\n",""),
('스냅샷 프로젝트의 순서를 버림',S,"stamp: snapshot.cursor","stamp: 0"),
]
if sys.argv[1]=='check':
    for n,f,a,b in M:
        c=open(f).read().count(a)
        if c!=1: print(n,c)
    print(len(M)); sys.exit()
k,n=map(int,sys.argv[1].split('/'))
UNIT='cd apps/web && timeout 150 bunx --no-install vitest run src/entities/task src/app/task-screens-lost-answer.test.tsx src/app/task-screens-offline.test.tsx --reporter=dot --testTimeout=3000 --bail=1'
CMP='cd apps/web && FIRST=1 BUDGET=45 OUT=/tmp/m timeout 150 bunx --no-install vitest run src/entities/tmp316.test.ts'
for i,(name,f,a,b) in enumerate(M):
    if i%n!=k: continue
    src=open(f).read(); assert src.count(a)==1,name
    open(f,'w').write(src.replace(a,b))
    try:
        if os.path.exists('/tmp/m'): os.remove('/tmp/m')
        subprocess.run(CMP,shell=True,capture_output=True)
        m=open('/tmp/m').read() if os.path.exists('/tmp/m') else 'n=? 끝나지 않음'
        os.rename('apps/web/src/entities/tmp316.test.ts','/tmp/tmp316.test.ts')
        u=subprocess.run(UNIT,shell=True,capture_output=True).returncode
        os.rename('/tmp/tmp316.test.ts','apps/web/src/entities/tmp316.test.ts')
    finally: open(f,'w').write(src)
    h=re.match(r'n=(\S+) same=(\S+)',m); d='비교 못 잡음' if h and h[1]==h[2] else '비교 잡음'
    print(f"## {d} {h[1] if h else '?'} | 테스트 {'잡음' if u else '못 잡음'} | {name}",flush=True)
