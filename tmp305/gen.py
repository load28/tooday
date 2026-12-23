import sys
B='claude/project-thread-p5z6yk'
s=f'name: tmp305\non:\n  push:\n    branches: [{B}]\npermissions:\n  contents: read\ndefaults:\n  run:\n    shell: bash\njobs:\n'
for i,a in enumerate(sys.argv[1:]):
    env,_,cmd=a.rpartition('|')
    s+=f"  j{i}:\n    name: {cmd}\n    runs-on: ubuntu-latest\n    timeout-minutes: 15\n    steps:\n      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262\n      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6\n        with:\n          bun-version-file: package.json\n      - run: bun install --frozen-lockfile\n      - run: {env} bash tmp305/run.sh {cmd}\n"
open('.github/workflows/tmp305.yml','w').write(s)
