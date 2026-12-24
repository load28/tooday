#!/usr/bin/env bash
set -uo pipefail
N=apps/bff/src/platform/number-limits.ts
T="src/platform/number-limits.test.ts src/modules/auth/cookies.test.ts"
run() { (cd apps/bff && NO_COLOR=1 timeout 60 bun test $T 2>&1 | grep -E '^ *[0-9]+ (pass|fail|skip)|^\(fail\)' | tr '\n' ' '); }
echo "## 그대로: $(run)"
one() { sed -i "$2" "$3"; if git diff --quiet -- "$3"; then echo "## $1: 안 바뀜"; else echo "## $1: $(run)"; fi; git checkout -q -- "$3"; }
one '타이머 2^31' 's/2 \*\* 31 - 1/2 ** 31/' $N
one '초 하나 더' 's/value: Math.floor(TIMER_MAX_MS \/ 1000)/value: 2_147_484/' $N
one '쿠키 +1000ms' 's/400 \* DAY_MS/400 * DAY_MS + 1000/' $N
one '쿠키 399일' 's/400 \* DAY_MS/399 * DAY_MS/' $N
one '본문 하나 더' 's/128 \* 1024 \* 1024/128 * 1024 * 1024 + 1/' $N
one '본문 하나 덜' 's/128 \* 1024 \* 1024/128 * 1024 * 1024 - 1/' $N
one '포트 하나 덜' 's/65_535/65_534/' $N
one '셀 수 없는 수' 's/Number.MAX_SAFE_INTEGER/2 ** 63/' $N
one '쿠키를 ms 그대로 반올림' 's/Math.floor(maxAgeMs \/ 1000)/Math.ceil((maxAgeMs + 1) \/ 1000)/' apps/bff/src/modules/auth/cookies.ts
one '풀이 초에 하나 더함' 's/maxLifetimeSeconds: timeouts.maxLifetimeSeconds ??/maxLifetimeSeconds: 1 + (timeouts.maxLifetimeSeconds ?? 0) ||/' apps/bff/src/platform/db/postgres.ts
echo "## 되풀이"; for i in $(seq 1 15); do run; done | grep -oE '[0-9]+ (pass|fail)' | sort | uniq -c | sed 's/^/## /'
echo "## 부하 속 되풀이"; for j in 1 2 3 4 5 6 7 8; do (timeout 40 sh -c 'while :; do :; done' &) ; done; for i in $(seq 1 12); do run; done | grep -oE '[0-9]+ (pass|fail)' | sort | uniq -c | sed 's/^/## /'
P=$(find -L node_modules apps/bff/node_modules node_modules/.bun -maxdepth 6 -path '*pg-pool/index.js' 2>/dev/null | head -1); echo "## $P"; grep -nE 'setTimeout|maxLifetimeSeconds|idleTimeoutMillis|connectionTimeoutMillis' "$P" | sed 's/^/## /'
B=$(find -L node_modules node_modules/.bun -maxdepth 6 -path '*bun-types/serve.d.ts' 2>/dev/null | head -1); echo "## $B"; grep -n -B4 'maxRequestBodySize' "$B" | sed 's/^/## /'
exit 0
