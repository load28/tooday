import re, subprocess, sys, json
W = 'apps/web/src/'
S, F, E, I, K, A, T = (W + p for p in ['app/trpc.ts', 'entities/task/change-feed.ts', 'app/task-events.ts', 'app/idempotent-retry.ts', 'shared/backoff.ts', 'entities/task/aggregate-retry.ts', 'entities/task/task-sync.ts'])
R, D, N, Q = W + 'router.tsx', W + 'features/tasks/task-detail-screen.tsx', W + 'features/tasks/new-task-screen.tsx', W + 'entities/task/queries.ts'
SR = W + 'entities/task/source-rows.ts'
LINE = 'Math.random() * Math.min(capMs, baseMs * 2 ** failures)'
RETRY = [
  ('K1 고정 0.5를 곱함', K, 'Math.random()', '0.5'),
  ('K2 모듈을 읽을 때 한 번만 뽑음', K, [('export function', 'const drawn = Math.random();\nexport function'), ('return Math.random()', 'return drawn')]),
  ('K3 두 배가 아니라 더하기', K, 'baseMs * 2 ** failures', 'baseMs * (failures + 1)'),
  ('K4 두 번까지만 늘림', K, '2 ** failures', '2 ** Math.min(failures, 2)'),
  ('K5 1.9배', K, '2 ** failures', '1.9 ** failures'),
  ('K6 최소 1초', K, LINE, 'Math.max(1000, ' + LINE + ')'),
  ('K7 상한을 곱한 뒤 자름', K, LINE, 'Math.min(capMs, Math.random() * baseMs * 2 ** failures)'),
  ('K8 제곱해 흩음', K, 'Math.random()', 'Math.random() ** 2'),
  ('F1 델타 base 3100', F, 'baseMs: 3000', 'baseMs: 3100'),
  ('F2 델타 base 2900', F, 'baseMs: 3000', 'baseMs: 2900'),
  ('F3 델타 상한 25초', F, 'capMs: 30_000', 'capMs: 25_000'),
  ('F4 델타 실패 수를 안 지움', F, '    failures = 0;\n', ''),
  ('F5 델타 첫 실패부터 센 값', F, 'fullJitterDelayMs(failures, RETRY', 'fullJitterDelayMs(failures + 1, RETRY'),
  ('F6 바로 다시', F, '}, delayMs)', '}, 0)'),
  ('F7 계정 바뀜도 다시', F, ' || reason instanceof AccountChangedError', ''),
  ('E1 SSE base 29초', E, 'baseMs: 30_000', 'baseMs: 29_000'),
  ('E2 SSE 상한 55초', E, 'capMs: 60_000', 'capMs: 55_000'),
  ('E3 SSE 실패 수를 안 지움', E, '      failures = 0;\n', ''),
  ('E4 SSE 실패 수를 안 늘림', E, '    failures += 1;\n', ''),
  ('S1 409 상한 1.9초', S, 'capMs: 2_000', 'capMs: 1_900'),
  ('S2 409 세 번까지만 늘림', S, 'fullJitterDelayMs(superseded, SUP', 'fullJitterDelayMs(Math.min(superseded, 3), SUP'),
  ('S3 409 첫 간격부터 두 배', S, 'fullJitterDelayMs(superseded, SUP', 'fullJitterDelayMs(superseded + 1, SUP'),
  ('S4 409 끝을 4.9초', S, 'withinMs: 5_000', 'withinMs: 4_900'),
  ('S5 409 끝을 5.5초', S, 'withinMs: 5_000', 'withinMs: 5_500'),
  ('S6 401에서 키를 안 버림', S, 'if (res.ok || res.status === 401) discard', 'if (res.ok) discard'),
  ('S7 200에서 키를 안 버림', S, 'if (res.ok || res.status === 401) discard', 'if (res.status === 401) discard'),
  ('S8 200에서 시각을 안 남김', S, '  if (res.ok) {\n    markCookiesRenewed();\n', '  if (res.ok) {\n'),
  ('I1 멱등 base 310', I, 'baseDelayMs = 300', 'baseDelayMs = 310'),
  ('I2 멱등을 0.5 둘레로 흩음', I, 'baseDelayMs * 2 ** (attempt - 1)', 'baseDelayMs * 2 ** (attempt - 1) * (0.5 + Math.random())'),
  ('I3 멱등 전부 흩음', I, 'baseDelayMs * 2 ** (attempt - 1)', 'baseDelayMs * 2 ** (attempt - 1) * Math.random()'),
  ('I4 마지막 실패 뒤에도 기다림', I, 'if (attempt >= attempts || signal?.aborted || !isRetryableTransportError(error)) throw error;\n      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * 2 ** (attempt - 1)));', 'if (signal?.aborted || !isRetryableTransportError(error)) throw error;\n      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * 2 ** (attempt - 1)));\n      if (attempt >= attempts) throw error;'),
  ('A1 집계 첫 간격부터 두 배', A, 'fullJitterDelayMs(failures, RETRY', 'fullJitterDelayMs(failures + 1, RETRY'),
  ('A2 집계 계정 바뀜도 다시', A, ' && !(error instanceof AccountChangedError)', ''),
]
OTHER = [
  ('R1 로그아웃을 replace로', R, "navigate({ to: '/login' })", "navigate({ to: '/login', replace: true })"),
  ('R2 세션 상실을 push로', R, "navigate({ to: '/login', replace: true })", "navigate({ to: '/login' })"),
  ('D1 지운 뒤 push로', D, "navigate({ to: '/today', replace: true })", "navigate({ to: '/today' })"),
  ('D2 떠났어도 옮김', D, 'if (await stayedHere()) await', 'await stayedHere(); await'),
  ('N1 떠났어도 옮김', N, 'if (await stayedHere()) await', 'await stayedHere(); await'),
  ('N2 만든 뒤 replace로', N, "navigate({ to: '/today' })", "navigate({ to: '/today', replace: true })"),
  ('Q1 시작 시각으로 안 세움', Q, "\n      .orderBy(({ task }) => task.startAt)", ''),
  ('Q2 날짜로 안 세움', Q, "\n      .orderBy(({ task }) => task.date)", ''),
  ('Q3 프로젝트로 안 거름', Q, 'eq(task.projectId, scope.projectId)', 'eq(task.projectId, task.projectId)'),
  ('Q4 끝 날짜를 안 봄', Q, 'and(gte(task.date, scope.from), lte(task.date, scope.to))', 'gte(task.date, scope.from)'),
  ('T1 시작할 때 정리 안 함', T, '      overtaken.delete(action);\n', ''),
  ('T2 만료 뒤 집계를 안 버림', T, '    aggregates.invalidate();\n', ''),
]
SETUPS = {
  'half': 'Math.random = () => 0.5;\n',
  'distinct': 'let drawn = 0;\nMath.random = () => 0.5 + drawn++ * 2 ** -30;\n',
}
kind, setup, part = sys.argv[1:4]
k, n = map(int, part.split('/'))
open('apps/web/vitest.setup.ts', 'w').write(SETUPS[setup])
for i, (name, path, old, *new) in enumerate({'retry': RETRY, 'other': OTHER}[kind]):
    if i % n != k: continue
    keep = open(path).read(); text = keep
    for o, w in (old if isinstance(old, list) else [(old, new[0])]):
        if text.count(o) != 1: print(f'## 자리 못 찾음: {name} ({text.count(o)})', flush=True); break
        text = text.replace(o, w)
    else:
        open(path, 'w').write(text)
        r = subprocess.run('cd apps/web && NO_COLOR=1 timeout -k 5 170 node_modules/.bin/vitest run', shell=True, capture_output=True, text=True)
        out = r.stdout + r.stderr
        bad = sorted({re.sub(r'^ *FAIL +', '', l)[:150] for l in out.splitlines() if ' FAIL ' in l})
        print(f"## [{setup}] {'끊김' if r.returncode in (124, 137) else '잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:4])}", flush=True)
    open(path, 'w').write(keep)
print('## done', kind, setup, part)
