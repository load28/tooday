set -uo pipefail
B=$PWD/node_modules/.bin
echo '<<<BEGIN'
case $1 in
static) $B/biome check --write --diagnostic-level=error apps packages scripts 2>&1 | tail -30; git diff; bun run typecheck 2>&1 | grep -E 'error|Tasks:|Failed'; bun run lint:deps 2>&1 | tail -5 ;;
web) cd apps/web && NO_COLOR=1 node_modules/.bin/vitest run 2>&1 | grep -E 'Tests|Test Files|FAIL|Error:' | sort | uniq | head -60 ;;
mut) python3 tmp378/mut.py ;;
main) cat tmp378/today.main.txt > apps/web/src/features/today/today-screen.tsx; cat tmp378/insights.main.txt > apps/web/src/features/insights/insights-screen.tsx; cd apps/web && NO_COLOR=1 node_modules/.bin/vitest run src/features/today src/features/insights --reporter=verbose 2>&1 | grep -E 'today-screen|insights-screen.test|Tests' | sort | uniq | head -80 ;;
esac
echo '<<<END'
