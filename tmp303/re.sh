set -u
cd apps/bff; S=src/platform/db/sync.ts; T=src/platform/db/user-write-turns.ts
check() { for i in 1 2 3; do timeout 60 bun test ./src/platform/db/user-write-turns.test.ts >/tmp/o 2>&1; echo "RESULT $1 #$i $(grep -E '^ *[0-9]+ (pass|fail)' /tmp/o | tr '\n' ' ') $(grep '(fail)' /tmp/o | sort -u | cut -c1-160 | tr '\n' ';')"; done; }
mut() { python3 - "$1" <<'P'
import re,sys
p='src/platform/db/sync.ts'; s=open(p).read()
L="await sql`select pg_advisory_xact_lock(hashtext(${userId}))`.execute(trx);"
R="return fn(trx, () => nextSyncSeq(trx, userId));"
assert s.count(L)==1 and s.count(R)==1
if sys.argv[1]=='after': s=s.replace(L+'\n','').replace(R,"const r = await fn(trx, () => nextSyncSeq(trx, userId)); "+L+" return r;")
if sys.argv[1]=='seq': s=s.replace(L+'\n','').replace(R,"return fn(trx, async () => { "+L+" return nextSyncSeq(trx, userId); });")
if sys.argv[1]=='none': s=s.replace(L+'\n','')
open(p,'w').write(s)
P
}
check as-is
for m in after seq none; do cp $S /tmp/k; mut $m; check "lock-$m"; cp /tmp/k $S; done
cp $T /tmp/k; sed -i 's/turns.get(userId) === turn && //' $T; cmp -s $T /tmp/k && echo "RESULT NOT-APPLIED"; check old-condition
cp /tmp/k $T; sed -i 's/ && turn.activeCount === 0//' $T; cmp -s $T /tmp/k && echo "RESULT NOT-APPLIED"; check identity-only
cp /tmp/k $T
