#!/usr/bin/env bash
set -o pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
S=apps/web/src/features/tasks/task-detail-screen.tsx
[ "$2" = main ] && git show 24e4812:$S > $S
[ "$2" = layout ] && sed -i 's/import { useEffect, /import { useLayoutEffect, /; s/  useEffect(() => ()/  useLayoutEffect(() => ()/' $S
case $1 in
probe) echo "M| 변형 $2"; cp tmp417/probe417.test.tsx apps/web/src/features/tasks/; (cd apps/web; vitest run src/features/tasks/probe417.test.tsx 2>&1 | grep -E 'M\||rror|Tests|FAIL' | head -80);;
mut) python3 tmp417/mut.py;;
chrome) (cd apps/web; NODE_ENV=production bun run build >/dev/null 2>&1); VARIANT=$2 bun test ./tmp417/title.test.ts 2>&1 | grep -E 'M\||rror|pass|fail' | head -80;;
esac
exit 0
