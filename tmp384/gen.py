import re,sys
B='claude/project-thread-rokqio'
HEAD=f'name: tmp384\non:\n  push:\n    branches: [{B}]\npermissions:\n  contents: read\ndefaults:\n  run:\n    shell: bash\njobs:\n'
DB='    services:\n      postgres:\n        image: postgres:16@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a\n        env:\n          POSTGRES_USER: postgres\n          POSTGRES_PASSWORD: postgres\n          POSTGRES_DB: tooday_test\n        ports:\n          - 5432:5432\n        options: >-\n          --health-cmd "pg_isready -U postgres -d tooday_test"\n          --health-interval 5s\n          --health-timeout 5s\n          --health-retries 10\n      redis:\n        image: redis:7@sha256:6b645a37f49b0546582468706b32e71a8b7fbb5ba4583d0f9e27a8004716b738\n        ports:\n          - 6379:6379\n    env:\n      PG_TEST_URL: postgres://postgres:postgres@localhost:5432/tooday_test\n      REDIS_TEST_URL: redis://localhost:6379\n'
def job(a):
    kind,n=a.split(':',1)
    if kind.startswith('macos'): return '  '+re.sub(r'[^A-Za-z0-9_-]','_',kind+n)+':\n    runs-on: '+kind+'\n    timeout-minutes: 8\n    steps:\n      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262\n      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6\n        with:\n          bun-version-file: package.json\n      - run: sudo safaridriver --enable\n      - run: bash tmp384/run.sh '+n+'\n'
    s='  '+re.sub(r'[^A-Za-z0-9_-]','_',n.replace('/','of'))[:80]+':\n    runs-on: ubuntu-latest\n    timeout-minutes: 18\n'
    if kind=='db': s+=DB
    s+='    steps:\n      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262\n'
    if kind!='raw': s+='      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6\n        with:\n          bun-version-file: package.json\n      - run: bun install --frozen-lockfile\n'
    return s+f'      - run: bash tmp384/run.sh {n}\n'
open('.github/workflows/tmp384.yml','w').write(HEAD+''.join(map(job,sys.argv[1:])))
