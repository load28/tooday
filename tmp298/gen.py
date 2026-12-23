HEAD='name: tmp298\non:\n  push:\n    branches: [claude/project-thread-hzdoi3]\nconcurrency:\n  group: tmp298\n  cancel-in-progress: true\npermissions:\n  contents: read\ndefaults:\n  run:\n    shell: bash\njobs:\n'
JOB='  %s:\n    runs-on: ubuntu-latest\n    timeout-minutes: 15\n    env:\n      MAIN: %s\n    steps:\n      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262\n        with:\n          fetch-depth: 0\n      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6\n        with:\n          bun-version-file: package.json\n      - run: bun install --frozen-lockfile\n      - run: |\n%s'
import subprocess
main=subprocess.check_output(['git','rev-parse','origin/main'],text=True).strip()
jobs={}
R='          run() { (cd apps/web && env CMP_MODE=$1 CMP_PART=$2 CMP_PARTS=4 CMP_LIMIT_MS=$3 timeout 600 ./node_modules/.bin/vitest run src/tmp298 --disable-console-intercept > /tmp/o-$1-$2.txt 2>&1); grep -vE "^ +at |QueryCollection|Live Query|Sync transaction|❯" /tmp/o-$1-$2.txt | tail -70 | cut -c1-700 > /tmp/s-$1-$2.txt; }\n'
SET='          bash tmp298/setup.sh\n'+R
SHOW='          for f in /tmp/s-*.txt; do echo "=== $f"; cat $f; done; for f in /tmp/report-*.txt; do echo "=== $f"; cut -c1-500 $f; echo; done\n'
jobs['checks']='''          bun run typecheck 2>&1 | grep -E "error|Tasks:" || true
          (./node_modules/.bin/biome check apps packages scripts 2>&1 | grep -E "×|Found|Checked" -A 25 | tail -60) || true
          bun run lint:deps 2>&1 | tail -5
          (cd apps/web && ./node_modules/.bin/vitest run 2>&1 | grep -E "FAIL|Tests |AssertionError|Error:|❯ src" | head -80) || true
          python3 tmp298/mut.py 0 1
          for f in insights.ts summaries.ts; do git show "$MAIN:apps/web/src/entities/task/$f" > apps/web/src/entities/task/$f; done
          echo "=== 옛 코드"; (cd apps/web && ./node_modules/.bin/vitest run src/entities/task src/features/insights 2>&1 | grep -E "FAIL|Tests " | sort -u | head -80) || true
'''
jobs['short']=SET+'          for i in 0 1 2 3; do run short $i 300000 & done; wait; run one 0 1 & run table 0 1 & wait\n'+SHOW
jobs['long']=SET+'          for i in 0 1 2 3; do run long $i 240000 & done; wait\n'+SHOW
open('.github/workflows/tmp298.yml','w').write(HEAD+''.join(JOB%(n,main,r) for n,r in jobs.items()))
