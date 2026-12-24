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
trace) cp tmp360/trace.test.ts.txt apps/bff/src/tmp360.trace.test.ts; t() { (cd apps/bff; TRACE_OUT=/tmp/t-$1 bun test --timeout 60000 ./src/tmp360.trace.test.ts 2>&1 | grep -aE 'error|pass$|fail$|Error' ); }
  t new; t new2; cp -r $A /tmp/keep; use old; t old; t old2; wc -l /tmp/t-*; for x in new2 old old2; do diff /tmp/t-new /tmp/t-$x > /tmp/df && echo "@@ new = $x" || { echo "@@ new != $x"; head -20 /tmp/df; }; done
  python3 - <<'P'
import sys,subprocess,os
sys.path.insert(0,'tmp360'); import mut
src=open(mut.A+'sql.ts').read()
for i,(name,a,b) in enumerate(mut.M):
    open(mut.A+'sql.ts','w').write(src.replace(a,b))
    if os.path.exists('/tmp/t-m'): os.remove('/tmp/t-m')
    r=subprocess.run('TRACE_OUT=/tmp/t-m timeout 40 bun test --timeout 20000 ./src/tmp360.trace.test.ts',shell=True,cwd='apps/bff',capture_output=True)
    same=os.path.exists('/tmp/t-m') and open('/tmp/t-m').read()==open('/tmp/t-old').read()
    print('@@trace',i,'같음(못 가림)' if same else '다름',name,flush=True)
open(mut.A+'sql.ts','w').write(src)
P
  echo "@@TRACE"; cat /tmp/t-new; echo "@@END" ;;
mut) use $2; time python3 tmp360/mut.py $2 $3 $4 $AUTH ;;
shuffle) for f in sql/users sql/refresh-tokens; do for i in 1 2 3 4 5 6 7 8; do (cd apps/bff; bun test --randomize ./src/modules/auth/adapters/$f.test.ts 2>&1 | grep -aE '^ *[0-9]+ (pass|fail)|seed' | tr '\n' ' '); echo "$f"; done; done ;;
esac
exit 0
