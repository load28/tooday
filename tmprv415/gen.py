src=open('.github/workflows/test.yml').read()
import re
svc=src[src.index('    services:'):]
svc=svc[:svc.index('    steps:')]
co=re.search(r'actions/checkout@\w+',src)[0];bu=re.search(r'oven-sh/setup-bun@\w+',src)[0]
out="name: tmprv415\non:\n  push:\n    branches: [claude/project-thread-e9d0h0]\npermissions:\n  contents: read\ndefaults:\n  run:\n    shell: bash\njobs:\n"
MAIN="git worktree add -q /tmp/main 569a568 && (cd /tmp/main && bun install --frozen-lockfile | tail -1)"
for j,c in (('same',[MAIN,"cp tmprv415/same.test.ts apps/bff/src/same415.test.ts && cd apps/bff && NO_COLOR=1 bun test src/same415.test.ts 2>&1 | cut -c1-600"]),('kind',[MAIN,'bash tmprv415/kind.sh']),('mut',['python3 tmprv415/mut.py'])):
    out+=f"  {j}:\n    runs-on: ubuntu-latest\n    timeout-minutes: 40\n{svc}    steps:\n      - uses: {co}\n        with:\n          fetch-depth: 0\n      - uses: {bu}\n        with:\n          bun-version-file: package.json\n      - run: bun install --frozen-lockfile\n"
    for x in c: out+=f"      - run: |\n          {x}\n"
open('.github/workflows/tmprv415.yml','w').write(out)
