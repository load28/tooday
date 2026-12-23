import sys
H='name: tmp316\non:\n  push:\n    branches: [claude/project-thread-pujuni]\npermissions:\n  contents: read\ndefaults:\n  run:\n    shell: bash\njobs:\n'
S='''    services:
      postgres:
        image: postgres:16@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a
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
        image: redis:7@sha256:6b645a37f49b0546582468706b32e71a8b7fbb5ba4583d0f9e27a8004716b738
        ports:
          - 6379:6379
    env:
      PG_TEST_URL: postgres://postgres:postgres@localhost:5432/tooday_test
      REDIS_TEST_URL: redis://localhost:6379
'''
J='''  @@:
    runs-on: ubuntu-latest
    timeout-minutes: 25
%s    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262
      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6
        with:
          bun-version-file: package.json
      - run: bun install --frozen-lockfile
      - run: bash tmp316/run.sh @@
'''
open('/home/user/tooday/.github/workflows/tmp316.yml','w').write(H+''.join((J%(S if n=='chrome' else '')).replace('@@',n) for n in sys.argv[1:]))
