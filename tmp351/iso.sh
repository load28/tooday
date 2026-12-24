t() { bun test ./scripts/lint-deps.test.ts 2>&1 | grep -v "(pass)" | tail -$1; echo "exit ${PIPESTATUS[0]}"; }
set +e
time t 5
ls -d /tmp/lint-deps-*; git status --short
echo "--- GIT_DIR"
before=$(git rev-parse HEAD); (export GIT_DIR=$PWD/.git GIT_WORK_TREE=$PWD GIT_INDEX_FILE=$PWD/.git/index; t 4); test "$before" = "$(git rev-parse HEAD)" && echo same-head
echo "--- slow node 6s"
mkdir -p /tmp/slow; printf '#!/bin/sh\nsleep 6\nexec %s "$@"\n' "$(command -v node)" > /tmp/slow/node; chmod +x /tmp/slow/node
(PATH=/tmp/slow:$PATH; t 4)
echo "--- with typecheck and lint:deps"
bun run typecheck > /tmp/tc 2>&1 & bun run lint:deps >/tmp/ld 2>&1 & t 4; wait; tail -4 /tmp/tc; tail -3 /tmp/ld
echo "--- git missing"
mkdir -p /tmp/nogit; ln -sf "$(command -v node)" /tmp/nogit/node; ln -sf "$(command -v bun)" /tmp/nogit/bun
bun=$(command -v bun); PATH=/tmp/nogit $bun test ./scripts/lint-deps.test.ts > /tmp/out 2>&1; echo "exit $?"; tail -12 /tmp/out; ls -d /tmp/lint-deps-*
echo "--- typescript missing"
for d in node_modules/.bun/typescript@*; do mv "$d" "$d.off"; done
bun run lint:deps; echo "lint exit $?"
t 4
