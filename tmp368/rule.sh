U=apps/web/src/shared/ui
bun run lint:deps > /tmp/l 2>&1; echo "## 지금 코드 종료 $?"
p() { [ -f "$2" ] && cp "$2" /tmp/keep || rm -f /tmp/keep; mkdir -p $(dirname $2); { echo "$3"; [ -f /tmp/keep ] && cat /tmp/keep; true; } > /tmp/new; cp /tmp/new $2; bun run lint:deps > /tmp/l 2>&1; c=$?; echo "## $1 → 종료 $c $(sed 's/\x1b\[[0-9;]*m//g' /tmp/l | grep -oE 'error [a-z-]+' | sort | uniq -c | tr '\n' ';')"; [ -f /tmp/keep ] && cp /tmp/keep $2 || rm $2; }
p 'row.tsx motion' $U/row.tsx "import { motion } from 'framer-motion'; export const x = motion;"
p 'require' $U/probe.ts "export const x = require('framer-motion');"
p 'export type' apps/web/src/features/today/probe.ts "export type { HTMLMotionProps } from 'framer-motion';"
p 'dom-mini 하위 경로' apps/web/src/features/today/probe.ts "export * from 'framer-motion/dom/mini';"
p 'motion-dom 바로' apps/web/src/features/today/probe.ts "export * from 'motion-dom';"
p '없는 하위 경로' apps/web/src/features/today/probe.ts "export * from 'framer-motion/nothing';"
p 'styles 폴더' apps/web/src/styles/probe.ts "export * from 'framer-motion';"
p '다른 폴더의 press-button.tsx' apps/web/src/features/today/press-button.tsx "export * from 'framer-motion';"
p '허용: features가 PressButton을 씀' apps/web/src/features/today/probe.ts "export { PressButton } from '@/shared/ui/press-button';"
cp .dependency-cruiser.cjs /tmp/dc; python3 - <<'P'
s=open('.dependency-cruiser.cjs').read();i=s.index("    {\n      name: 'web-framer-motion-only");j=s.index("    {\n      name: 'no-circular");open('.dependency-cruiser.cjs','w').write(s[:i]+s[j:])
P
p '규칙을 뺀 뒤 row.tsx motion' $U/row.tsx "import { motion } from 'framer-motion'; export const x = motion;"; cp /tmp/dc .dependency-cruiser.cjs
git fetch -q --depth=1 origin claude/t351-dependency-rule-tests-e95a42; git checkout -q FETCH_HEAD -- scripts; cp .dependency-cruiser.cjs /tmp/dc2
bun test scripts/lint-deps.test.ts 2>&1 | grep -E 'fail|pass|Received|^\+|^-' | head -20; git checkout -q HEAD -- scripts; git status --short | head
