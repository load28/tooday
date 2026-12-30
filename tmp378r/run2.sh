set -uo pipefail
export NO_COLOR=1; F=apps/web/src/features; R=apps/web/src/entities/task/row-actions.ts
bun install --frozen-lockfile 2>&1 | tail -1
if [ $1 = renders ]; then
 cp tmp378r/today.main.txt $F/today/today-old.tsx; cp tmp378r/insights.main.txt $F/insights/insights-old.tsx; cp tmp378r/lab.tsx.txt $F/lab.test.tsx
 python3 - <<'P'
p='apps/web/src/entities/task/row-actions.ts';s=open(p).read();a='const running = useSelector(runs);';assert a in s
open(p,'w').write(s.replace(a,'const running = runs.get();'))
P
 cd apps/web; node_modules/.bin/vitest run src/features/lab.test.tsx -t 오늘 2>&1 | grep -E '##|Tests' | cut -c1-900; exit 0
fi
python3 - <<'P'
p='apps/web/src/features/today/today-screen.test.tsx';s=open(p).read();a="    {\n      name: '모두 성공하면 알리지 않는다',";assert a in s
s=s.replace(a,"""    {
      name: '다른 저장이 도는 중에 새로 눌러도 앞의 알림을 내린다',
      steps: ['press A', 'press B', 'fail A', 'press A', 'succeed B', 'succeed A'],
      shown: { A: true, B: true, alerted: false },
    },
"""+a);open(p,'w').write(s)
P
t() { echo "## $1"; (cd apps/web; node_modules/.bin/vitest run src/features/today/today-screen.test.tsx 2>&1 | grep -E 'Tests| FAIL ' | sort -u | sed 's/^/## /'); }
t "PR 그대로"; python3 - <<'P'
p='apps/web/src/entities/task/row-actions.ts';s=open(p).read();a='      dismissFailure();\n';assert a in s
open(p,'w').write(s.replace(a,'      if (runs.get().size === 0) dismissFailure();\n'))
P
t "변이: 도는 것이 있으면 안 내림"
exit 0
