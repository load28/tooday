import subprocess
E='apps/web/src/entities/task/'; R=E+'aggregate-reads.ts'
M=[('cancelQueries 지움',R,"    void client.cancelQueries(filters);\n",""),
('실패하면 바로 다시 읽지 않음',R,"      try {\n        const result = await request();\n        signal.throwIfAborted();\n        return result;\n      } finally {\n        readings.delete(reading);\n        if (reading.outdated && !signal.aborted) readAgain({ queryKey, exact: true });\n      }","      try {\n        const result = await request();\n        signal.throwIfAborted();\n        if (reading.outdated) readAgain({ queryKey, exact: true });\n        return result;\n      } finally {\n        readings.delete(reading);\n      }"),
('성공하면 다시 읽지 않음',R,"        return result;\n      } finally","        reading.outdated = false;\n        return result;\n      } finally"),
('다른 기간까지 다시 읽음',R,"readAgain({ queryKey, exact: true })","readAgain({ queryKey: rootKey })"),
('떠난 화면에서도 다시 읽음',R,"reading.outdated && !signal.aborted","reading.outdated"),
('답을 넘긴 뒤에 부름',R,"if (reading.outdated && !signal.aborted) readAgain({ queryKey, exact: true });","if (reading.outdated && !signal.aborted) setTimeout(() => readAgain({ queryKey, exact: true }));")]
for n,p,a,b in M:
    s=open(p).read(); assert a in s,n; open(p,'w').write(s.replace(a,b,1))
    r=subprocess.run('cd apps/web && timeout 100 bunx --no-install vitest run src/entities/task src/features/insights 2>&1',shell=True,capture_output=True,text=True); open(p,'w').write(s)
    f=[l.strip()[:130] for l in r.stdout.splitlines() if l.strip().startswith('FAIL')]
    print('CAUGHT' if r.returncode else 'SURVIVED',n,'|',len(f),'|',' ## '.join(f[:2]),flush=True)
