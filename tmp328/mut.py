import subprocess
P='apps/web/src/entities/task/project-load.ts';S='apps/web/src/entities/task/server-cache.ts';H='apps/web/src/entities/task/held-scopes.ts'
M=[('안 고침',P,'let waiting','let waiting'),
('앞 원본의 답이 새 기다림을 지움',P,'if (!load || waiting !== load) return;','if (!load) return;'),
('하나만 끝나도 물음',P,'if (load.carriers.size === 0) await ask(load);','await ask(load);'),
('알릴 틈을 안 줌',P,'void askUnlessCarriedBy(waiting, endOfTurn);','void endOfTurn;\n      void ask(waiting);'),
('아무도 안 알리면 안 물음',P,'void askUnlessCarriedBy(waiting, endOfTurn);','void endOfTurn;'),
('끝난 범위를 안 지움',P,'    load.carriers.delete(carrier);\n',''),
('실패한 범위는 끝난 것으로 안 봄',P,'await Promise.allSettled([carrier]);','await carrier;'),
('범위가 알리지 않음',S,'    projectLoad.carriedBy(opened);\n',''),
('범위를 먼저 엶',S,"    void openCollection(projects).catch(() => {});\n    const opened = openCollection(taskView(scope));","    const opened = openCollection(taskView(scope));\n    void openCollection(projects).catch(() => {});"),
('넣을 때 기다리던 원본을 준비',S,"    const onlyHere = new Set(heldIn([scope]).tasks","    projectsArrived = projectLoad.arriving();\n    const onlyHere = new Set(heldIn([scope]).tasks"),
('답을 받은 뒤에 기억',S,'    const projectsArrived = projectLoad.arriving();\n    return { scope, held, projectsArrived, snapshot: await fetchSnapshot(scope) };','    const snapshot = await fetchSnapshot(scope);\n    return { scope, held, projectsArrived: projectLoad.arriving(), snapshot };'),
('묻기 전 세션 확인 없음',S,'    assertActive();\n    const snapshot = await transport','    const snapshot = await transport'),
('여는 곳의 catch 없음',S,'    void openCollection(projects).catch(() => {});\n    const','    void openCollection(projects);\n    const'),
('정리돼도 기다림을 남김',S,'            projectLoad.stop();\n',''),
]
import sys; k,w=map(int,sys.argv[1].split('of'))
for n,f,a,b in M[k::w]:
    s=open(f).read(); assert s.count(a)==1,(n,s.count(a)); open(f,'w').write(s.replace(a,b))
    r=subprocess.run('cd apps/web && NO_COLOR=1 timeout 120 bunx --no-install vitest run src/entities/task src/app/task-screens-offline.test.tsx --testTimeout 3000',shell=True,capture_output=True,text=True); o=r.stdout+r.stderr
    t=[x.strip() for x in o.splitlines() if x.strip().startswith(('×','Tests','Errors','Error:'))]
    print(f'## {n}: exit {r.returncode} | '+' | '.join(t)[:500],flush=True); open(f,'w').write(s)
