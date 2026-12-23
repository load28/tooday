#!/usr/bin/env bash
set -uo pipefail
T=apps/web/src/entities/task
web() { (cd apps/web && timeout 300 bunx --no-install vitest run "$@" 2>&1) | sed 's/\x1b\[[0-9;]*m//g' | grep -E 'Tests |FAIL|Test Files' | sort -u | cut -c1-260; }
swap() { python3 - "$@" <<'P'
import sys
p,a,b=sys.argv[1:]; s=open(p).read(); assert s.count(a)==1; open(p,'w').write(s.replace(a,b))
P
}
echo "== 그대로"; web
echo "== 첫 범위 하나만 다시"; swap $T/held-scopes.ts 'if (entry.pending) entry.outdated = true;' 'if (entry.pending) { entry.outdated = true; break; }'; git diff --stat | tail -1; web src/entities/task; git checkout -q -- $T
echo "== 다시 맞추기가 받는 중인 답을 기다림"; swap $T/held-scopes.ts '    loaded: (): TaskScope[] =>' '    held: (): TaskScope[] => [...held.values()].map(({ scope }) => scope),
    loaded: (): TaskScope[] =>'; swap $T/server-cache.ts 'const unasked = () => scopes.loaded()' 'const unasked = () => scopes.held()'; git diff --stat | tail -1; web src/entities/task; git checkout -q -- $T
exit 0
