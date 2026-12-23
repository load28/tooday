#!/usr/bin/env bash
set -uo pipefail
case "$1" in
  full)
    bun run typecheck; echo "typecheck $?"
    bunx biome check .; echo "biome $?"
    bun run lint:deps; echo "deps $?"
    (cd /tmp/old/apps/bff && bun test src --reporter=junit --reporter-outfile=/tmp/old.xml > /tmp/old.log 2>&1; echo "main 테스트 $?")
    (cd apps/bff && bun test src --reporter=junit --reporter-outfile=/tmp/new.xml > /tmp/new.log 2>&1; echo "new 테스트 $?"; grep -a '^(fail)' /tmp/new.log)
    python3 tmp299/names.py /tmp/old.xml /tmp/new.xml ;;
  mut)
    (cd /tmp/old && python3 "$GITHUB_WORKSPACE/tmp299/mut.py" main)
    echo ======
    python3 tmp299/mut.py new ;;
  boot)
    python3 tmp299/probe.py /tmp/old; python3 tmp299/probe.py "$PWD"
    export PG="$PG_TEST_URL"; bash tmp299/boot.sh ;;
esac
