C=.dependency-cruiser.cjs; cp $C /tmp/c0
t() { bun test scripts/lint-deps.test.ts > /tmp/t 2>&1; a=$?; bun run lint:deps > /tmp/l 2>&1; b=$?; echo "## $1: 표 테스트 $([ $a = 0 ] && echo 통과 || echo 실패) $(grep -cE '^\(fail\)' /tmp/t)개, lint:deps 종료 $b"; cp /tmp/c0 $C; }
m() { python3 - "$2" "$3" <<'P'
import sys
s=open('.dependency-cruiser.cjs').read();i=s.index("name: 'web-framer-motion-only");j=s.index("name: 'no-circular");b=s[i:j];assert sys.argv[1] in b
open('.dependency-cruiser.cjs','w').write(s[:i]+b.replace(sys.argv[1],sys.argv[2])+s[j:])
P
t "$1"; }
t '지금 코드'
m '예외를 뺌' ", pathNot: ['^apps/web/src/shared/ui/press-button\\\\.tsx\$']" ""
m '예외를 shared/ui 전체로' 'press-button\\.tsx$' ''
m '예외를 이름만으로' '^apps/web/src/shared/ui/press-button\\.tsx$' 'press-button'
m 'features만 막음' "from: { path: '^apps/web/src/'" "from: { path: '^apps/web/src/features/'"
m 'src 바로 아래를 안 막음' "from: { path: '^apps/web/src/'" "from: { path: '^apps/web/src/[^/]+/'"
m '하위 경로를 안 막음' "framer-motion(/|\$)" "framer-motion\$"
m 'severity warn' "severity: 'error'" "severity: 'warn'"
