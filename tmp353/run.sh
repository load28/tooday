set -uo pipefail
case $1 in
old) git fetch -q --depth=1 origin main:refs/remotes/origin/main; rm apps/web/src/app/bff-fetch.test.ts apps/web/src/app/ssr-headers.test.ts; git checkout -q origin/main -- apps/web/src/app/refresh-session.test.ts apps/web/src/app/trpc.test.ts; python3 tmp353/mut.py $2 $3;;
mut) python3 tmp353/mut.py $2 $3;;
chk) bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check apps/web/src 2>&1 | tail -60; bun run lint:deps 2>&1 | tail -5; (cd apps/web; NO_COLOR=1 bun run test 2>&1 | tail -30);;
rep) cd apps/web; f="src/app/bff-fetch.test.ts src/app/ssr-headers.test.ts src/app/refresh-session.test.ts src/app/trpc.test.ts"; bad=0
  for s in $(seq 60); do NO_COLOR=1 bun run test $f --sequence.shuffle --sequence.seed=$s > /tmp/o 2>&1 || { bad=$((bad+1)); grep -E 'FAIL|Error' /tmp/o | head; }; done; echo "## 섞어 60번 실패 $bad"; grep Tests /tmp/o
  for i in $(seq $(($(nproc)*3))); do (while :; do :; done) & done; bad=0
  for s in $(seq 101 120); do NO_COLOR=1 bun run test $f --sequence.shuffle --sequence.seed=$s > /tmp/o 2>&1 || { bad=$((bad+1)); grep -E 'FAIL|Error' /tmp/o | head; }; done; echo "## CPU를 채우고 20번 실패 $bad"; kill $(jobs -p);;
esac
exit 0
