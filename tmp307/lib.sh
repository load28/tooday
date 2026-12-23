set -uo pipefail
T=apps/web/src/entities/task
BASE_SHA=6ae8b8d2ecbf9022f30220e3125c1fd08849e059
prepare() { git show "$BASE_SHA:$T/server-cache.ts" > $T/server-cache-old.ts; cp tmp307/rv.test.ts $T/rv.test.ts; cp tmp307/timer.test.ts $T/rvtimer.test.ts; }
one() { (cd apps/web && NO_COLOR=1 bun run test src/entities/task/$1 --disable-console-intercept --dangerouslyIgnoreUnhandledErrors 2>&1); }
