export NO_COLOR=1
case "$1" in
check) (cd apps/web; node_modules/.bin/vitest run src/shared/submit-once.test.ts src/app/task-screens-lost-answer.test.tsx --reporter=verbose 2>&1 | tail -110)
  bun run check 2>&1 | grep -v noTemplate | tail -30; bun run --filter @tooday/web typecheck 2>&1 | tail -30;;
*) python3 tmp277/mutations.py "$1";;
esac
