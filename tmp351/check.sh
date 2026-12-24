set -x
bunx biome check . || true
bunx tsc --noEmit -p scripts || true
bun test ./scripts/ci/pr-check-steps.test.ts 2>&1 | tail -5
time bun run lint:deps; echo "lint exit $?"
time bun test ./scripts/lint-deps.test.ts; echo "test exit $?"
ls -d /tmp/lint-deps-*; git status --short
echo "--- GIT_DIR"
before=$(git rev-parse HEAD); GIT_DIR=$PWD/.git GIT_WORK_TREE=$PWD bun test ./scripts/lint-deps.test.ts 2>&1 | tail -4; test "$before" = "$(git rev-parse HEAD)" && echo same-head
echo "--- cpu loaded x8"
for i in $(seq 16); do (while :; do :; done) & done
for i in $(seq 8); do bun test ./scripts/lint-deps.test.ts 2>&1 | tail -4 | tr '\n' ' '; echo; done
kill $(jobs -p)
echo "--- slow node 3s"
mkdir -p /tmp/slow; printf '#!/bin/sh\nsleep 6\nexec %s "$@"\n' "$(command -v node)" > /tmp/slow/node; chmod +x /tmp/slow/node
PATH=/tmp/slow:$PATH bun test ./scripts/lint-deps.test.ts 2>&1 | tail -4
echo "--- parallel with typecheck, lint"
bun run typecheck > /tmp/tc 2>&1 & bun run lint:deps >/tmp/ld 2>&1 & bun test ./scripts/lint-deps.test.ts 2>&1 | tail -4; wait; tail -5 /tmp/tc; tail -3 /tmp/ld
echo "--- git missing"
mkdir -p /tmp/nogit; ln -sf "$(command -v node)" /tmp/nogit/node; ln -sf "$(command -v bun)" /tmp/nogit/bun
PATH=/tmp/nogit bun test ./scripts/lint-deps.test.ts 2>&1 | tail -12; echo "exit ${PIPESTATUS[0]}"
echo "--- typescript missing"
find node_modules/.bun -maxdepth 1 -name 'typescript@*'; for d in node_modules/.bun/typescript@*; do mv "$d" "${d}.off"; done
bun run lint:deps; echo "lint exit $?"
bun test ./scripts/lint-deps.test.ts 2>&1 | tail -4
