U=apps/web/src/shared/ui
bun run lint:deps > /tmp/l 2>&1; echo "## 지금 코드 $? $(grep -cE '^\s*error' /tmp/l)"
probe() { mkdir -p $(dirname $2); [ -f $2 ] && cp $2 /tmp/keep || rm -f /tmp/keep; { echo "$3"; [ -f /tmp/keep ] && cat /tmp/keep; } > /tmp/new; cp /tmp/new $2; bun run lint:deps > /tmp/l 2>&1; c=$?; echo "## $1 → 종료 $c $(sed 's/\x1b\[[0-9;]*m//g' /tmp/l | grep -E '^\s*error' | tr '\n' ';' | cut -c1-200)"; if [ -f /tmp/keep ]; then cp /tmp/keep $2; else rm $2; fi; }
probe 'button.tsx motion' $U/button.tsx "import { motion } from 'framer-motion';"
probe 'card.tsx 타입만' $U/card.tsx "import type { HTMLMotionProps } from 'framer-motion';"
probe 'features 동적' apps/web/src/features/projects/probe.ts "export const load = () => import('framer-motion');"
probe '다시 내보내기' $U/index.ts "export { motion } from 'framer-motion';"
probe '하위 경로 client' apps/web/src/routes/_app/probe.ts "export * from 'framer-motion/client';"
probe '하위 경로 m' apps/web/src/entities/task/probe.ts "export * from 'framer-motion/m';"
probe 'src 바로 아래' apps/web/src/probe.ts "export * from 'framer-motion';"
probe '이름이 비슷한 파일' $U/press-button-extra.tsx "export * from 'framer-motion';"
probe '테스트 파일(보지 않음)' $U/probe.test.ts "export * from 'framer-motion';"
git status --short
