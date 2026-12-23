HEAD='name: tmp298\non:\n  push:\n    branches: [claude/project-thread-hzdoi3]\npermissions:\n  contents: read\ndefaults:\n  run:\n    shell: bash\njobs:\n'
JOB='  %s:\n    runs-on: ubuntu-latest\n    timeout-minutes: 45\n    env:\n      MAIN: %s\n    steps:\n      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262\n        with:\n          fetch-depth: 0\n      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6\n        with:\n          bun-version-file: package.json\n      - run: bun install --frozen-lockfile\n      - run: |\n%s'
import subprocess
main=subprocess.check_output(['git','rev-parse','origin/main'],text=True).strip()
jobs={}
V='          cd apps/web && %s ./node_modules/.bin/vitest run src/tmp298 --disable-console-intercept 2>&1 | tail -150\n'
SET='          bash tmp298/setup.sh\n'
T='          cd apps/web && (%s timeout 900 ./node_modules/.bin/vitest run src/tmp298 --disable-console-intercept > /tmp/o.txt 2> /tmp/e.txt || true); grep -vE "^ +at |QueryCollection|Live Query|Sync transaction|❯" /tmp/o.txt | tail -90 | cut -c1-600; cat /tmp/report.txt | cut -c1-600; tail -3 /tmp/e.txt | cut -c1-600\n'
jobs['checks']='''          bun run typecheck 2>&1 | grep -E "error|Tasks:" || true
          ./node_modules/.bin/biome check apps packages scripts 2>&1 | tail -60
          bun run lint:deps 2>&1 | tail -5
          (cd apps/web && ./node_modules/.bin/vitest run 2>&1 | grep -E "FAIL|Tests |AssertionError|Error:|❯ src" | head -80)
'''
jobs['table']=SET+T%'CMP_MODE=table'
jobs['one']=SET+T%'CMP_MODE=one'
jobs['oldcode']='''          for f in insights.ts summaries.ts; do git show "$MAIN:apps/web/src/entities/task/$f" > apps/web/src/entities/task/$f; done
          (cd apps/web && ./node_modules/.bin/vitest run src/entities/task src/features/insights 2>&1 | grep -E "FAIL|Tests " | sort -u | head -80)
'''
for i in range(3): jobs[f'mut{i}']=f'          python3 tmp298/mut.py {i} 3\n'
for i in range(4): jobs[f'short{i}']=SET+T%f'CMP_TRACE=1 CMP_MODE=short CMP_PART={i} CMP_PARTS=4 CMP_LIMIT_MS=800000'
for i in range(4): jobs[f'long{i}']=SET+T%f'CMP_TRACE=1 CMP_MODE=long CMP_PART={i} CMP_LIMIT_MS=420000'
open('.github/workflows/tmp298.yml','w').write(HEAD+''.join(JOB%(n,main,r) for n,r in jobs.items()))
