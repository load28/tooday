import re
B='claude/project-thread-43kdpg'
src=open('.github/workflows/test.yml').read()
img=lambda n: re.search(rf'image: ({n}:\d+@sha256:\w+)',src).group(1)
jobs=['check','test','compare']+[f'mut T400 {i}/5' for i in range(5)]+['mut main 0/2','mut main 1/2','mut two 0/2','mut two 1/2']
o=f'name: tmp400\non:\n  push:\n    branches: [{B}]\npermissions:\n  contents: read\ndefaults:\n  run:\n    shell: bash\njobs:\n'
for j in jobs:
    o+='  '+re.sub(r'\W','_',j)+f''':
    runs-on: ubuntu-latest
    timeout-minutes: 15
    services:
      postgres:
        image: {img('postgres')}
        env:
          POSTGRES_USER: postgres
          POSTGRES_PASSWORD: postgres
          POSTGRES_DB: tooday_test
        ports:
          - 5432:5432
        options: >-
          --health-cmd "pg_isready -U postgres -d tooday_test"
          --health-interval 5s
          --health-timeout 5s
          --health-retries 10
      redis:
        image: {img('redis')}
        ports:
          - 6379:6379
        options: >-
          --health-cmd "redis-cli ping"
          --health-interval 5s
          --health-timeout 5s
          --health-retries 10
    env:
      PG_TEST_URL: postgres://postgres:postgres@localhost:5432/tooday_test
      REDIS_TEST_URL: redis://localhost:6379
    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262
      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6
        with:
          bun-version-file: package.json
      - run: bun install --frozen-lockfile
      - run: bash tmp400/run.sh {j}
'''
open('.github/workflows/tmp400.yml','w').write(o)
