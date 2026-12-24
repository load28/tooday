set -uo pipefail
NEW="app auth-signup auth-session auth-refresh account-protection account-audit task request-input task-sync task-insights"
BASE=9df8fdc52133268e9161508794a2090d81162834
sum() { grep -E "^ *[0-9]+ (pass|fail|skip|expect)|^Ran" "$1" | tr '\n' ' '; echo; }
t() { local n=$1; shift; (cd apps/bff && bun test "$@") > /tmp/$n.log 2>&1; local rc=$?; echo -n "$n rc=$rc "; sum /tmp/$n.log; [ $rc = 0 ] || grep -E "^\(fail\)|error:" /tmp/$n.log | head -30; }
ALL=""; for f in $NEW; do ALL="$ALL ./src/$f.test.ts"; done
echo "== alone"; for f in $NEW; do t alone-$f ./src/$f.test.ts; done
echo "== without redis"; REDIS_TEST_URL= t noredis $ALL
echo "== together shuffled"; for s in 367101 367102 367103 367104 367105 367106; do t together-$s $ALL --randomize --seed=$s; done
echo "== alone shuffled"; for f in $NEW; do for s in 41 42 43 44; do t shuffled-$f-$s ./src/$f.test.ts --randomize --seed=$s; done; done
echo "== each test alone"; for f in $NEW; do python3 tmp367/each.py $f; done
echo "== merged with 365 and 366"
rm -f apps/bff/src/zz-old-app.test.ts
for n in 365 366; do git fetch -q origin refs/pull/$n/head; git diff $BASE FETCH_HEAD -- . ':!docs/tasks/index.md' | git apply && echo applied $n $(git rev-parse FETCH_HEAD); done
(cd apps/bff && ../../node_modules/.bin/tsc --noEmit) && echo tsc ok
node_modules/.bin/biome check apps/bff scripts/lint-deps.mjs scripts/lint-deps.test.ts && echo biome ok
bun run lint:deps && echo lintdeps ok
bun test ./scripts/lint-deps.test.ts 2>&1 | tail -5
t merged-bff src
