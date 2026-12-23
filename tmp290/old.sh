. tmp290/lib.sh
git checkout -q "$C1"
ls apps/web/$T/aggregates.ts 2>/dev/null && exit 1
git log -1 --oneline
cd apps/web && NO_COLOR=1 bun run test --reporter=verbose > /tmp/old.log 2>&1; code=$?
grep -a 'T290' /tmp/old.log; tail -8 /tmp/old.log; exit $code
