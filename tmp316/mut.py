import subprocess
D='apps/web/src/entities/task/'
OC="collection.status === 'error' ? collection.reload() : collection.preload()"
OP="    await openCollection(projects);\n    await openCollection(projectView());"
M=[
('기준',D+'open-collection.ts','error','error'),
# 개발 표본
('실패해도 다시 읽지 않음',D+'open-collection.ts',OC,'collection.preload()'),
('저장만 옛 방식',D+'server-cache.ts',"        await openCollection(projects);\n      } catch","        await projects.preload();\n      } catch"),
('집계 화면만 옛 방식',D+'summaries.ts',"await openCollection(view());","await view().preload();"),
('집계 원본을 먼저 열지 않음',D+'summaries.ts',"      await openCollection(rows);\n",""),
('붙일 때 남은 행을 바꾸지 않음',D+'synced-rows.ts',"next.begin({ snapshot: true });","next.begin();"),
('집계가 기다리는 프로젝트만 옛 방식',D+'server-cache.ts',"untilCursor: () => openCollection(projects)","untilCursor: () => projects.preload()"),
# 리뷰가 더한 것
('ready가 아니면 모두 reload(도는 첫 읽기도 다시)',D+'open-collection.ts',OC,"collection.status === 'ready' ? collection.preload() : collection.reload()"),
('도는 첫 읽기만 다시',D+'open-collection.ts',OC,"collection.status === 'error' || collection.status === 'loading' ? collection.reload() : collection.preload()"),
('다시 읽기가 실패해도 삼킴',D+'open-collection.ts',OC,"collection.status === 'error' ? collection.reload().catch(() => {}) : collection.preload()"),
('다시 읽기를 기다리지 않음',D+'open-collection.ts',"  return "+OC+";","  if (collection.status !== 'error') return collection.preload();\n  void collection.reload().catch(() => {});\n  return Promise.resolve();"),
('업무 화면은 프로젝트 원본을 안 엶',D+'server-cache.ts',"openCollection(taskView(scope)), openProjects()]","openCollection(taskView(scope)), openCollection(projectView())]"),
('업무 화면은 프로젝트를 아예 안 엶',D+'server-cache.ts',"await Promise.all([openCollection(taskView(scope)), openProjects()]);","await openCollection(taskView(scope));"),
('업무 화면이 프로젝트를 먼저 기다림',D+'server-cache.ts',"await Promise.all([openCollection(taskView(scope)), openProjects()]);","await openProjects();\n    await openCollection(taskView(scope));"),
('프로젝트 목록만 원본을 안 엶',D+'server-cache.ts',"      await openProjects();\n      return;","      await openCollection(projectView());\n      return;"),
('집계가 프로젝트를 안 기다림',D+'server-cache.ts',"untilCursor: () => openCollection(projects)","untilCursor: () => Promise.resolve()"),
('붙일 때 씨앗을 안 넣음',D+'synced-rows.ts',"      for (const row of seed) next.write(put(row));\n",""),
('붙일 때 확정하지 않음',D+'synced-rows.ts',"      next.commit();\n",""),
('떼어도 가진 행을 기억',D+'synced-rows.ts',"      present.clear();\n",""),
('떼어도 순서를 기억',D+'synced-rows.ts',"      stamps.clear();\n",""),
('SSR 프로젝트 복원 안 엶',D+'server-cache.ts',"    if (projectSeed) void openCollection(projectView()).catch(() => {});\n",""),
('SSR 범위 복원 안 엶',D+'server-cache.ts',"      if (scope.kind !== 'projects') void openCollection(taskView(scope)).catch(() => {});\n",""),
('실패한 원본이 정리될 때 소스를 놓지 않음',D+'server-cache.ts',"            active = false;\n            projectRows.detach();\n            releaseSource();","            active = false;\n            projectRows.detach();"),
('옛 읽기의 답도 받음',D+'server-cache.ts',"              if (!active) return;\n",""),
('저장이 실패하면 구독을 남김',D+'server-cache.ts',"        a.unsubscribe();\n        b.unsubscribe();\n        pendingActions--;\n        throw error;","        throw error;"),
]
for n,p,a,b in M:
    s=open(p).read()
    if s.count(a)<1: print('NOTFOUND',n,flush=True); continue
    open(p,'w').write(s.replace(a,b,1))
    try: r=subprocess.run('cd apps/web && timeout 120 bunx --no-install vitest run src/entities/task 2>&1',shell=True,capture_output=True,text=True)
    finally: open(p,'w').write(s)
    f=sorted({l.split('>')[-1].strip()[:80] for l in r.stdout.splitlines() if 'FAIL' in l and '>' in l})
    print('CAUGHT' if r.returncode else 'SURVIVED',n,'|',len(f),'|',' ## '.join(f[:3]),flush=True)
