#!/usr/bin/env bash
set -uo pipefail
if [ "$1" = live ]; then
  psql "$PG_TEST_URL" -qc 'create database live'
  LIVE_DB="${PG_TEST_URL%/*}/live" bun tmp299/live.ts || tail -20 /tmp/bff.err
else
  PYTHONPATH=tmp299 python3 tmp299/mutations.py "$@"
fi
