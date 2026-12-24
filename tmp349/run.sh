set -uo pipefail
BASE=9df8fdc
NEW="app auth-signup auth-session auth-refresh account-protection account-audit task request-input task-sync task-insights"
git show $BASE:apps/bff/src/app.test.ts > /tmp/old.ts
echo "== static"; (cd apps/bff && bunx tsc --noEmit && echo tsc ok); bunx biome check apps/bff/src && bun run lint:deps
cp tmp349/compare.ts scripts/tmp349-compare.ts; bun scripts/tmp349-compare.ts; rm scripts/tmp349-compare.ts
cd apps/bff
sum() { grep -E "^ *[0-9]+ (pass|fail|skip|expect)|^Ran" "$1" | tr '\n' ' '; echo; }
one() { bun test ./src/$1.test.ts --reporter=junit --reporter-outfile=/tmp/$2.xml "${@:3}" > /tmp/$2.log 2>&1; rc=$?; echo -n "$2 rc=$rc "; sum /tmp/$2.log; [ $rc = 0 ] || tail -60 /tmp/$2.log; }
echo "== new alone"; L=""; for f in $NEW; do one $f new-$f; L="$L,/tmp/new-$f.xml"; done
echo "== new full"; bun test src --reporter=junit --reporter-outfile=/tmp/fullnew.xml > /tmp/fullnew.log 2>&1; echo rc=$?; sum /tmp/fullnew.log
echo "== shuffled"; for f in $NEW; do for s in 1 2 3 4 5 6 7 8; do one $f sh-$f-$s --randomize --seed=$s; done; python3 - $f <<'P'
import sys,glob,xml.etree.ElementTree as E
f=sys.argv[1];o={tuple((t.get('classname'),t.get('name')) for t in E.parse(p).getroot().iter('testcase')) for p in glob.glob(f'/tmp/sh-{f}-?.xml')}
print('orders',f,len(o))
P
done
echo "== old"; rm -f $(for f in $NEW; do echo src/$f.test.ts; done) src/app.fixture.ts src/task.fixture.ts; git show $BASE:apps/bff/src/app.test.ts > src/app.test.ts; git diff --stat $BASE -- src
one app old
bun test src --reporter=junit --reporter-outfile=/tmp/fullold.xml > /tmp/fullold.log 2>&1; echo rc=$?; sum /tmp/fullold.log
python3 ../../tmp349/names.py /tmp/old.xml ${L#,}
python3 ../../tmp349/names.py /tmp/fullold.xml /tmp/fullnew.xml
