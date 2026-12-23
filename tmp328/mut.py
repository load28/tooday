import subprocess
P='apps/web/src/entities/task/project-load.ts';S='apps/web/src/entities/task/server-cache.ts';H='apps/web/src/entities/task/held-scopes.ts'
M=[('안 고침',P,'let waiting','let waiting'),
('앞 원본의 답이 새 기다림을 지움',P,'if (!load || waiting !== load) return;','if (!load) return;'),
('쓰는 화면이 있는 범위만 기다림',H,'flatMap((entry) => entry.pending ?? [])','flatMap((entry) => (entry.refs > 0 ? (entry.pending ?? []) : []))'),
('처음 하나만 기다림',H,'Promise.allSettled(pending)','Promise.allSettled(pending.slice(0, 1))'),
('업무 화면이 둘을 함께 엶',S,"    if (scope.kind !== 'projects') await openTasksCarryingProjects(scope);\n    await openProjects();","    await Promise.all([scope.kind !== 'projects' ? openTasksCarryingProjects(scope) : undefined, openProjects()]);"),
('원본 열기의 실패를 놓아 둠',S,'    void openCollection(projects).catch(() => {});\n    return opened;','    void openCollection(projects);\n    return opened;'),
('커서보다 먼저 준비를 알림',S,'''    const rewinds = cursor.installed(snapshot.cursor);
    connect();
    if (rewinds && realtime) feed.pullOrRetry();
    projectsArrived();''','''    projectsArrived();
    const rewinds = cursor.installed(snapshot.cursor);
    connect();
    if (rewinds && realtime) feed.pullOrRetry();'''),
('행보다 먼저 준비를 알림',S,'    await applySnapshots([snapshot], { ...held, tasks: held.tasks','    projectsArrived();\n    await applySnapshots([snapshot], { ...held, tasks: held.tasks'),
('스스로 물은 답을 늘 버림',P,'if (waiting === load) await install(answer);','void answer;'),
('기다림 없이 연 업무 화면은 목록만 엶',S,'    await openProjects();\n  }','    if (scope.kind === "projects") await openProjects();\n  }'),
('끝난 세션도 안 물음(고친 안)',S,'    const snapshot = await transport.snapshot(scope, abort.signal);','    assertActive();\n    const snapshot = await transport.snapshot(scope, abort.signal);'),
]
for n,f,a,b in M:
    s=open(f).read(); assert s.count(a)==1,(n,s.count(a)); open(f,'w').write(s.replace(a,b))
    r=subprocess.run('cd apps/web && NO_COLOR=1 timeout 120 bunx --no-install vitest run src/entities/task src/app/task-screens-offline.test.tsx --testTimeout 3000',shell=True,capture_output=True,text=True); o=r.stdout+r.stderr
    t=[x.strip() for x in o.splitlines() if x.strip().startswith(('×','Tests','Errors','Error:'))]
    print(f'## {n}: exit {r.returncode} | '+' | '.join(t)[:500],flush=True); open(f,'w').write(s)
