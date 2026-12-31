#!/usr/bin/env bash
set -o pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
S=apps/web/src/features/tasks/task-detail-screen.tsx
variant() { case $1 in main) git show origin/main:$S > $S;; reset) python3 -c "p='$S';s=open(p).read();a='useEffectEvent(commitTitle)';assert a in s;open(p,'w').write(s.replace(a,'useEffectEvent(() => { commitTitle(); renameTask.reset(); })'))";; esac; }
case $1 in
strict) cd apps/web; sed "s#^const t = getDict#configure({ reactStrictMode: true });\nconst t = getDict#; s#import { act, cleanup,#import { act, cleanup, configure,#" src/features/tasks/task-detail-screen.test.tsx > src/features/tasks/strict.test.tsx; grep -c 'configure' src/features/tasks/strict.test.tsx; vitest run src/features/tasks/strict.test.tsx 2>&1 | grep -E 'Tests|FAIL|rror:' | head -30;;
check) variant $2; (biome check apps packages scripts 2>&1 | grep -vE '^$' | tail -3); bun run typecheck 2>&1 | grep -E 'error|Tasks:'; bun run lint:deps 2>&1 | tail -2; (cd apps/web; vitest run 2>&1 | grep -E 'Tests|FAIL|Unhandled' | head -60);;
probe) variant $2; export VARIANT=$2; cp tmp398/probe.test.tsx apps/web/src/features/tasks/; (cd apps/web; vitest run src/features/tasks/probe.test.tsx 2>&1 | grep -E 'M\||rror|Tests|FAIL' | head -80);;
main) git show origin/main:$S > $S; (cd apps/web; vitest run src/features/tasks/task-detail-screen.test.tsx 2>&1 | grep -E 'Tests|FAIL' | sort -u | head -40);;
mut) python3 tmp398/mut.py $2;;
chrome) variant $2; case $3 in A) set -- $1 $2 'back|ime|plain|mouse|other|del$';; B) set -- $1 $2 'down|reload|leaveapp|instant|gone';; esac; (cd apps/web; NODE_ENV=production bun run build >/dev/null 2>&1); VARIANT=$2 bun test ./tmp398/title.test.ts ${3:+-t "$3"} 2>&1 | grep -E 'M\||rror|pass|fail' | head -60;;
fuzz) git show origin/main:$S > apps/web/src/features/tasks/main.tsx; cp tmp398/fuzz.test.tsx apps/web/src/features/tasks/; cd apps/web; env SEED=$2 N=$3 $4 vitest run src/features/tasks/fuzz.test.tsx 2>&1 | grep -E 'M\||rror|Tests' | head -40;;
esac
exit 0
