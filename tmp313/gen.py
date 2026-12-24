import re,sys
HEAD='name: tmp313\non:\n  push:\n    branches: [claude/project-thread-ahrm9w]\npermissions:\n  contents: read\ndefaults:\n  run:\n    shell: bash\njobs:\n'
s=HEAD
for a in sys.argv[1:]:
    s+='  j'+re.sub(r'[^A-Za-z0-9]','_',a)+':\n    runs-on: ubuntu-latest\n    timeout-minutes: 20\n    steps:\n      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262\n      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6\n        with:\n          bun-version-file: package.json\n      - run: bun install --frozen-lockfile\n      - run: bash tmp313/run.sh '+a+'\n'
open('.github/workflows/tmp313.yml','w').write(s)
