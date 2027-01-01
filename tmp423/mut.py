import subprocess,shlex,os
os.environ['PATH']=os.getcwd()+'/node_modules/.bin:'+os.getcwd()+'/apps/web/node_modules/.bin:'+os.environ['PATH']
os.environ['NO_COLOR']='1'
D='apps/web/src/features/tasks/task-detail-screen.tsx'
T='cd apps/web && vitest run src/features/tasks/task-detail-screen.test.tsx'
ML="maxLength={TASK_TITLE_MAX_LENGTH}\n"
TR="const title = titleDraft.text.trim();\n"
M=[('0 unchanged',ML,ML),
('1 drop cap',ML,''),
('2 cap+1',ML,'maxLength={TASK_TITLE_MAX_LENGTH + 1}\n'),
('3 cap-1',ML,'maxLength={TASK_TITLE_MAX_LENGTH - 1}\n'),
('4 literal 200 (may pass)',ML,'maxLength={200}\n'),
('5 skip send over 199',TR,TR+"    if (title.length > 199) return;\n"),
('6 skip send over cap (must pass)',TR,TR+"    if (title.length > TASK_TITLE_MAX_LENGTH) return;\n"),
('7 slice to cap-1',TR,"const title = titleDraft.text.trim().slice(0, TASK_TITLE_MAX_LENGTH - 1);\n"),
('8 slice to cap (must pass)',TR,"const title = titleDraft.text.trim().slice(0, TASK_TITLE_MAX_LENGTH);\n"),
('9 cap only while editing',ML,"maxLength={titleDraft === null ? undefined : TASK_TITLE_MAX_LENGTH}\n"),
]
for name,a,b in M:
    s=open(D).read()
    if a not in s: print('## NOTFOUND:',name,flush=True); continue
    open(D,'w').write(s.replace(a,b,1))
    r=subprocess.run('timeout -k 5 400 bash -c '+shlex.quote(T),shell=True,capture_output=True,text=True,errors='replace')
    open(D,'w').write(s)
    o=r.stdout+r.stderr
    bad=sorted({l.strip()[-140:] for l in o.splitlines() if ' FAIL ' in l or '×' in l})
    tests=[l.strip() for l in o.splitlines() if 'Tests ' in l]
    print(f"## {'CAUGHT' if r.returncode else 'PASS'}({r.returncode}): {name} | {tests} | {' // '.join(bad[:6])}",flush=True)
