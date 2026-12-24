import re,sys
s='name: tmp316\non:\n  push:\n    branches: [claude/project-thread-80626k]\npermissions:\n  contents: read\ndefaults:\n  run:\n    shell: bash\nenv:\n  BASE: 7fc2fa0\njobs:\n'
for a in sys.argv[1:]:
    s+='  '+re.sub(r'[^A-Za-z0-9]','_',a)+":\n    runs-on: ubuntu-latest\n    timeout-minutes: 28\n    steps:\n      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262\n        with:\n          fetch-depth: 0\n      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6\n        with:\n          bun-version-file: package.json\n      - run: bun install --frozen-lockfile\n      - run: bash tmp316/run.sh "+a+"\n"
open('.github/workflows/tmp316.yml','w').write(s)
