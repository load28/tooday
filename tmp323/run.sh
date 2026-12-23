#!/usr/bin/env bash
set -uo pipefail
T=apps/web/src/entities/task
web() { (cd apps/web && timeout ${LIMIT:-600} bunx --no-install vitest run "$@" 2>&1); }
brief() { grep -E 'Tests|FAIL|Error:|❯ src' | sort -u | head -20; }
use() { case $1 in
  main) git fetch -q --depth 1 origin 361ce8bd8b8b388114268d0f96e7267ab0c9c6a7; git checkout -q FETCH_HEAD -- $T ;;
  noact) sed -i 's/ || isActing(change.id)//' $T/server-cache.ts ;;
  norecheck) sed -i 's/^    await recheckOvertaken();$//' $T/server-cache.ts ;;
  others) sed -i 's/matchesAny(task, asked) \&\& !matchesAny(task, others)/matchesAny(task, asked)/' $T/server-cache.ts ;;
  late) python3 - <<'P'
p='apps/web/src/entities/task/server-cache.ts'; s=open(p).read()
x="    const held = heldIn([scope]);\n    return { held, snapshot: await fetchSnapshot(scope) };"; assert x in s
open(p,'w').write(s.replace(x,"    const snapshot = await fetchSnapshot(scope);\n    return { held: heldIn([scope]), snapshot };"))
P
  ;;
  first) sed -i 's/^      overtaken.delete(action);$/      overtaken.delete(action); break;/' $T/server-cache.ts ;;
  last) sed -i 's/\[...acting\].some((action) => action.id === id)/[...acting].at(-1)?.id === id/' $T/server-cache.ts ;;
  create) sed -i 's/if (action.resyncs !== resyncs) {/if (action.resyncs !== resyncs \&\& task.version > 1) {/' $T/server-cache.ts ;;
  prune) sed -i 's/^    await recheckOvertaken();$/    await recheckOvertaken(); prune();/' $T/server-cache.ts ;;
  esac; git diff --stat HEAD -- $T | tail -1; cp tmp323/review.test.ts $T/tmp323.review.test.ts; cp tmp323/probe.test.ts $T/tmp323.probe.test.ts; }
walk() { rm -f /tmp/r?; for i in 1 2 3 4; do OUT=/tmp/r$i FROM=$((i * 10000000 + ${SEED:-0})) BUDGET=$1 web src/entities/task/tmp323.review.test.ts > /tmp/l$i & done; wait; for i in 1 2 3 4; do brief < /tmp/l$i; cat /tmp/r$i; done; }
reset() { git checkout -q HEAD -- $T; }
for step in "$@"; do echo "##### $step"; IFS=: read -r kind a b <<< "$step"; case $kind in
  walk) use $a; walk $b; reset ;;
  trace) use $a; rm -f /tmp/t; OUT=/tmp/t TRACE=$b web src/entities/task/tmp323.review.test.ts | brief; cut -c1-300 /tmp/t; reset ;;
  probe) use $a; rm -f /tmp/p; OUT=/tmp/p web src/entities/task/tmp323.probe.test.ts | brief; cat /tmp/p; reset ;;
  mut) rm -f $T/tmp323*; python3 tmp323/mut.py $a ;;
  hang) rm -f $T/tmp323*; sed -i 's/^    cursor = Math.min(/    cursor ??= Math.min(/' $T/server-cache.ts; git diff --stat; (cd apps/web && bun run test > /tmp/h 2>&1; echo "exit $?"); grep -vE '✓' /tmp/h | tail -25 | cut -c1-300; reset ;;
  mut2) rm -f $T/tmp323*; python3 tmp323/mut2.py ;;
  tests) rm -f $T/tmp323*; cp $T/*.test.ts* /tmp/; use main; rm -f $T/tmp323*; git checkout -q HEAD -- $T/server-cache.test.ts; web $T src/entities/task | brief; reset ;;
esac; done
exit 0
