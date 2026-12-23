import subprocess, sys, re
shard, of = map(int, sys.argv[1].split('/'))
W = 'apps/web/src/entities/task/'; A = W + 'aggregates.ts'; S = W + 'server-cache.ts'
JUDGE = "      outdated ||= projects.some(isUnreportedProject) || tasks.some(isUnreportedTask);\n"
REC = "      recordVersions(tasks);\n"
M = [
 ('적은 뒤 판정', A, JUDGE + REC, REC + JUDGE),
 ('프로젝트만 먼저 보고 업무는 적은 뒤 판정', A, JUDGE + REC, "      outdated ||= projects.some(isUnreportedProject);\n" + REC + "      outdated ||= tasks.some(isUnreportedTask);\n"),
 ('첫 업무만 판정', A, "tasks.some(isUnreportedTask)", "tasks.slice(0, 1).some(isUnreportedTask)"),
 ('첫 프로젝트만 판정', A, "projects.some(isUnreportedProject)", "projects.slice(0, 1).some(isUnreportedProject)"),
 ('첫 업무만 적음', A, REC, "      recordVersions(tasks.slice(0, 1));\n"),
 ('지운 업무는 적지 않음', A, REC, "      recordVersions(tasks.filter((row) => !row.deleted));\n"),
 ('델타의 프로젝트 seq도 적음', A, REC, REC + "      for (const { id, syncSeq } of projects) reportedProjectSeqs.set(id, syncSeq);\n"),
 ('무효화하고 나서 적음(업무)', A, "      recordVersions([change]);\n      invalidate();", "      invalidate();\n      recordVersions([change]);"),
 ('무효화하고 나서 적음(프로젝트)', A, "      reportedProjectSeqs.set(id, syncSeq);\n      invalidate();", "      invalidate();\n      reportedProjectSeqs.set(id, syncSeq);"),
 ('액션이 밀린 표시를 지움', A, "      recordVersions([change]);\n      invalidate();", "      recordVersions([change]);\n      outdated = false;\n      invalidate();"),
 ('다시 맞춤이 밀린 표시를 지움', S, "    aggregates.invalidate();\n", "    aggregates.refreshIfOutdated();\n    aggregates.invalidate();\n"),
 ('다시 맞춤이 집계만 무효화', S, "    aggregates.invalidate();\n", "    aggregates.summaries.invalidate();\n"),
 ('다시 맞춤이 인사이트만 무효화', S, "    aggregates.invalidate();\n", "    aggregates.insights.invalidate();\n"),
 ('무효화의 순서 바꿈', A, "    summaries.invalidate();\n    insights.invalidate();", "    insights.invalidate();\n    summaries.invalidate();"),
 ('무효화를 한 박자 늦춤', A, "      outdated = false;\n      invalidate();", "      outdated = false;\n      void Promise.resolve().then(invalidate);"),
 ('세션 확인보다 먼저 알림', S, "    assertActive();\n    aggregates.noteDelta(delta);\n", "    aggregates.noteDelta(delta);\n    assertActive();\n"),
 ('이어받기의 줄 밖에서 새로 고침', S, "read(() => readPages().finally(aggregates.refreshIfOutdated))", "read(readPages).finally(aggregates.refreshIfOutdated)"),
 ('실패하면 새로 고침 안 함', S, ".finally(aggregates.refreshIfOutdated)", ".then(aggregates.refreshIfOutdated)"),
 ('성공하면 새로 고침 안 함', S, "readPages().finally(aggregates.refreshIfOutdated)", "readPages().catch((e) => { aggregates.refreshIfOutdated(); throw e; })"),
 ('버전을 새 맵 없이 고침', A, "const next = new Map(versions);", "const next = versions as Map<string, number>;"),
 ('원본보다 먼저 집계를 비움', S, "      await db.cleanup();\n      scopes.clear();\n      aggregates.clear();\n", "      aggregates.clear();\n      await db.cleanup();\n      scopes.clear();\n"),
 ('범위보다 먼저 집계를 비움', S, "      scopes.clear();\n      aggregates.clear();\n    },\n  };", "      aggregates.clear();\n      scopes.clear();\n    },\n  };"),
 ('두 집계의 비우는 순서 바꿈', A, "      summaries.clear();\n      insights.clear();\n", "      insights.clear();\n      summaries.clear();\n"),
]
def sh(cmd, cwd='apps/web'):
    p = subprocess.run(cmd, shell=True, cwd=cwd, capture_output=True, text=True); return p.returncode, p.stdout + p.stderr
def rv(impl, n, out, sh_='0/1'):
    c, o = sh(f'IMPL={impl} N={n} SHARD={sh_} OUT={out} BASE=700000 NO_COLOR=1 bun run test src/entities/task/rv.test.ts --disable-console-intercept --dangerouslyIgnoreUnhandledErrors')
    assert 'RESULT' in o, o[-3000:]
    return dict(l.split(' ') for l in open(out).read().split('\n'))
SMALL = 1500
old = rv('old', SMALL, '/tmp/m-old')
assert rv('new', SMALL, '/tmp/m-new') == old
SUITE = 'NO_COLOR=1 bun run test ' + ' '.join(f'src/entities/task/{f}.test.ts' for f in ('server-cache','summaries','aggregate-retry','change-feed','held-scopes','synced-rows')) + ' src/entities/task/server-cache-render.test.tsx src/entities/task/context.test.tsx src/features/insights src/app/task-screens-offline.test.tsx'
c, o = sh(SUITE); assert c == 0, o[-3000:]
for i, (name, p, a, b) in enumerate(M):
    if i % of != shard: continue
    s = open(p).read(); assert s.count(a) == 1, (name, s.count(a)); open(p, 'w').write(s.replace(a, b))
    c, o = sh(SUITE)
    fails = sorted({l.strip()[5:].split(' > ', 1)[-1] for l in o.splitlines() if l.startswith(' FAIL ')})
    new = rv('new', SMALL, '/tmp/m-new')
    d = sum(new[k] != old[k] for k in old)
    if d == 0:
        big_old, big = rv('old', 20000, '/tmp/b-old', '1/2'), rv('new', 20000, '/tmp/b-new', '1/2')
        d = f'0, 큰 비교 {sum(big[k] != big_old[k] for k in big_old)}/{len(big_old)}'
    open(p, 'w').write(s)
    print(f'MUT {name} | 테스트 {"잡음 " + str(len(fails)) if c else "통과"} | 비교 다름 {d}/{SMALL} | {" ## ".join(f[:90] for f in fails[:2])}', flush=True)
