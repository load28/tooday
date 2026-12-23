set -uo pipefail
T=apps/web/src/entities/task
BASE_SHA=2fc513525d1991b327f9c0ee2f26977e6eecb971
prepare() { git show "$BASE_SHA:$T/server-cache.ts" > $T/server-cache-old.ts; cp tmp307/rv.test.ts $T/rv.test.ts; cp tmp307/timer.test.ts $T/rvtimer.test.ts; }
one() { (cd apps/web && NO_COLOR=1 bun run test src/entities/task/$1 --disable-console-intercept --dangerouslyIgnoreUnhandledErrors 2>&1); }
