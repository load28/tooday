import subprocess, sys, re, os
W = 'apps/web/src/entities/task/'
CF = W + 'change-feed.ts'
TS = W + 'task-sync.ts'
M = {
 'A 즉시 당김 되살림': [(CF, "unsubscribe = subscribe(pullOrRetry);\n", "unsubscribe = subscribe(pullOrRetry);\n      pullOrRetry();\n")],
 'B 연결의 첫 신호를 버림': [(CF, "unsubscribe = subscribe(pullOrRetry);\n", "let first = true;\n      unsubscribe = subscribe(() => {\n        if (first) {\n          first = false;\n          return;\n        }\n        pullOrRetry();\n      });\n")],
 'C 신호를 모두 버리고 즉시 당김만': [(CF, "unsubscribe = subscribe(pullOrRetry);\n", "unsubscribe = subscribe(() => {});\n      pullOrRetry();\n")],
 'D 다시 이을 때만 즉시 당김': [(CF, "let failures = 0;\n", "let failures = 0;\n  let connects = 0;\n"), (CF, "unsubscribe = subscribe(pullOrRetry);\n", "unsubscribe = subscribe(pullOrRetry);\n      if (connects++ > 0) pullOrRetry();\n")],
 'E 연결의 첫 신호만 받고 뒤 신호는 버림': [(CF, "unsubscribe = subscribe(pullOrRetry);\n", "let first = true;\n      unsubscribe = subscribe(() => {\n        if (!first) return;\n        first = false;\n        pullOrRetry();\n      });\n")],
 'F 되감기 당김 지움': [(TS, "    if (rewinds) catchUp();\n", "")],
 'G 서버 데이터 길(taskSource.sync)에서만 즉시 당김': [(TS, "      taskSeed = undefined;\n      sourceCount++;\n      params.markReady();\n      connect();\n", "      taskSeed = undefined;\n      sourceCount++;\n      params.markReady();\n      connect();\n      if (realtime) feed.pullOrRetry();\n")],
 'H 끊을 때 구독 표시를 지우지 않음': [(CF, "      unsubscribe?.();\n      unsubscribe = undefined;\n", "      unsubscribe?.();\n")],
 'I 재시도 타이머 지움': [(CF, "    if (retryTimer || reason instanceof AccountChangedError) return;\n", "    return;\n")],
 'J 첫 범위(installScope)에서만 즉시 당김': [(TS, "    connect();\n    if (rewinds) catchUp();\n", "    connect();\n    if (rewinds) catchUp();\n    else if (realtime) feed.pullOrRetry();\n")],
}
part, total = map(int, sys.argv[1].split('/'))
names = list(M)[part::total]
def run():
    env = dict(os.environ, NO_COLOR='1')
    p = subprocess.run(['vitest', 'run', 'src/entities', 'src/app/account-changed.test.ts'], cwd='apps/web', capture_output=True, text=True, env=env)
    out = p.stdout + p.stderr
    tests = [l.strip() for l in out.splitlines() if l.strip().startswith('Tests')]
    fails = sorted(set(re.sub(r'\s+\d+m?s$', '', l.strip()) for l in out.splitlines() if l.strip().startswith(('FAIL', '×'))))
    return tests, fails
for name in names:
    saved = {}
    ok = True
    for f, a, b in M[name]:
        s = saved.get(f) or open(f).read()
        saved.setdefault(f, s)
        cur = open(f).read()
        if cur.count(a) != 1:
            print(f'## {name}: 바꿀 자리 {cur.count(a)}곳 — 건너뜀'); ok = False; break
        open(f, 'w').write(cur.replace(a, b))
    if ok:
        tests, fails = run()
        print(f'## {name}: {tests}')
        for l in fails[:14]: print('##   ', l)
    for f, s in saved.items(): open(f, 'w').write(s)
print('## 원래 코드:', run()[0])
