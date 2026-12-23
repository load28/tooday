#!/usr/bin/env bash
set -uo pipefail
case "$1" in
  full)
    bun run typecheck; echo "typecheck $?"
    (cd /tmp/old/apps/bff && bun test src --reporter=junit --reporter-outfile=/tmp/old.xml > /tmp/old.log 2>&1; echo "main 테스트 $?")
    (cd apps/bff && bun test src --reporter=junit --reporter-outfile=/tmp/new.xml > /tmp/new.log 2>&1; echo "new 테스트 $?"; grep -a '^(fail)' /tmp/new.log)
    python3 tmp299r/names.py /tmp/old.xml /tmp/new.xml ;;
  mut)
    python3 tmp299r/mut.py half
    echo ======
    python3 tmp299r/mut.py new ;;
  values)
    python3 tmp299r/probe.py /tmp/old; python3 tmp299r/probe.py "$PWD"
    bash tmp299r/values.sh ;;
esac
