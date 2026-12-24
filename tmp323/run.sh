#!/usr/bin/env bash
set -uo pipefail
bun run typecheck 2>&1 | grep -E "error|Tasks:"
bunx --no-install biome check --diagnostic-level=error . 2>&1 | tail -40
bun run lint:deps 2>&1 | tail -3
echo "== 타입 변이"
cp apps/bff/src/platform/env.ts /tmp/env.ts; sed -i 's/max: UpperBound }/max?: UpperBound }/' apps/bff/src/platform/env.ts; (cd apps/bff && bunx --no-install tsc --noEmit | head -5); cp /tmp/env.ts apps/bff/src/platform/env.ts
echo "== 전체"
scripts/ci/bff-test-no-skip.sh 2>&1 | grep -vE '^\(pass\)' | grep -E "fail|error|bff:|Expected|Received" | head -60
echo "== 닿는 곳 변이"
cat > /tmp/m.py <<'P'
import subprocess
R='apps/bff/src/'; N=R+'platform/number-limits.ts'; D=R+'platform/db/postgres.ts'
for name,f,a,b in [('타이머 +1',N,'2 ** 31 - 1','2 ** 31'),('타이머 2^30',N,'2 ** 31 - 1','2 ** 30'),('초 올림',N,'Math.floor(TIMER_MAX_MS / 1000)','Math.ceil(TIMER_MAX_MS / 1000)'),('쿠키 401',N,'400 * DAY_MS','401 * DAY_MS'),('쿠키 399',N,'400 * DAY_MS','399 * DAY_MS'),('포트 65534',N,'65_535','65_534'),('본문 +1',N,'128 * 1024 * 1024','128 * 1024 * 1024 + 1'),('본문 -1',N,'128 * 1024 * 1024','128 * 1024 * 1024 - 1'),('정수 1e21',N,'Number.MAX_SAFE_INTEGER','1e21')]:
    s=open(f).read(); assert s.count(a)==1; open(f,'w').write(s.replace(a,b))
    try: r=subprocess.run('cd apps/bff && timeout 100 bun test src/platform/number-limits.test.ts src/modules/auth/cookies.test.ts',shell=True,capture_output=True,text=True)
    finally: open(f,'w').write(s)
    print('##','잡음' if r.returncode else '살아남음',name,'|',' // '.join(l.strip()[:90] for l in (r.stdout+r.stderr).splitlines() if '(fail)' in l)[:260],flush=True)
P
python3 /tmp/m.py
echo "== e2e"
cp tmp323/e2e.test.ts apps/bff/src/tmp323.test.ts; (cd apps/bff && NO_COLOR=1 bun test src/tmp323.test.ts 2>&1 | grep -E "##|error|fail|pass" | head -60)
git fetch -q --depth=1 origin main; git checkout -q FETCH_HEAD -- apps/bff/src; rm -f apps/bff/src/platform/number-limits*.ts apps/bff/src/modules/auth/cookies.test.ts
(cd apps/bff && OLD=1 NO_COLOR=1 bun test src/tmp323.test.ts 2>&1 | grep -E "##|error|fail|pass" | head -60)
exit 0
