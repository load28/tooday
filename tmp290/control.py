import subprocess,re
W='apps/web/src/entities/task/'; A=W+'aggregates.ts'; S=W+'server-cache.ts'
M=[('적은 뒤 판정',A,"      outdated ||= projects.some(isUnreportedProject) || tasks.some(isUnreportedTask);\n      recordVersions(tasks);","      recordVersions(tasks);\n      outdated ||= projects.some(isUnreportedProject) || tasks.some(isUnreportedTask);"),
('다시 맞춘 뒤 무효화 안 함',S,"    aggregates.invalidate();\n",""),
('무효화의 순서 바꿈',A,"    summaries.invalidate();\n    insights.invalidate();","    insights.invalidate();\n    summaries.invalidate();"),
('정리에서 집계를 빼먹음',A,"      summaries.clear();\n",""),
('무효화를 한 박자 늦춤',A,"      recordVersions([change]);\n      invalidate();","      recordVersions([change]);\n      void Promise.resolve().then(invalidate);")]
bad=0
for name,p,a,b in M:
    s=open(p).read(); assert s.count(a)==1,name; open(p,'w').write(s.replace(a,b))
    o=subprocess.run('KIND290=long MS=6000 SHARD=9/10 NO_COLOR=1 bun run test src/entities/task/compare.test.ts --disable-console-intercept --dangerouslyIgnoreUnhandledErrors',shell=True,cwd='apps/web',capture_output=True,text=True)
    open(p,'w').write(s); out=o.stdout+o.stderr
    m=re.search(r'"순서":(\d+),"다름":(\d+)',out); print('RESULT 대조',name,m.groups() if m else out[-800:],flush=True); bad|=not m or m.group(2)=='0'
raise SystemExit(bad)
