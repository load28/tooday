import subprocess,shlex
D='apps/web/src/features/tasks/task-detail-screen.tsx'
T='cd apps/web && vitest run src/features/tasks/task-detail-screen.test.tsx'
ML="maxLength={TASK_TITLE_MAX_LENGTH}\n"
TR="const title = titleDraft.text.trim();\n"
M=[('0 바꾸지 않음',ML,ML),
('1 상한을 지움',ML,''),
('2 상한 +1',ML,'maxLength={TASK_TITLE_MAX_LENGTH + 1}\n'),
('3 상한 -1',ML,'maxLength={TASK_TITLE_MAX_LENGTH - 1}\n'),
('4 숫자 200 (잡지 못해도 됨)',ML,'maxLength={200}\n'),
('5 199자 넘으면 보내지 않음',TR,TR+"    if (title.length > 199) return;\n"),
('6 상한을 넘으면 보내지 않음 (잡지 않아야 함)',TR,TR+"    if (title.length > TASK_TITLE_MAX_LENGTH) return;\n")]
for name,a,b in M:
    s=open(D).read()
    if a not in s: print('## 못 찾음:',name,flush=True); continue
    open(D,'w').write(s.replace(a,b,1))
    r=subprocess.run('timeout -k 5 400 bash -c '+shlex.quote(T),shell=True,capture_output=True,text=True,errors='replace')
    open(D,'w').write(s)
    o=r.stdout+r.stderr
    bad=sorted({l.strip()[-140:] for l in o.splitlines() if ' FAIL ' in l or '×' in l})
    tests=[l.strip() for l in o.splitlines() if 'Tests ' in l]
    print(f"## {'잡음' if r.returncode else '통과'}({r.returncode}): {name} | {tests} | {' // '.join(bad[:6])}",flush=True)
