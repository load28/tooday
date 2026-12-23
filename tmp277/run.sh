export NO_COLOR=1
case "$1" in
check) cd apps/web; node_modules/.bin/vitest run --reporter=verbose src/app/task-screens-lost-answer.test.tsx src/shared/submit-once.test.ts 2>&1 | grep -E "닫았다|×|Tests|Error";;
static) bun run check 2>&1 | grep -v noTemplate | tail -12; bun run --filter @tooday/web typecheck 2>&1 | tail -20;;
mut) python3 tmp277/mutations.py;;
esac
