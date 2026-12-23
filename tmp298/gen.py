HEAD='name: tmp298\non:\n  push:\n    branches: [claude/project-thread-hzdoi3]\npermissions:\n  contents: read\ndefaults:\n  run:\n    shell: bash\njobs:\n'
JOB='  %s:\n    runs-on: ubuntu-latest\n    timeout-minutes: 45\n    env:\n      MAIN: %s\n    steps:\n      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262\n        with:\n          fetch-depth: 0\n      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6\n        with:\n          bun-version-file: package.json\n      - run: bun install --frozen-lockfile\n      - run: |\n%s'
import subprocess
main=subprocess.check_output(['git','rev-parse','origin/main'],text=True).strip()
jobs={}
V='          cd apps/web && %s ./node_modules/.bin/vitest run src/tmp298 --disable-console-intercept 2>&1 | tail -150\n'
SET='          bash tmp298/setup.sh\n'
jobs['checks']='''          bun run typecheck 2>&1 | grep -E "error|Tasks:" || true
          ./node_modules/.bin/biome check apps packages scripts 2>&1 | tail -60
          bun run lint:deps 2>&1 | tail -5
          (cd apps/web && ./node_modules/.bin/vitest run 2>&1 | grep -E "FAIL|Tests |AssertionError|Error:|❯ src" | head -80)
'''
jobs['oldcode']='''          for f in insights.ts summaries.ts; do git show "$MAIN:apps/web/src/entities/task/$f" > apps/web/src/entities/task/$f; done
          (cd apps/web && ./node_modules/.bin/vitest run src/entities/task src/features/insights 2>&1 | grep -E "FAIL|Tests " | sort -u | head -80)
'''
jobs['querycore']='''          D=$(find node_modules -path "*query-core@5.108.4*/build/modern" -maxdepth 8 -type d | head -1); echo $D
          ls $D | head -40; grep -n "cancel = \|onCancel\|continueRetry\|canStart\|pause" -A 8 $D/retryer.js | head -150; grep -n "fetch(" -A 60 $D/query.js | head -260
'''
jobs['table']=SET+V%'CMP_MODE=table'
for i in range(3): jobs[f'mut{i}']=f'          python3 tmp298/mut.py {i} 3\n'
for i in range(4): jobs[f'short{i}']=SET+V%f'CMP_MODE=short CMP_PART={i} CMP_PARTS=4 CMP_LIMIT_MS=1500000'
for i in range(4): jobs[f'long{i}']=SET+V%f'CMP_MODE=long CMP_PART={i} CMP_LIMIT_MS=600000'
open('.github/workflows/tmp298.yml','w').write(HEAD+''.join(JOB%(n,main,r) for n,r in jobs.items()))
