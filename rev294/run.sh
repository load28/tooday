set -u
mkdir -p /tmp/rev
OLD=ba7861a7158d335663d72810c869d3f5c26a9fce
NEW=3d7d45b5de8020d781816dfb5cd2b6494c8999ae
use() { git checkout -q "$1" -- apps/bff/src; }
direct() { sed -i 's/const closed = local.closeAllForUser(userId);/const closed = 0;/' apps/bff/src/app.ts; git diff --stat "$NEW" -- apps/bff/src; }
entries() {
  for f in JSON '' yaml; do for e in index.ts revoke-user-sessions.ts migrate.ts owner-command.ts; do
    r=$(cd apps/bff && env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test BFF_LOG_FORMAT="$f" timeout 30 bun --no-env-file "src/$e" 2>&1); c=$?
    echo "$e [$f] 코드 $c 줄 $(echo "$r" | grep -c .) $(echo "$r" | grep -c 'process_fatal_error.*BFF_LOG_FORMAT')"
  done; done
}
for v in old new direct; do
  if [ $v = old ]; then use $OLD; else use $NEW; fi
  if [ $v = direct ]; then direct; fi
  for r in memory redis; do bun rev294/run.ts $v $r || echo "실행 실패 $v $r"; done
  if [ $v != direct ]; then entries > /tmp/rev/entries_$v.txt; fi
done
echo "=== 진입점(새)"; cat /tmp/rev/entries_new.txt
for r in memory redis; do for v in new direct; do echo "=== 옛과 $v 비교 $r"; diff /tmp/rev/old_$r.txt /tmp/rev/${v}_$r.txt && echo 같음; done; done
echo "=== 진입점 비교"; diff /tmp/rev/entries_old.txt /tmp/rev/entries_new.txt && echo 같음
use $NEW
echo "=== undefined를 명시"
for k in logger sseConnections revocations sseSlots readiness; do
  cp apps/bff/src/index.ts /tmp/i.ts
  python3 - "$k" <<'P'
import re, sys
k = sys.argv[1]; p = 'apps/bff/src/index.ts'; s = open(p).read()
at = s.index('const app = createApp({'); end = s.index('});', at)
b = s[at:end]; n = re.sub(rf'^  {k}(: \w+)?,$', f'  {k}: undefined,', b, flags=re.M); assert n != b, k
open(p, 'w').write(s[:at] + n + s[end:])
P
  o=$(cd apps/bff && ../../node_modules/.bin/tsc --noEmit -p . 2>&1); c=$?
  echo "$k 코드 $c $(echo "$o" | grep -m1 -oE "src/[^:]*: error TS[0-9]+: .{0,110}")"
  cp /tmp/i.ts apps/bff/src/index.ts
done
o=$(cd apps/bff && ../../node_modules/.bin/tsc --noEmit -p .); echo "그대로 코드 $?"
