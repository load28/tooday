#!/usr/bin/env bash
set -uo pipefail
show() { echo "=== $1 (exit $2)"; }
T=apps/bff/src/index.test.ts
one() { (cd apps/bff && bun test src/index.test.ts -t T282 2>&1); }
repeat() { local ok=0 i; for i in $(seq "$1"); do one > /tmp/one.log && ok=$((ok+1)) || grep -E 'error|Expected|Received|^[-+] ' /tmp/one.log | head -20; done; echo "RESULT $2 $ok/$1"; grep '(pass)' /tmp/one.log; }
slow() { python3 - "$T" <<'P'
import sys
p=sys.argv[1]; s=open(p).read(); i=s.index("it('세 정리는 저마다"); a="[process.execPath, 'src/index.ts']"
assert a in s[i:]
open(p,'w').write(s[:i]+s[i:].replace(a,"['/bin/bash', '-c', `/bin/sleep 12; exec ${process.execPath} src/index.ts`]",1))
P
}
case "$1" in
checks)
  (cd apps/bff && bunx tsc --noEmit); show typecheck $?
  bunx biome check apps packages docs; show biome $?
  bun run lint:deps > /tmp/deps.log 2>&1; c=$?; tail -5 /tmp/deps.log; show deps $c ;;
bff)
  scripts/ci/bff-test-no-skip.sh > /tmp/bff.log 2>&1; c=$?; grep -E '^\(fail\)|^bff:|T282' /tmp/bff.log; show bff $c ;;
repeat) repeat 40 "반복" ;;
busy)
  for i in $(seq 16); do timeout 600 sh -c 'while :; do :; done' & done
  repeat 20 "CPU 경쟁"; pkill -f 'while :; do :; done' ;;
other)
psql -qc 'create database other_app'  "$PG_TEST_URL"
(echo "select pg_advisory_lock(7001, hashtext(n)) from unnest(array['audit-retention','refresh-token-sweep','tombstone-sweep']) n; select pg_sleep(60);" | psql -q "${PG_TEST_URL%/*}/other_app" > /dev/null) &
sleep 1; repeat 3 "다른 DB가 같은 이름의 잠금을 쥠"
cp $T /tmp/mine.ts; slow; repeat 1 "앱이 12초 늦게 켜짐(새 테스트)"
git show HEAD:$T > /dev/null; git show 58c9c93:$T > $T; git apply --include=$T tmp95d/draft.diff; slow; repeat 1 "앱이 12초 늦게 켜짐(시안의 테스트)"
cp /tmp/mine.ts $T; git status --short
;;
env)
  shift
  for v in "$@"; do
    echo "$v" > apps/bff/.env
    for w in old new; do
      [ $w = old ] && git show 7c85c7d:$T > $T || git checkout -q HEAD -- $T
      (cd apps/bff && bun test src/index.test.ts > /tmp/e.log 2>&1); echo "RESULT .env ${v%%=*}=... $w: $(grep -Eo '^ *[0-9]+ (pass|fail)$' /tmp/e.log | xargs)"; grep '^(fail)' /tmp/e.log
    done
  done; rm apps/bff/.env ;;
mutations) PYTHONPATH=tmp95d python3 tmp95d/mutations.py "$2" 5 ;;
esac
