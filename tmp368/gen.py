import re,sys
t=open('.github/workflows/test.yml').read()
svc=t[t.index('    services: &backends'):t.index('    env:\n      # 통합')].replace(' &backends','')
out='name: tmp368\non:\n  push:\n    branches: [claude/project-thread-6e8d9w]\npermissions:\n  contents: read\njobs:\n'
for i,a in enumerate(sys.argv[1:]):
    db=a.startswith(('screens','chrome'))
    out+=f'  j{i}_{re.sub("[^a-z0-9]+","_",a)}:\n    runs-on: ubuntu-latest\n    timeout-minutes: 18\n'
    if db: out+=svc+'    env:\n      PG_TEST_URL: postgres://postgres:postgres@localhost:5432/tooday_test\n      REDIS_TEST_URL: redis://localhost:6379\n'
    out+='    steps:\n      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262\n      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6\n        with:\n          bun-version-file: package.json\n      - run: bun install --frozen-lockfile\n      - run: bash tmp368/run.sh '+a+'\n'
open('.github/workflows/tmp368.yml','w').write(out)
