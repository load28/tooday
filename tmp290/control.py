import subprocess,re
W='apps/web/src/entities/task/'; A=W+'aggregates.ts'; S=W+'server-cache.ts'
M=[('집계를 원본보다 먼저 비움',S,"      await db.cleanup();\n      scopes.clear();\n      aggregates.clear();\n","      aggregates.clear();\n      await db.cleanup();\n      scopes.clear();\n"),
('집계를 범위보다 먼저 비움',S,"      scopes.clear();\n      aggregates.clear();\n    },\n  };","      aggregates.clear();\n      scopes.clear();\n    },\n  };"),
('집계 안에서 정리 순서 바꿈',A,"      summaries.clear();\n      insights.clear();\n","      insights.clear();\n      summaries.clear();\n")]
bad=0
for name,p,a,b in M:
    s=open(p).read(); assert s.count(a)==1,name; open(p,'w').write(s.replace(a,b))
    o=subprocess.run('KIND290=long MS=15000 SHARD=9/10 NO_COLOR=1 bun run test src/entities/task/compare.test.ts --disable-console-intercept --dangerouslyIgnoreUnhandledErrors',shell=True,cwd='apps/web',capture_output=True,text=True)
    open(p,'w').write(s); out=o.stdout+o.stderr
    m=re.search(r'"순서":(\d+),"다름":(\d+)',out); print('RESULT 대조',name,m.groups() if m else out[-800:],flush=True); bad|=not m or m.group(2)=='0'
raise SystemExit(bad)
