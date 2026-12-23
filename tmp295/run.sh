#!/usr/bin/env bash
set -uo pipefail
names() { grep -E "^\((pass|fail|skip|todo)\)" "$1" | sed -E 's/ \[[0-9.]+m?s\]$//' | sort; }
case $1 in
main) git checkout ba7861a7 -- apps/bff/src; python3 tmp295/mut.py main ;;
new) python3 tmp295/mut.py new ;;
full)
  bun run typecheck 2>&1 | tail -8; node_modules/.bin/biome check apps packages scripts 2>&1 | tail -30; bun run lint:deps 2>&1 | tail -5
  scripts/ci/bff-test-no-skip.sh > /tmp/new.log 2>&1; tail -1 /tmp/new.log; names /tmp/new.log > /tmp/b
  python3 - <<'P'
p='apps/bff/src/platform/testing.ts'; s=open(p).read()
s="import { appendFileSync } from 'node:fs';\n"+s
a="export function recordingLogger() {\n"; assert a in s
s=s.replace(a,a+"  const site = (new Error().stack ?? '').split('\\n').slice(2, 4).map((l) => l.replace(/.*src\\//, '').replace(/:\\d+\\)?$/, '')).join(' < ');\n")
b="void lines.push({ level, message, fields });"; assert b in s
s=s.replace(b,"{\n    appendFileSync('/tmp/lines', `${site} | ${level} ${message}\\n`);\n    lines.push({ level, message, fields });\n  };")
open(p,'w').write(s)
P
  scripts/ci/bff-test-no-skip.sh > /tmp/site.log 2>&1; tail -1 /tmp/site.log
  echo '--- 자리마다 적힌 줄'; sort /tmp/lines | uniq -c
  git checkout ba7861a7 -- apps/bff/src; scripts/ci/bff-test-no-skip.sh > /tmp/main.log 2>&1; tail -1 /tmp/main.log; names /tmp/main.log > /tmp/a
  wc -l /tmp/a /tmp/b; diff /tmp/a /tmp/b && echo '이름과 결과가 같다' ;;
esac
exit 0
