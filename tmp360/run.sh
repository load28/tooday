#!/usr/bin/env bash
set -uo pipefail
A=apps/bff/src/modules/auth/adapters
AUTH="./src/modules/auth ./src/account-audit.test.ts ./src/account-deletion-order.test.ts ./src/account-mismatch.test.ts ./src/account-protection.test.ts ./src/auth-abuse.test.ts ./src/auth-refresh.test.ts ./src/auth-session.test.ts ./src/auth-signup.test.ts ./src/change-password.test.ts ./src/revoke-user-sessions.test.ts ./src/session-end-order.test.ts ./src/session-end-outage.test.ts ./src/session-store-outage.test.ts ./src/multi-instance.test.ts"
use() { [ "$1" = new ] || { rm -r $A/sql; cp tmp360/old/sql.ts.txt $A/sql.ts; cp tmp360/old/sql.test.ts.txt $A/sql.test.ts; }; }
export NO_COLOR=1
case $1 in
full) use $2; (cd apps/bff && bun test src > /tmp/o 2>&1); grep -aE '^ *[0-9]+ (pass|fail|skip|todo)|expect\(\) calls|^Ran' /tmp/o | sed "s/^/@@$2 /"
  sed -E 's/ \[[0-9.]+m?s\]$//; s/[0-9a-f]{8}-[0-9a-f-]{27}/<uuid>/g' /tmp/o | grep -aE '^\((pass|fail|skip|todo)\)' | sort > /tmp/n; echo "@@$2 names $(wc -l < /tmp/n) $(sha256sum < /tmp/n)"; grep -a '^(fail)' /tmp/n; echo "@@B64$2"; xz -9 < /tmp/n | base64 -w 200; echo "@@END" ;;
checks) bun run typecheck 2>&1 | tail -5; bun run check 2>&1 | grep -v tmp360 | tail -30; bun run lint:deps 2>&1 | tail -5
  T=$(ls node_modules/.bin/tsc apps/bff/node_modules/.bin/tsc 2>/dev/null | head -1); T=$(readlink -f $T)
  d() { (cd apps/bff; bun $T -p . --noEmit false --emitDeclarationOnly --declaration --outDir /tmp/d-$1 | tail -5); }
  d new; use old; d old; find /tmp/d-old /tmp/d-new -path '*auth/adapters/sql*'
  P=$(find /tmp/d-old -path '*modules/auth/adapters/sql.d.ts'); N=$(find /tmp/d-new -path '*modules/auth/adapters/sql/users.d.ts')
  c() { python3 -c "import re,sys;print(re.sub(r'^import[^;]*;\n','','\n'.join(open(f).read() for f in sys.argv[1:]),flags=re.M).replace('\n\n','\n').strip())" "$@"; }
  c $P > /tmp/x; c $N $(dirname $N)/refresh-tokens.d.ts > /tmp/y; wc -l /tmp/x /tmp/y; diff /tmp/x /tmp/y && echo "@@ 선언 같음"; grep -v '^import' /tmp/x | head -60 ;;
trace|tmut) cp tmp360/trace.test.ts.txt apps/bff/src/tmp360.trace.test.ts
  t() { (cd apps/bff; TRACE_OUT=/tmp/t-$1 bun test --timeout 60000 ./src/tmp360.trace.test.ts > /tmp/log-$1 2>&1) || { grep -aE 'rror|fail' /tmp/log-$1 | head; tail -5 /tmp/t-$1; exit 1; }; }
  if [ $1 = trace ]; then t new; t new2; use old; t old; t old2; wc -l /tmp/t-*; for x in new2 old old2; do diff /tmp/t-new /tmp/t-$x > /tmp/df && echo "@@ new = $x" || { echo "@@ new != $x"; head -20 /tmp/df; }; done; echo "@@TRACE"; cat /tmp/t-new; echo "@@END"
  else use old; t old; t o2; t o3; cmp /tmp/t-old /tmp/t-o2 && cmp /tmp/t-old /tmp/t-o3 && echo '@@ 옛 코드 세 번이 같음'; python3 tmp360/tmut.py $2 $3; fi ;;
mut) use $2; time python3 tmp360/mut.py $2 $3 $4 $AUTH ;;
shuffle) for f in sql/users sql/refresh-tokens; do for i in 1 2 3 4 5 6 7 8; do (cd apps/bff; bun test --randomize ./src/modules/auth/adapters/$f.test.ts 2>&1 | grep -aE '^ *[0-9]+ (pass|fail)|seed' | tr '\n' ' '); echo "$f"; done; done ;;
esac
exit 0
