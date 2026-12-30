set -uo pipefail
export NO_COLOR=1; F=apps/web/src/features
bun install --frozen-lockfile 2>&1 | tail -1
case $1 in
lab*) cp tmp378r/today.main.txt $F/today/today-old.tsx; cp tmp378r/insights.main.txt $F/insights/insights-old.tsx; cp tmp378r/lab.tsx.txt $F/lab.test.tsx
 cd apps/web; P='오늘'; [ $1 = lab_insights ] && P='인사이트'; node_modules/.bin/vitest run src/features/lab.test.tsx -t "$P" 2>&1 | grep -E '##|Tests|Error|FAIL' | cut -c1-6000 | head -30 ;;
mut) python3 tmp378r/mut.py $2 3 ;;
e2e) [ $2 = main ] && { cp tmp378r/today.main.txt $F/today/today-screen.tsx; cp tmp378r/insights.main.txt $F/insights/insights-screen.tsx; }
 (cd apps/web; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); google-chrome --version; timeout -k 5 200 bun tmp378r/e2e.ts $2 $3 > /tmp/e 2>&1; echo "## 끝 $?"; tail -60 /tmp/e; pkill -f output/server; pkill -f src/index.ts ;;
esac
exit 0
