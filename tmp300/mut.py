import subprocess
D='apps/web/src/entities/task/'
OC="collection.status === 'error' ? collection.reload() : collection.preload()"
M=[
('기준(그대로)',D+'open-collection.ts','error','error'),
('실패해도 다시 읽지 않음',D+'open-collection.ts',OC,'collection.preload()'),
('열린 것도 다시 읽음',D+'open-collection.ts',OC,"collection.status === 'ready' || collection.status === 'error' ? collection.reload() : collection.preload()"),
('늘 reload',D+'open-collection.ts',OC,'collection.reload()'),
('저장만 옛 방식',D+'server-cache.ts',"        await openCollection(projects);\n      } catch","        await projects.preload();\n      } catch"),
('프로젝트 원본만 옛 방식',D+'server-cache.ts',"    await openCollection(projects);\n    await openCollection(projectView());","    await projects.preload();\n    await openCollection(projectView());"),
('프로젝트 원본을 먼저 열지 않음',D+'server-cache.ts',"    await openCollection(projects);\n    await openCollection(projectView());","    await openCollection(projectView());"),
('프로젝트 원본과 화면을 함께 엶',D+'server-cache.ts',"    await openCollection(projects);\n    await openCollection(projectView());","    await Promise.all([openCollection(projects), openCollection(projectView())]);"),
('프로젝트 화면을 열지 않음',D+'server-cache.ts',"    await openCollection(projectView());\n",""),
('프로젝트 화면만 옛 방식',D+'server-cache.ts',"await openCollection(projectView());","await projectView().preload();"),
('업무 범위만 옛 방식',D+'server-cache.ts',"await Promise.all([openCollection(taskView(scope))","await Promise.all([taskView(scope).preload()"),
('집계가 기다리는 프로젝트만 옛 방식',D+'server-cache.ts',"untilCursor: () => openCollection(projects)","untilCursor: () => projects.preload()"),
('집계 원본만 옛 방식',D+'summaries.ts',"await openCollection(rows);","await rows.preload();"),
('집계 화면만 옛 방식',D+'summaries.ts',"await openCollection(view());","await view().preload();"),
('집계 화면을 열지 않음',D+'summaries.ts',"      await openCollection(view());\n",""),
('집계 원본을 먼저 열지 않음',D+'summaries.ts',"      await openCollection(rows);\n",""),
('집계 원본과 화면을 함께 엶',D+'summaries.ts',"      await openCollection(rows);\n      await openCollection(view());","      await Promise.all([openCollection(rows), openCollection(view())]);"),
('붙일 때 남은 행을 바꾸지 않음',D+'synced-rows.ts',"next.begin({ snapshot: true });","next.begin();"),
('넣을 행이 있을 때만 바꿈',D+'synced-rows.ts',"next.begin({ snapshot: true });","next.begin(seed.length > 0 ? { snapshot: true } : undefined);"),
('늘 바꿈(뒤에 오는 행도)',D+'synced-rows.ts',"    sink.begin();","    sink.begin({ snapshot: true });"),
('저장이 프로젝트를 기다리지 않음',D+'server-cache.ts',"        await openCollection(projects);\n      } catch","        void openCollection(projects).catch(() => {});\n      } catch"),
('집계를 다시 읽을 때 앞의 읽기를 취소하지 않음',D+'aggregate-reads.ts',"    void client.cancelQueries(filters);\n",""),
]
for n,p,a,b in M:
    s=open(p).read()
    if s.count(a)<1: print('NOTFOUND',n,flush=True); continue
    open(p,'w').write(s.replace(a,b,1))
    try: r=subprocess.run('cd apps/web && timeout 100 bunx --no-install vitest run src/entities/task 2>&1',shell=True,capture_output=True,text=True)
    finally: open(p,'w').write(s)
    f=sorted({l.split('>')[-1].strip()[:90] for l in r.stdout.splitlines() if 'FAIL' in l and '>' in l})
    print('CAUGHT' if r.returncode else 'SURVIVED',n,'|',len(f),'|',' ## '.join(f[:4]),flush=True)
