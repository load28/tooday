set -u
cd apps/bff; S=src/platform/db/sync.ts
check() { for f in src/modules/task/adapters/adapters.test.ts src/platform/db/user-write-turns.test.ts src/tmp303.test.ts; do [ -f $f ] || continue
  PART=quota timeout 90 bun test ./$f >/tmp/o 2>&1; echo "RESULT $TAG $1 $(basename $f) exit=$? $(grep -E '^ *[0-9]+ (pass|fail)' /tmp/o | tr '\n' ' ') $(grep '(fail)' /tmp/o | head -4 | tr '\n' ';')"; done; }
check as-is
cp $S /tmp/keep
python3 - <<'P'
import re
p='src/platform/db/sync.ts'; s=open(p).read()
n=re.sub(r"( +)(await sql`select pg_advisory_xact_lock\(hashtext\(\$\{userId\}\)\)`\.execute\(trx\);)\n +return fn\(trx, \(\) => nextSyncSeq\(trx, userId\)\);", r"\1const r = await fn(trx, () => nextSyncSeq(trx, userId));\n\1\2\n\1return r;", s)
assert n!=s; open(p,'w').write(n)
P
check lock-after-write
cp /tmp/keep $S; sed -i '/await sql`select pg_advisory_xact_lock/d' $S
check no-db-lock
cp /tmp/keep $S
