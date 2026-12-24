import re,sys
out='name: tmp340\non:\n  push:\n    branches: [claude/project-thread-ep8q51]\npermissions:\n  contents: read\ndefaults:\n  run:\n    shell: bash\njobs:\n'
for a in sys.argv[1:]:
    out+='  j_'+re.sub(r'\W','_',a)+':\n    runs-on: ubuntu-latest\n    timeout-minutes: 15\n    steps:\n      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262\n      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6\n        with:\n          bun-version-file: package.json\n      - run: bun install --frozen-lockfile\n      - run: bash tmp340/run.sh '+a+'\n'
open('.github/workflows/tmp340.yml','w').write(out)
