import subprocess
D='apps/web/src/entities/task/'; H,S,Y,R=D+'held-scopes.ts',D+'source-rows.ts',D+'task-sync.ts',D+'synced-rows.ts'
C="  function catchUp() {\n    if (realtime) feed.pullOrRetry();"
L="matchesAny(task, loadedScopes())).length > 0;"
M=[('대조',H,'expireLater(entry);','expireLater(entry);'),
('고침을 뺌',Y,'isAnswered: (scope) => rows.hasLoaded(scope)','isAnswered: () => false'),
('델타를 안 당김',Y,'onAnswered: catchUp','onAnswered: () => {}'),
('SSR에서도 당김',Y,C,C.replace('if (realtime) ','')),
('커서를 되돌릴 때 안 당김',Y,'    if (rewinds) catchUp();\n',''),
('되돌리지 않아도 당김',Y,'if (rewinds) catchUp();','catchUp();'),
('연결만 확인',Y,'onAnswered: catchUp','onAnswered: connect'),
('날짜 범위에 든 것만',S,L,"matchesAny(task, loadedScopes().filter(({ kind }) => kind === 'range'))).length > 0;"),
('프로젝트 범위에 든 것만',S,L,"matchesAny(task, loadedScopes().filter(({ kind }) => kind === 'project'))).length > 0;"),
('받는 중이면 안 봄',H,'!entry.loaded && isAnswered(scope)','!entry.loaded && !entry.pending && isAnswered(scope)'),
('답이 없는 범위도 알림',H,'      if (!entry.loaded && isAnswered(scope)) {\n        entry.loaded = true;\n        onAnswered();\n      }','      if (!entry.loaded) {\n        entry.loaded = isAnswered(scope);\n        onAnswered();\n      }'),
('옛 stamp를 거르지 않음',R,'ref.stamp < heardStamp(ref.id) || isUnchanged(ref)','isUnchanged(ref)'),
('지운 것을 기억하지 않음',R,'      hear(newer);\n',''),
]
for n,f,a,b in M:
    s=open(f).read()
    if a not in s: print('## 못 찾음',n,flush=True); continue
    open(f,'w').write(s.replace(a,b))
    r=subprocess.run('cd apps/web && timeout 400 vitest run src/entities/task src/app src/features/tasks',shell=True,capture_output=True,text=True,errors='replace'); open(f,'w').write(s)
    bad=sorted({l.strip()[-110:] for l in (r.stdout+r.stderr).splitlines() if ' FAIL ' in l}); print(f"## {'잡음' if r.returncode else '통과'}: {n} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
