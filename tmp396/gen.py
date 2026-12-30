import sys
H='''name: tmp396
on:
  push:
    branches: [claude/project-thread-suwee7]
permissions:
  contents: read
defaults:
  run:
    shell: bash
jobs:
'''
J='''  %s:
    runs-on: ubuntu-latest
    timeout-minutes: 18
    services:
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
    env:
      PG_TEST_URL: postgres://postgres:postgres@localhost:5432/tooday_test
    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262
      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6
        with:
          bun-version-file: package.json
      - run: bun install --frozen-lockfile
      - run: bash tmp396/run.sh %s
'''
open('.github/workflows/tmp396.yml','w').write(H+''.join(J%tuple(a.split('=',1)) for a in sys.argv[1:]))
