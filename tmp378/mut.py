import subprocess
R='apps/web/src/entities/task/row-actions.ts';T='apps/web/src/features/today/today-screen.tsx';I='apps/web/src/features/insights/insights-screen.tsx'
M=[('성공하면 도는 중을 안 지움',R,'if (isLatest()) runs.set','if (isLatest() && hasFailed.get()) runs.set'),
('실패하면 도는 중을 안 지움',R,'if (isLatest()) runs.set','if (isLatest() && !hasFailed.get()) runs.set'),
]
for name,f,a,b in M:
    src=open(f).read(); out=src.replace(a,b)
    if a not in src: print('## 못 찾음',name,flush=True); continue
    if 'runningTaskIds.includes' in b: out=out.replace('{ run, hasFailed }','{ run, hasFailed, runningTaskIds }')
    if '훅:' in name: out=out.replace("import { useState } from 'react';\n",'')
    open(f,'w').write(out)
    try: r=subprocess.run('cd apps/web && NO_COLOR=1 timeout -k 5 200 node_modules/.bin/vitest run src/entities/task/row-actions.test.ts src/features/today src/features/insights',shell=True,capture_output=True,text=True,errors='replace')
    finally: open(f,'w').write(src)
    bad=sorted({l.strip()[:140] for l in (r.stdout+r.stderr).splitlines() if ' FAIL ' in l})
    print(f"## {'잡음' if r.returncode else '통과'}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
