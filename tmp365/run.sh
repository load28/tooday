#!/usr/bin/env bash
set -uo pipefail
A=apps/bff/src/modules/auth/adapters
use() { [ "$1" = new ] || { rm -r $A/memory $A/stores.fixture.ts $A/users.test.ts $A/refresh-tokens.test.ts; cp tmp365/old/memory.ts.txt $A/memory.ts; cp tmp365/old/adapters.test.ts.txt $A/adapters.test.ts; cp tmp365/old/sql_refresh-tokens.test.ts.txt $A/sql/refresh-tokens.test.ts; }; }
export NO_COLOR=1
case $1 in
full) use $2; (cd apps/bff && bun test src > /tmp/o 2>&1); grep -aE '^ *[0-9]+ (pass|fail|skip|todo)|expect\(\) calls|^Ran' /tmp/o | sed "s/^/@@$2 /"
  sed -E 's/ \[[0-9.]+m?s\]$//; s/[0-9a-f]{8}-[0-9a-f-]{27}/<uuid>/g' /tmp/o | grep -aE '^\((pass|fail|skip|todo)\)' | sort > /tmp/n; echo "@@$2 names $(wc -l < /tmp/n) $(sha256sum < /tmp/n)"
  grep -a '스토어 포트 계약' /tmp/n | sha256sum; grep -a '스토어 포트 계약' /tmp/n | wc -l; grep -a '스토어 포트 계약' /tmp/n | head -3
  if grep -aq '^(fail)' /tmp/n; then echo "@@FAIL"; grep -a '^(fail)' /tmp/n; grep -an -B40 '^(fail)' /tmp/o | head -200; fi
  echo "@@B64$2"; xz -9 < /tmp/n | base64 -w 200; echo "@@END" ;;
checks) bun run typecheck 2>&1 | tail -5; bun run check 2>&1 | grep -v tmp365 | tail -30; bun run lint:deps 2>&1 | tail -5
  T=$(ls -d node_modules/typescript apps/bff/node_modules/typescript 2>/dev/null | head -1); echo "ts $T"; mkdir -p tmp365/node_modules; [ -e node_modules/typescript ] || ln -s "$(readlink -f $T)" tmp365/node_modules/typescript; bun tmp365/same.ts ;;
decl) T=$(readlink -f $(ls node_modules/.bin/tsc apps/bff/node_modules/.bin/tsc 2>/dev/null | head -1))
  d() { (cd apps/bff; bun $T -p . --noEmit false --emitDeclarationOnly --declaration --outDir /tmp/d-$1 | tail -5); }
  d new; use old; d old
  P=$(find /tmp/d-old -path '*modules/auth/adapters/memory.d.ts'); N=$(find /tmp/d-new -path '*modules/auth/adapters/memory/users.d.ts'); echo $P $N
  c() { python3 -c "import re,sys;print(re.sub(r'^import[^;]*;\n','','\n'.join(open(f).read() for f in sys.argv[1:]),flags=re.M).replace('\n\n','\n').strip())" "$@"; }
  c $P > /tmp/x; c $N $(dirname $N)/refresh-tokens.d.ts > /tmp/y; wc -l /tmp/x /tmp/y; diff /tmp/x /tmp/y && echo "@@ 선언 같음" ;;
mut) use $2; time python3 tmp365/mut.py $2 $3 $4 ;;
mutall) PICK=$2 python3 tmp365/mut.py new 0 1 src ;;
files) for f in users refresh-tokens sql/refresh-tokens; do (cd apps/bff; echo "@@one $f"; bun test ./src/modules/auth/adapters/$f.test.ts 2>&1 | grep -aE '^ *[0-9]+ (pass|fail|skip)|expect' | tr '\n' ' '); done; echo
  for f in users refresh-tokens sql/refresh-tokens; do for i in 1 2 3 4 5 6 7 8; do (cd apps/bff; bun test --randomize ./src/modules/auth/adapters/$f.test.ts 2>&1 | grep -aE '^ *[0-9]+ (pass|fail)|seed' | tr '\n' ' '); echo "@@shuffle $f"; done; done
  use old; for f in adapters sql/refresh-tokens; do (cd apps/bff; echo "@@one-old $f"; bun test ./src/modules/auth/adapters/$f.test.ts 2>&1 | grep -aE '^ *[0-9]+ (pass|fail|skip)|expect' | tr '\n' ' '); done
  export PG_TEST_URL=postgres://postgres:postgres@localhost:5999/tooday_test; echo; echo "@@nopg-old"; (cd apps/bff; timeout 200 bun test ./src/modules/auth/adapters/adapters.test.ts 2>&1 | grep -aE '^ *[0-9]+ (pass|fail|skip)' | tr '\n' ' ')
  git checkout -q -- $A; git clean -fdq $A; rm -f $A/adapters.test.ts; echo "@@nopg-new"; (cd apps/bff; timeout 200 bun test ./src/modules/auth/adapters/users.test.ts ./src/modules/auth/adapters/refresh-tokens.test.ts 2>&1 | grep -aE '^ *[0-9]+ (pass|fail|skip)' | tr '\n' ' ') ;;
esac
exit 0
