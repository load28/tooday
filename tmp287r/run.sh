#!/usr/bin/env bash
set -uo pipefail
BASE=5c2154b77bd725ec9d04aad93ec0607d6f9fb285
NEW=33f3eae4f33f20bc54bd33bea360da36ac4fe991
FILES="app app.security auth-abuse auth-cookie-prefix change-password multi-instance password-policy resource-protection"
tree() { git checkout -q "$1" -- apps/bff/src; [ "$1" = $BASE ] && rm -f apps/bff/src/testing.ts; rm -f apps/bff/src/fp.ts; }
fingerprint() {
  for f in $FILES; do
    rm -f /tmp/$1.$f.fp
    (cd apps/bff && FP=/tmp/$1.$f.fp bun test src/$f.test.ts --reporter=junit --reporter-outfile=/tmp/$1.$f.xml > /tmp/$1.$f.log 2>&1)
    grep -oE '<testcase name="[^"]*" classname="[^"]*"' /tmp/$1.$f.xml > /tmp/$1.$f.names
    echo "$1 $f: $(grep -E '^ *[0-9]+ (pass|fail|skip)$' /tmp/$1.$f.log | tr -s ' \n' ' ')"
  done
}
compare() { for f in $FILES; do echo "$f names=$(diff -q /tmp/$1.$f.names /tmp/$2.$f.names > /dev/null && echo same || echo DIFF)"; python3 tmp287r/compare.py /tmp/$1.$f.fp /tmp/$2.$f.fp; done; }
tree $BASE; python3 tmp287r/patch.py old; fingerprint old
tree $NEW; python3 tmp287r/patch.py; fingerprint new
echo '##### 옛 조립과 새 조립'; compare old new
mutant() {
  tree $NEW; python3 - "$2" "$3" <<'P'
import sys
p='apps/bff/src/testing.ts'; s=open(p).read(); assert s.count(sys.argv[1])==1; open(p,'w').write(s.replace(sys.argv[1],sys.argv[2]))
P
  python3 tmp287r/patch.py; fingerprint mut > /dev/null; echo "##### 견주기가 잡는지: $1"; compare old mut | grep -c DIFF
}
mutant '유휴 수명' 'idleTtlMs: config.refreshIdleTtlMs' 'idleTtlMs: 3_600_000'
mutant '절대 수명' 'absoluteTtlMs: config.refreshAbsoluteTtlMs' 'absoluteTtlMs: 3_600_000'
mutant '한도 저장소 둘' 'open: limiter' 'open: new MemoryRateLimiter()'
mutant 'seq 카운터 둘' 'new InMemoryProjectStore(counter,' 'new InMemoryProjectStore(new InMemorySyncCounter(),'
echo '##### 타입 검사'
types() {
  tree $NEW; python3 - "$2" "$3" "$4" <<'P'
import sys
p='apps/bff/src/'+sys.argv[1]; s=open(p).read(); assert s.count(sys.argv[2])>=1; open(p,'w').write(s.replace(sys.argv[2],sys.argv[3],1))
P
  (cd apps/bff && bun run typecheck > /tmp/type.log 2>&1); echo "$1 exit=$? $(grep -m1 'error TS' /tmp/type.log)"
}
P=password-policy.test.ts; A='testApp({ config, ...stores })'
types '그대로' $P "$A" "$A"
for k in users userReader refreshTokens tasks projects taskSync; do types "$k 하나만 빠뜨림" $P "$A" "testApp({ config, ...(({ $k: _drop, ...rest }) => rest)(stores) })"; done
types '펼친 뒤 users만 바꿈' $P "$A" 'testApp({ config, ...stores, users: memoryStores(config).users })'
types 'sync에 undefined' $P "$A" 'testApp({ config, ...stores, sync: undefined })'
types 'logger에 undefined' $P "$A" 'testApp({ config, ...stores, logger: undefined })'
types 'users에 undefined' $P "$A" 'testApp({ config, ...stores, users: undefined })'
echo '##### 제품 진입점이 testing.ts를 읽는지'
tree $NEW
cd apps/bff && for e in index migrate revoke-user-sessions contract; do bun build src/$e.ts --target=bun --sourcemap=external --outdir=/tmp/out-$e > /dev/null 2>&1; echo "$e build=$? testing=$(grep -oE '"[^"]*testing\.ts"' /tmp/out-$e/$e.js.map | sort -u | tr '\n' ' ')"; done
exit 0
